import { useMutationState, useQuery } from '@tanstack/react-query';
import { getRandomBytes } from 'expo-crypto';
import { router } from 'expo-router';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring } from 'react-native-reanimated';

import {
  COLLABORATOR_KINDS,
  createIdFactory,
  MAX_COLLABORATOR_NAME_LENGTH,
  MAX_COLLABORATOR_NOTE_LENGTH,
  type CollaboratorId,
  type CollaboratorKind,
  type EventId,
} from '@comandes/domain';

import { keys, queryClient, useOptimisticMutation, type Collaborator } from '@/api';
import { listItem, springs } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { useTheme } from '@/theme';
import {
  BackChip,
  Button,
  Card,
  Chip,
  EmptyState,
  IconButton,
  Pill,
  PressableScale,
  Screen,
  Sheet,
  SkeletonCard,
  Text,
  TextField,
  toast,
} from '@/ui';

import { NotAllowed } from '../components.tsx';
import { collaboratorsQuery } from '../data/queries.ts';
import { guardChange, useManagerAccess } from '../guard.tsx';
import { m } from '../strings.ts';
import {
  AllowanceBurst,
  allowanceLabel,
  canRemove,
  changeFrom,
  isEmptyChange,
  nameTaken,
  parseAllowance,
  shownAllowance,
  type AllowanceTone,
  type PendingAllowance,
} from './model.ts';
import { createCollaborator, deleteCollaborator, sendAllowance, updateCollaborator } from './mutations.ts';
import { collaboratorStrings as s } from './strings.ts';

const newId = createIdFactory({ now: () => Date.now(), randomBytes: (length) => getRandomBytes(length) });

/**
 * «Col·laboradors»: who helps make the event happen without being a member (the DJ, the band, the crew, the town
 * hall), each with what they were given and, when there's one, their allowance of free drinks: − and + to change it,
 * «Queden 3», or how many past it. Managers only; on a shared tablet behind «Cal un responsable», and each burst of
 * taps asks one PIN.
 *
 * What each was given (`used`) comes from the server, counted from the orders, and the socket keeps it live while a
 * give-away is made at the bar. ± taps show at once and go as one change once they stop for a second
 * (model.ts › AllowanceBurst).
 */
export function CollaboratorsScreen(): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const access = useManagerAccess();
  return (
    <Screen title={s.title} {...(eyebrow === undefined ? {} : { eyebrow })}>
      <BackChip
        label={m.hub.title}
        onPress={() => {
          if (router.canGoBack()) router.back();
          else router.replace({ pathname: '/[eventId]/manage', params: { eventId } });
        }}
      />
      {access.allowed ? <Collaborators eventId={eventId} /> : <NotAllowed />}
    </Screen>
  );
}

/** The burst of ± taps for this screen; what's left is sent when it closes. */
function useAllowanceBurst(eventId: EventId): {
  readonly burst: AllowanceBurst;
  readonly pending: ReadonlyMap<CollaboratorId, PendingAllowance>;
} {
  const [burst] = useState(() => {
    const created: AllowanceBurst = new AllowanceBurst({
      onFlush: (collaboratorId, allowance) => {
        void sendBurst(eventId, created, collaboratorId, allowance);
      },
    });
    return created;
  });
  useEffect(
    () => () => {
      burst.flush();
      burst.dispose();
    },
    [burst],
  );
  const pending = useSyncExternalStore(burst.subscribe, burst.read, burst.read);
  return { burst, pending };
}

/** A burst's PIN (on a shared device), then the change. No PIN: the allowance goes back. */
async function sendBurst(
  eventId: EventId,
  burst: AllowanceBurst,
  collaboratorId: CollaboratorId,
  allowance: number,
): Promise<void> {
  const guard = await guardChange({
    title: s.title,
    confirmed: true,
    action: 'collaborator.edit',
    eventId,
    targetId: collaboratorId,
  });
  const collaborator = queryClient
    .getQueryData<Collaborator[]>(keys.event.collaborators(eventId))
    ?.find((candidate) => candidate.id === collaboratorId);
  if (guard === null || collaborator === undefined) {
    burst.dropSending(collaboratorId);
    return;
  }
  burst.sent(collaboratorId, collaborator.version);
  sendAllowance({ eventId, collaboratorId, change: { allowance }, ...guard });
}

/** The id a pending «Afegir» shows its collaborator under: its ± wait for the server's own. */
function localIdOf(variables: unknown): string | undefined {
  if (typeof variables !== 'object' || variables === null || !('input' in variables)) return undefined;
  const { input } = variables;
  if (typeof input !== 'object' || input === null || !('localId' in input)) return undefined;
  return typeof input.localId === 'string' ? input.localId : undefined;
}

function Collaborators({ eventId }: { readonly eventId: EventId }): ReactNode {
  const query = useQuery(collaboratorsQuery(eventId));
  const { burst, pending } = useAllowanceBurst(eventId);
  const creating = new Set<string | undefined>(
    useMutationState({
      filters: { mutationKey: createCollaborator.key, status: 'pending' },
      select: (mutation) => localIdOf(mutation.state.variables),
    }),
  );
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Collaborator | undefined>(undefined);
  const list = query.data ?? [];
  useEffect(() => {
    if (query.data !== undefined) burst.prune(query.data);
  }, [burst, query.data]);

  const tap = (collaborator: Collaborator, step: 1 | -1): void => {
    const shown = shownAllowance(collaborator, pending.get(collaborator.id));
    if (shown === undefined) return;
    const next = burst.tap(collaborator.id, step, shown);
    if (next === undefined) {
      haptics.warning();
      return;
    }
    if (next <= collaborator.used) haptics.warning();
    else haptics.selection();
  };

  return (
    <>
      <Text variant="sub" size={14}>
        {s.intro}
      </Text>
      {query.isPending ? (
        <SkeletonCard />
      ) : list.length === 0 ? (
        <EmptyState
          title={s.empty}
          detail={s.emptyDetail}
          stickers={['product-cervesa', 'combination-combinat-gin-tonica', 'variant-refresc-nestea']}
        />
      ) : (
        <View style={{ gap: 12 }}>
          {list.map((collaborator) => (
            <Animated.View
              key={collaborator.id}
              entering={listItem.entering}
              exiting={listItem.exiting}
              layout={listItem.layout}
            >
              <CollaboratorCard
                collaborator={collaborator}
                allowance={shownAllowance(collaborator, pending.get(collaborator.id))}
                busy={creating.has(collaborator.id)}
                onStep={(step) => {
                  tap(collaborator, step);
                }}
                onEdit={() => {
                  burst.flush(collaborator.id);
                  setEditing(collaborator);
                }}
              />
            </Animated.View>
          ))}
        </View>
      )}
      <Button
        label={s.add}
        icon="plus"
        variant="primary"
        onPress={() => {
          setAdding(true);
        }}
      />
      <CollaboratorSheet
        eventId={eventId}
        mode={adding ? { kind: 'add' } : editing === undefined ? undefined : { kind: 'edit', collaborator: editing }}
        list={list}
        onClose={() => {
          setAdding(false);
          setEditing(undefined);
        }}
      />
    </>
  );
}

const TONES: Readonly<Record<AllowanceTone, 'ok' | 'warn' | 'bad' | 'neutral'>> = {
  ok: 'ok',
  warn: 'warn',
  bad: 'bad',
  neutral: 'neutral',
};

function CollaboratorCard({
  collaborator,
  allowance,
  busy,
  onStep,
  onEdit,
}: {
  readonly collaborator: Collaborator;
  /** As shown: the cached allowance, or where the taps got to. */
  readonly allowance: number | undefined;
  readonly busy: boolean;
  readonly onStep: (step: 1 | -1) => void;
  readonly onEdit: () => void;
}): ReactNode {
  const { colors } = useTheme();
  const label = allowanceLabel(allowance, collaborator.used);
  return (
    <Card padding={16} style={{ gap: 12 }}>
      <PressableScale
        onPress={onEdit}
        disabled={busy}
        haptic="selection"
        accessibilityRole="button"
        accessibilityLabel={s.editAria(collaborator.name)}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Text variant="name" size={19} numberOfLines={1}>
              {collaborator.name}
            </Text>
            <Pill label={s.kinds[collaborator.kind]} tone="info" />
          </View>
          <Text variant="sub" numberOfLines={2}>
            {collaborator.note === undefined
              ? s.used(collaborator.used)
              : `${s.used(collaborator.used)} · ${collaborator.note}`}
          </Text>
        </View>
        <Animated.View key={label.text} entering={listItem.entering}>
          <Pill label={label.text} tone={TONES[label.tone]} size="md" />
        </Animated.View>
      </PressableScale>
      {allowance === undefined ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <Text variant="bodyStrong" tone="secondary">
            {s.noLimit}
          </Text>
          <Button label={s.setLimit} size="sm" variant="soft" disabled={busy} onPress={onEdit} />
        </View>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <IconButton
            glyph="minus"
            size={56}
            haptic={false}
            disabled={busy || allowance === 0}
            accessibilityLabel={s.oneLess(collaborator.name)}
            onPress={() => {
              onStep(-1);
            }}
          />
          <View
            accessible
            accessibilityLabel={s.allowanceAria(collaborator.name, allowance, collaborator.used)}
            accessibilityLiveRegion="polite"
            style={{ flex: 1, alignItems: 'center', minHeight: 64, justifyContent: 'center' }}
          >
            <Count value={allowance} tone={label.tone} />
            <Text variant="sub" color={colors.text2}>
              {s.allowance}
            </Text>
          </View>
          <IconButton
            glyph="plus"
            size={56}
            haptic={false}
            disabled={busy}
            accessibilityLabel={s.oneMore(collaborator.name)}
            onPress={() => {
              onStep(1);
            }}
          />
        </View>
      )}
    </Card>
  );
}

/** The allowance, big. It springs up or down as it changes (the spring presets follow reduced motion). */
function Count({ value, tone }: { readonly value: number; readonly tone: AllowanceTone }): ReactNode {
  const { colors } = useTheme();
  const scale = useSharedValue(1);
  const lift = useSharedValue(0);
  const previousRef = useRef(value);
  useEffect(() => {
    if (value === previousRef.current) return;
    const up = value > previousRef.current;
    previousRef.current = value;
    scale.set(withSequence(withSpring(1.12, springs.press), withSpring(1, springs.bouncy)));
    lift.set(withSequence(withSpring(up ? -6 : 6, springs.press), withSpring(0, springs.snappy)));
  }, [value, scale, lift]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: lift.get() }, { scale: scale.get() }] }));
  const color = tone === 'bad' ? colors.badText : tone === 'warn' ? colors.warnText : colors.text;
  return (
    <Animated.View style={style}>
      <Text variant="amount" size={44} color={color} style={{ fontVariant: ['tabular-nums'], lineHeight: 50 }}>
        {String(value)}
      </Text>
    </Animated.View>
  );
}

type SheetMode = { readonly kind: 'add' } | { readonly kind: 'edit'; readonly collaborator: Collaborator };

interface Draft {
  readonly name: string;
  readonly kind: CollaboratorKind | undefined;
  readonly allowance: string;
  readonly note: string;
}

const EMPTY_DRAFT: Draft = { name: '', kind: undefined, allowance: '', note: '' };

function draftOf(collaborator: Collaborator): Draft {
  return {
    name: collaborator.name,
    kind: collaborator.kind,
    allowance: collaborator.allowance === undefined ? '' : String(collaborator.allowance),
    note: collaborator.note ?? '',
  };
}

/** «Afegir» and editing one: name, what they do, their free drinks (empty: no limit) and a note. */
function CollaboratorSheet({
  eventId,
  mode,
  list,
  onClose,
}: {
  readonly eventId: EventId;
  readonly mode: SheetMode | undefined;
  readonly list: readonly Collaborator[];
  readonly onClose: () => void;
}): ReactNode {
  const create = useOptimisticMutation(createCollaborator);
  const update = useOptimisticMutation(updateCollaborator);
  const remove = useOptimisticMutation(deleteCollaborator);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [tried, setTried] = useState(false);
  const [shown, setShown] = useState<SheetMode | undefined>(mode);
  // A new sheet starts from what it's about (state adjusted while rendering, as React recommends).
  const modeKey = mode === undefined ? undefined : mode.kind === 'add' ? 'add' : mode.collaborator.id;
  const shownKey = shown === undefined ? undefined : shown.kind === 'add' ? 'add' : shown.collaborator.id;
  if (mode !== undefined && modeKey !== shownKey) {
    setShown(mode);
    setDraft(mode.kind === 'add' ? EMPTY_DRAFT : draftOf(mode.collaborator));
    setTried(false);
  }
  const current = mode ?? shown;
  if (current === undefined) return null;
  const editing = current.kind === 'edit' ? current.collaborator : undefined;
  // Live: what was given moves while the sheet is open.
  const live = editing === undefined ? undefined : (list.find((other) => other.id === editing.id) ?? editing);

  const name = draft.name.trim();
  const note = draft.note.trim();
  const allowance = draft.allowance.trim() === '' ? undefined : parseAllowance(draft.allowance);
  const nameError = name === '' ? s.nameMissing : nameTaken(list, name, editing?.id) ? s.nameTaken : undefined;
  const allowanceError = draft.allowance.trim() !== '' && allowance === undefined ? s.allowanceInvalid : undefined;
  const kindError = draft.kind === undefined;

  const save = async (): Promise<void> => {
    setTried(true);
    if (nameError !== undefined || allowanceError !== undefined || draft.kind === undefined) {
      haptics.warning();
      return;
    }
    const kind = draft.kind;
    if (live === undefined) {
      // A name and a kind are everyday work; an allowance needs a manager (a PIN on a shared device).
      const guard =
        allowance === undefined
          ? {}
          : await guardChange({ title: s.addTitle, confirmed: true, action: 'collaborator.edit', eventId });
      if (guard === null) return;
      create.mutate(
        {
          eventId,
          localId: newId('collaborator'),
          name,
          kind,
          ...(allowance === undefined ? {} : { allowance }),
          ...(note === '' ? {} : { note }),
          ...guard,
        },
        {
          onSuccess: () => {
            haptics.success();
            toast.show({ message: s.added(name) });
          },
        },
      );
      onClose();
      return;
    }
    const change = changeFrom(live, { name, kind, allowance: allowance ?? null, note: note === '' ? null : note });
    if (isEmptyChange(change)) {
      onClose();
      return;
    }
    const guard = await guardChange({
      title: live.name,
      confirmed: true,
      action: 'collaborator.edit',
      eventId,
      targetId: live.id,
    });
    if (guard === null) return;
    update.mutate(
      { eventId, collaboratorId: live.id, change, version: live.version, ...guard },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: s.saved(name) });
        },
      },
    );
    onClose();
  };

  const askRemove = async (): Promise<void> => {
    if (live === undefined || !canRemove(live)) return;
    const guard = await guardChange({
      title: s.removeAsk(live.name),
      message: s.removeDetail,
      confirmLabel: s.removeYes,
      tone: 'danger',
      action: 'collaborator.edit',
      eventId,
      targetId: live.id,
    });
    if (guard === null) return;
    remove.mutate(
      { eventId, collaboratorId: live.id, ...guard },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: s.removed(live.name) });
        },
      },
    );
    onClose();
  };

  return (
    <Sheet
      open={mode !== undefined}
      onClose={onClose}
      title={live === undefined ? s.addTitle : live.name}
      footer={
        <View style={{ gap: 8 }}>
          <Button
            label={live === undefined ? s.add : s.save}
            variant="primary"
            onPress={() => {
              void save();
            }}
          />
          {live === undefined ? null : (
            <View style={{ gap: 4 }}>
              <Button
                label={s.remove}
                variant="plain"
                icon="trash"
                disabled={!canRemove(live)}
                {...(canRemove(live) ? {} : { accessibilityHint: s.removeBlocked })}
                onPress={() => {
                  void askRemove();
                }}
              />
              {canRemove(live) ? null : (
                <Text variant="sub" align="center">
                  {s.removeBlocked}
                </Text>
              )}
            </View>
          )}
        </View>
      }
    >
      <TextField
        label={s.name}
        placeholder={s.namePlaceholder}
        value={draft.name}
        onChangeText={(text) => {
          setDraft((before) => ({ ...before, name: text }));
        }}
        maxLength={MAX_COLLABORATOR_NAME_LENGTH}
        autoCapitalize="words"
        returnKeyType="next"
        {...(tried && nameError !== undefined ? { error: nameError } : {})}
      />
      <View style={{ gap: 8 }}>
        <Text variant="label" tone={tried && kindError ? 'bad' : 'default'}>
          {s.kind}
        </Text>
        <View role="radiogroup" accessibilityLabel={s.kind} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {COLLABORATOR_KINDS.map((kind) => (
            <Chip
              key={kind}
              label={s.kinds[kind]}
              role="radio"
              variant="soft"
              selected={draft.kind === kind}
              onPress={() => {
                setDraft((before) => ({ ...before, kind }));
              }}
            />
          ))}
        </View>
      </View>
      <TextField
        label={s.allowance}
        hint={live === undefined ? s.allowanceHint : `${s.allowanceHint} ${s.used(live.used)}.`}
        value={draft.allowance}
        onChangeText={(text) => {
          setDraft((before) => ({ ...before, allowance: text }));
        }}
        keyboardType="number-pad"
        inputMode="numeric"
        maxLength={3}
        returnKeyType="next"
        {...(allowanceError === undefined ? {} : { error: allowanceError })}
      />
      {draft.allowance.trim() === '' ? null : (
        <Chip
          label={s.noLimit}
          variant="soft"
          glyph="close"
          onPress={() => {
            setDraft((before) => ({ ...before, allowance: '' }));
          }}
          style={{ alignSelf: 'flex-start' }}
        />
      )}
      <TextField
        label={s.note}
        placeholder={s.notePlaceholder}
        value={draft.note}
        onChangeText={(text) => {
          setDraft((before) => ({ ...before, note: text }));
        }}
        maxLength={MAX_COLLABORATOR_NOTE_LENGTH}
        returnKeyType="done"
        onSubmitEditing={() => {
          void save();
        }}
      />
    </Sheet>
  );
}
