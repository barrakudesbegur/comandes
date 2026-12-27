import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import type { ApprovalAction, EventId, MemberId } from '@comandes/domain';

import { api, errorMessage, logApiError, newIdempotencyKey, toApiError, useOnline } from '@/api';
import { haptics } from '@/platform/haptics';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import { Chip, Glyph, PinPad, Text } from '@/ui';

import type { RosterMember } from './queries.ts';
import { s } from './strings.ts';

/**
 * A manager's PIN on the spot (domain.md › Who may do what; MemberOrders › «Cal un responsable»): pick who approves,
 * they type their PIN, and the pad gets a one-use approval for that action on that order (`POST /approvals`), sent
 * with the change as `Comandes-Approval`.
 *
 * Approving isn't a queued mutation, on purpose: a paused mutation is persisted with its variables, and a PIN must
 * never be stored. It needs the network there and then, and says so.
 */
export type ApprovalResult =
  | { readonly ok: true; readonly approval: `apr_${string}`; readonly approverId: MemberId }
  | { readonly ok: false; readonly message: string; readonly locked: boolean };

export async function requestApproval(input: {
  readonly memberId: MemberId;
  readonly pin: string;
  readonly action: ApprovalAction;
  readonly eventId: EventId;
  readonly targetId: string;
}): Promise<ApprovalResult> {
  try {
    const issued = await api.approvals.create({ body: input }, { idempotencyKey: newIdempotencyKey() });
    return { ok: true, approval: issued.approval, approverId: issued.approverId };
  } catch (thrown) {
    const error = toApiError(thrown);
    logApiError('approval', error);
    if (error.kind === 'network') return { ok: false, message: s.approval.offline, locked: false };
    const problem = error.problem;
    if (problem?.code === 'pinIncorrect') {
      return { ok: false, message: t.errors.pinIncorrect(problem.attemptsLeft), locked: problem.attemptsLeft === 0 };
    }
    if (problem?.code === 'pinLocked') return { ok: false, message: t.errors.pinLocked, locked: true };
    return { ok: false, message: errorMessage(error), locked: false };
  }
}

export interface ApprovalPadProps {
  /** Why it's needed: «Ja està pagada: torna 3,00 € de la teva caixa.» */
  readonly why: string;
  readonly managers: readonly RosterMember[];
  readonly action: ApprovalAction;
  readonly eventId: EventId;
  readonly targetId: string;
  /** Called once the PIN approved it, with the approval to send. */
  readonly onApproved: (approval: `apr_${string}`, approverId: MemberId) => void;
}

/**
 * The warn-coloured box of the mockup: «Cal un responsable», the managers to pick, the dots and the keys. Remount it
 * (a `key`) when the action or the target change, so an approval never covers something else.
 */
export function ApprovalPad({ why, managers, action, eventId, targetId, onApproved }: ApprovalPadProps): ReactNode {
  const { colors } = useTheme();
  const online = useOnline();
  const [picked, setPicked] = useState<MemberId | undefined>(managers.length === 1 ? managers[0]?.id : undefined);
  const [error, setError] = useState<string | undefined>();
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [approved, setApproved] = useState(false);
  const approver = managers.find((member) => member.id === picked);

  const onComplete = (pin: string): void => {
    if (picked === undefined) return;
    if (!online) {
      setError(s.approval.offline);
      return;
    }
    setBusy(true);
    void requestApproval({ memberId: picked, pin, action, eventId, targetId }).then((result) => {
      setBusy(false);
      if (result.ok) {
        haptics.success();
        setError(undefined);
        setApproved(true);
        onApproved(result.approval, result.approverId);
      } else {
        setError(result.message);
        setLocked(result.locked);
      }
    });
  };

  return (
    <View style={{ gap: 12, padding: 14, borderRadius: 22, backgroundColor: colors.warnBg }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
        <Glyph name="lock" color={colors.warnText} size={30} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text variant="heading" size={24} color={colors.warnText}>
            {s.approval.title}
          </Text>
          <Text variant="body" size={14}>
            {why}
          </Text>
        </View>
      </View>
      {managers.length === 0 ? (
        <Text variant="bodyStrong">{s.approval.none}</Text>
      ) : (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <Text variant="bodyStrong" size={14}>
              {s.approval.who}
            </Text>
            {managers.map((member) => (
              <Chip
                key={member.id}
                label={member.shortName}
                selected={member.id === picked}
                disabled={approved}
                onPress={() => {
                  setPicked(member.id);
                  setError(undefined);
                  setLocked(false);
                }}
              />
            ))}
          </View>
          {approver === undefined ? null : approved ? (
            <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Glyph name="check" color={colors.okText} size={22} />
              <Text variant="bodyStrong" color={colors.okText}>
                {s.approval.ready}
              </Text>
            </View>
          ) : (
            <>
              <Text variant="bodyStrong" size={14} align="center" accessibilityLiveRegion="polite">
                {s.approval.ask(approver.shortName)}
              </Text>
              <PinPad onComplete={onComplete} error={error} locked={locked} busy={busy} size="compact" />
            </>
          )}
        </>
      )}
    </View>
  );
}
