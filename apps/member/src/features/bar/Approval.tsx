import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import Animated from 'react-native-reanimated';

import type { ApprovalAction, EventId, MemberId } from '@comandes/domain';

import { newIdempotencyKey, toApiError, useOnline } from '@/api';
import { arrival, fade } from '@/motion';
import { haptics } from '@/platform/haptics';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import { Avatar, Button, Chip, Glyph, PinPad, PressableScale, SuccessCheck, Tag, Text } from '@/ui';

import { BarModal } from './BarModal.tsx';
import { createApproval } from './commands.ts';
import { rosterQuery } from './queries.ts';
import { barClient } from './source.ts';
import { tb } from './strings.ts';
import type { ApprovalIssued, RosterMember } from './types.ts';

/**
 * A manager's approval on the tablet (SharedDevice › (b), domain.md › Who may do what): what's being asked and by
 * whom on the left; on the right, «Qui ho aprova?», the managers with a PIN, and the pad. The PIN goes to
 * `POST /approvals`, which answers with a one-use approval for that action (and target); the caller sends it with
 * the change. Who approved is shown, and stays in the history with their PIN.
 *
 *     const approval = await requestApproval({ action: 'customerOrdering.pause', eventId, title: '…' });
 *     if (approval !== undefined) change.mutate({ …, approval: approval.approval });
 *
 * `<ApprovalHost />` is mounted once, in the root layout (src/app/_layout.tsx), so any screen on a shared device can
 * call `requestApproval` when a change comes back with `approvalRequired`.
 */
export interface ApprovalPrompt {
  readonly action: ApprovalAction;
  readonly eventId: EventId;
  readonly targetId?: string;
  /** What's being approved, big: «Pausar les comandes de clients», «Retornar 2,50 €». */
  readonly title: string;
  readonly detail?: string;
  /** The acting member asking, on a shared device. */
  readonly askedBy?: { readonly memberId: MemberId; readonly shortName: string };
}

export interface ApprovalOutcome extends ApprovalIssued {
  readonly approverName: string;
}

interface Pending extends ApprovalPrompt {
  readonly resolve: (outcome: ApprovalOutcome | undefined) => void;
}

let pending: Pending | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function requestApproval(prompt: ApprovalPrompt): Promise<ApprovalOutcome | undefined> {
  pending?.resolve(undefined);
  return new Promise((resolve) => {
    pending = { ...prompt, resolve };
    emit();
  });
}

function settle(outcome: ApprovalOutcome | undefined): void {
  const current = pending;
  pending = null;
  emit();
  current?.resolve(outcome);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const read = (): Pending | null => pending;

export function ApprovalHost(): ReactNode {
  const current = useSyncExternalStore(subscribe, read, read);
  if (current === null) return null;
  return <ApprovalDialog key={`${current.action}:${current.targetId ?? ''}`} prompt={current} />;
}

const APPROVED_PAUSE_MS = 1800;

type Step =
  | { readonly kind: 'pick' }
  | { readonly kind: 'pin'; readonly manager: RosterMember; readonly error?: string; readonly locked?: boolean }
  | { readonly kind: 'done'; readonly outcome: ApprovalOutcome };

function ApprovalDialog({ prompt }: { readonly prompt: Pending }): ReactNode {
  const roster = useQuery({ ...rosterQuery(prompt.eventId), refetchOnMount: 'always' });
  const [step, setStep] = useState<Step>({ kind: 'pick' });
  const [busy, setBusy] = useState(false);
  const online = useOnline();
  const { width } = useWindowDimensions();
  const wide = width >= 820;
  const managers = (roster.data ?? []).filter((member) => member.manager);
  const verified = step.kind === 'done' && prompt.askedBy?.memberId === step.outcome.approverId;

  // Once approved, show who approved for a moment, then carry on by itself: one tap fewer at a busy bar.
  const approved = step.kind === 'done' ? step.outcome : undefined;
  useEffect(() => {
    if (approved === undefined) return undefined;
    const timer = setTimeout(() => {
      settle(approved);
    }, APPROVED_PAUSE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [approved]);

  const submit = async (manager: RosterMember, pin: string): Promise<void> => {
    setBusy(true);
    try {
      const issued = await createApproval(
        barClient(),
        {
          memberId: manager.id,
          pin,
          action: prompt.action,
          eventId: prompt.eventId,
          ...(prompt.targetId === undefined ? {} : { targetId: prompt.targetId }),
          ...(prompt.askedBy === undefined ? {} : { actingMember: prompt.askedBy.memberId }),
        },
        { idempotencyKey: newIdempotencyKey() },
      );
      haptics.success();
      setStep({ kind: 'done', outcome: { ...issued, approverName: manager.shortName } });
    } catch (error) {
      const problem = toApiError(error).problem;
      if (problem?.code === 'pinIncorrect') {
        setStep({ kind: 'pin', manager, error: tb.approval.wrong(problem.attemptsLeft) });
      } else if (problem?.code === 'pinLocked') {
        setStep({ kind: 'pin', manager, error: tb.approval.locked(manager.shortName), locked: true });
      } else if (problem?.code === 'pinNotSet') {
        setStep({ kind: 'pin', manager, error: tb.approval.notSet(manager.shortName), locked: true });
      } else {
        setStep({ kind: 'pin', manager, error: online ? t.errors.generic : t.errors.network });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <BarModal
      open
      onClose={() => {
        settle(undefined);
      }}
      dismissible={step.kind !== 'pin'}
      // Android's back on the PIN goes back to «Qui ho aprova?», like «Canviar».
      onBack={
        step.kind === 'pin' && !busy
          ? () => {
              setStep({ kind: 'pick' });
            }
          : undefined
      }
      backLabel={tb.approval.who}
      accessibilityLabel={tb.approval.who}
      maxWidth={1080}
      height={wide ? 620 : '94%'}
      padding={0}
    >
      <View style={{ flex: 1, flexDirection: wide ? 'row' : 'column' }}>
        <RequestPanel prompt={prompt} step={step} wide={wide} />
        <View style={{ flex: 1, padding: 24, gap: 16 }}>
          {step.kind === 'pick' ? (
            <Animated.View entering={fade.entering} style={{ flex: 1, gap: 22, justifyContent: 'center' }}>
              <View style={{ gap: 6 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <Text variant="hero" size={40} accessibilityRole="header">
                    {tb.approval.who}
                  </Text>
                  <Chip
                    label={tb.approval.cancel}
                    variant="soft"
                    onPress={() => {
                      settle(undefined);
                    }}
                  />
                </View>
                <Text variant="lead" size={17} tone="secondary">
                  {tb.approval.whoDetail}
                </Text>
              </View>
              {roster.data !== undefined && managers.length === 0 ? (
                <Text variant="lead" tone="secondary">
                  {tb.approval.noManagers}
                </Text>
              ) : (
                <ScrollView contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
                  {managers.map((manager) => (
                    <ManagerTile
                      key={manager.id}
                      manager={manager}
                      onPick={() => {
                        setStep({ kind: 'pin', manager });
                      }}
                    />
                  ))}
                </ScrollView>
              )}
            </Animated.View>
          ) : step.kind === 'pin' ? (
            <Animated.View entering={fade.entering} style={{ flex: 1, alignItems: 'center', gap: 12 }}>
              <View
                style={{
                  width: '100%',
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexShrink: 1 }}>
                  <Avatar
                    name={step.manager.shortName}
                    seed={step.manager.id}
                    photo={step.manager.avatarUrl}
                    size={52}
                  />
                  <Text variant="heading" size={30} accessibilityRole="header" style={{ flexShrink: 1 }}>
                    {tb.approval.pinTitle(step.manager.shortName)}
                  </Text>
                </View>
                <Chip
                  label={tb.approval.change}
                  variant="soft"
                  onPress={() => {
                    setStep({ kind: 'pick' });
                  }}
                />
              </View>
              <PinPad
                size="large"
                busy={busy || !online}
                locked={step.locked === true}
                error={online ? step.error : t.errors.network}
                onComplete={(pin) => {
                  void submit(step.manager, pin);
                }}
              />
              {step.locked === true ? (
                <Button
                  label={tb.approval.pickOther}
                  variant="primary"
                  onPress={() => {
                    setStep({ kind: 'pick' });
                  }}
                />
              ) : null}
            </Animated.View>
          ) : (
            <Animated.View
              entering={arrival.entering}
              style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 }}
            >
              <SuccessCheck size={110} />
              <Text variant="hero" size={40} align="center" accessibilityRole="header">
                {tb.approval.approvedBy(step.outcome.approverName)}
              </Text>
              <ApprovalLog prompt={prompt} outcome={step.outcome} verified={verified} />
              <Button
                label={t.common.continue}
                variant="primary"
                haptic={false}
                style={{ minWidth: 220, marginTop: 6 }}
                onPress={() => {
                  settle(step.outcome);
                }}
              />
            </Animated.View>
          )}
        </View>
      </View>
    </BarModal>
  );
}

function RequestPanel({
  prompt,
  step,
  wide,
}: {
  readonly prompt: ApprovalPrompt;
  readonly step: Step;
  readonly wide: boolean;
}): ReactNode {
  const { colors } = useTheme();
  const done = step.kind === 'done';
  return (
    <View
      style={{
        ...(wide ? { width: 440 } : {}),
        padding: 24,
        gap: 14,
        backgroundColor: colors.surface2,
      }}
    >
      {prompt.askedBy === undefined ? null : (
        <Text variant="label" size={14}>
          {tb.approval.askedBy(prompt.askedBy.shortName)}
        </Text>
      )}
      <Text variant="hero" size={42} style={{ lineHeight: 46 }}>
        {prompt.title}
      </Text>
      {prompt.detail === undefined ? null : (
        <Text variant="lead" size={18}>
          {prompt.detail}
        </Text>
      )}
      <View
        style={{
          marginTop: 'auto',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          paddingVertical: 14,
          paddingHorizontal: 16,
          borderRadius: 22,
          backgroundColor: done ? colors.okBg : colors.warnBg,
        }}
      >
        <View
          style={{
            width: 46,
            height: 46,
            borderRadius: 23,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.surface,
          }}
        >
          <Glyph name={done ? 'check' : 'lock'} color={done ? colors.okText : colors.warnText} size={22} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="lead" size={18}>
            {step.kind === 'done' ? tb.approval.gateDone(step.outcome.approverName) : tb.approval.gateNeeded}
          </Text>
          {done ? <Text variant="body">{tb.approval.gateDoneDetail}</Text> : null}
        </View>
      </View>
    </View>
  );
}

function ManagerTile({ manager, onPick }: { readonly manager: RosterMember; readonly onPick: () => void }): ReactNode {
  const { colors } = useTheme();
  return (
    <PressableScale
      onPress={onPick}
      disabled={!manager.hasPin}
      accessibilityLabel={manager.hasPin ? manager.shortName : `${manager.shortName}, ${tb.approval.noPin}`}
      containerStyle={{ flexBasis: '47%', flexGrow: 1 }}
      style={{
        minHeight: 176,
        borderRadius: 26,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        backgroundColor: colors.surface2,
        opacity: manager.hasPin ? 1 : 0.6,
      }}
    >
      <Avatar name={manager.shortName} seed={manager.id} photo={manager.avatarUrl} size={76} />
      <Text variant="h" size={26}>
        {manager.shortName}
      </Text>
      {manager.hasPin ? null : (
        <View style={{ position: 'absolute', top: 12, right: 12 }}>
          <Tag label={tb.approval.noPin} ink="bad" tilt="right" />
        </View>
      )}
    </PressableScale>
  );
}

function ApprovalLog({
  prompt,
  outcome,
  verified,
}: {
  readonly prompt: ApprovalPrompt;
  readonly outcome: ApprovalOutcome;
  readonly verified: boolean;
}): ReactNode {
  const { colors } = useTheme();
  return (
    <View
      style={{
        width: '100%',
        maxWidth: 520,
        gap: 6,
        paddingVertical: 12,
        paddingHorizontal: 16,
        borderRadius: 20,
        borderWidth: 2,
        borderStyle: 'dashed',
        borderColor: colors.line,
        backgroundColor: colors.bg,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Glyph name="shield" color={colors.text} size={18} />
        <Text variant="bodyStrong">{tb.approval.log}</Text>
      </View>
      {prompt.askedBy === undefined ? null : (
        <Text variant="body">
          {verified
            ? tb.approval.doneByVerified(prompt.askedBy.shortName)
            : tb.approval.doneBy(prompt.askedBy.shortName)}
        </Text>
      )}
      <Text variant="body">{tb.approval.approvedWithPin(outcome.approverName)}</Text>
    </View>
  );
}
