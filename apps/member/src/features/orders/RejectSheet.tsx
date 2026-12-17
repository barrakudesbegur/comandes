import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { useOptimisticMutation, type Order } from '@/api';
import { haptics } from '@/platform/haptics';
import { useEventId } from '@/shell/event-context';
import { useTheme } from '@/theme';
import { Button, Chip, Sheet, Text, TextField, toast } from '@/ui';

import type { Acted } from './acting.ts';
import { ApprovalPad } from './approval.tsx';
import { useRoster, useViewer } from './hooks.ts';
import { approvers, changeRule, collectSpot, needsPin, refundPlan } from './model.ts';
import { rejectOrder } from './mutations.ts';
import { s } from './strings.ts';

/**
 * «Rebutjar» (domain.md › Cancelling): the bar can't make it, and says why; the customer sees the reason as it's
 * written. Unpaid and not ready: any member. Paid, ready or partly handed over: a manager's PIN, and what was paid goes
 * back by the method it was paid with.
 */
export type RejectChoice = keyof typeof s.reject.reasons;

const CHOICES: readonly RejectChoice[] = ['soldOut', 'closed', 'other'];

/** «No hi era» only where a member went to collect: it still owes, and its customer isn't at the counter. */
function choicesFor(order: Order): readonly RejectChoice[] {
  return order.money.balanceCents > 0 && collectSpot(order) !== undefined ? ['notThere', ...CHOICES] : CHOICES;
}

export interface RejectSheetProps {
  readonly order: Order;
  readonly open: boolean;
  readonly onClose: () => void;
  /**
   * Who does it, on a shared device: the member picked at the tap that opened this (useWithActor), kept with the
   * change. Left out, nobody is named (a personal device).
   */
  readonly actor?: Acted;
  /** The reason already known: «No hi és», from collecting it (ADR 0018). */
  readonly reason?: RejectChoice;
}

export function RejectSheet({ order, open, onClose, actor = {}, reason: known }: RejectSheetProps): ReactNode {
  const eventId = useEventId();
  const { colors } = useTheme();
  const viewer = useViewer();
  const roster = useRoster();
  const reject = useOptimisticMutation(rejectOrder);
  const [choice, setChoice] = useState<RejectChoice | undefined>(known);
  const [note, setNote] = useState('');
  const [approval, setApproval] = useState<`apr_${string}` | undefined>();

  const reason = choice === undefined ? '' : choice === 'other' ? note.trim() : s.reject.reasonText[choice];
  const rule = changeRule(order, { kind: 'reject', reason: reason === '' ? '…' : reason });
  const pin = needsPin(rule, viewer);
  const refundText = s.refundSentence(refundPlan(order, rule.refundCents), !viewer.shared);
  const ready = reason !== '' && (!pin || approval !== undefined);

  const confirm = (): void => {
    const who = actor.actingMember ?? viewer.memberId;
    if (!ready || who === undefined) return;
    haptics.warning();
    reject.mutate({
      eventId,
      orderId: order.id,
      version: order.version,
      memberId: who,
      ...actor,
      reason,
      ...(approval === undefined ? {} : { approval }),
    });
    toast.show({ message: s.reject.done });
    onClose();
  };

  return (
    <Sheet open={open} onClose={onClose} title={s.reject.title(order.number)}>
      <View style={{ gap: 8 }}>
        <Text variant="h">{s.reject.why}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {choicesFor(order).map((candidate) => (
            <Chip
              key={candidate}
              label={s.reject.reasons[candidate]}
              variant="soft"
              selected={candidate === choice}
              onPress={() => {
                setChoice(candidate);
              }}
            />
          ))}
        </View>
      </View>
      {choice === 'other' ? (
        <TextField
          label={s.reject.note}
          placeholder={s.reject.notePlaceholder}
          value={note}
          onChangeText={setNote}
          maxLength={200}
          returnKeyType="done"
        />
      ) : null}
      {rule.manager ? null : (
        <View
          style={{ borderRadius: 22, paddingVertical: 14, paddingHorizontal: 16, backgroundColor: colors.surface2 }}
        >
          <Text variant="bodyStrong" size={14}>
            {s.reject.free}
          </Text>
        </View>
      )}
      {pin && rule.action !== undefined ? (
        <ApprovalPad
          why={s.reject.whyManager(rule.refundCents > 0 ? `${s.capitalized(refundText)}.` : '')}
          managers={approvers(roster.members)}
          action={rule.action}
          eventId={eventId}
          targetId={order.id}
          onApproved={setApproval}
        />
      ) : null}
      <Button
        label={pin && approval === undefined ? s.reject.approve : s.reject.confirm(order.number)}
        variant="danger"
        size="lg"
        disabled={!ready}
        onPress={confirm}
        style={{ width: '100%' }}
      />
    </Sheet>
  );
}
