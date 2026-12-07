import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import type { GiveAwayReason, LineId, LineRemovalReason } from '@comandes/domain';

import { useOptimisticMutation, type Order } from '@/api';
import { useEventId } from '@/shell/event-context';
import { useTheme } from '@/theme';
import { Button, Chip, Sheet, Text, TextField, toast } from '@/ui';

import type { Acted } from './acting.ts';
import { ApprovalPad } from './approval.tsx';
import { useRoster, useViewer } from './hooks.ts';
import {
  activeLines,
  linesLeft,
  approvers,
  changeRule,
  lineDetail,
  lineTitle,
  needsPin,
  refundPlan,
  type ManagedChange,
  type OrderLine,
} from './model.ts';
import { cancelOrder, giveAwayLine, removeLine } from './mutations.ts';
import { s, type CancelChoice, type RemovalChoice } from './strings.ts';

/**
 * «Treure línia», «Invitar línia» and «Cancel·lar» (MemberOrders › the action sheet): which line, why, what happens to
 * the money, and a manager's PIN when the domain says it's a manager's action here (a paid line, a paid or ready
 * order) and this member can't approve it themselves. Everything else is everyday work, done at once.
 */
export type EditKind = 'remove' | 'giveAway' | 'cancel';

type Choice = RemovalChoice | GiveAwayReason | CancelChoice;

const REMOVE_CHOICES: readonly RemovalChoice[] = ['idCheckFailed', 'cancelled', 'mistake', 'other'];
// «A qui?» for one line; a collaborator's drink goes through the charge sheet's «Invitació», which lists them.
const GIVE_AWAY_CHOICES: readonly GiveAwayReason[] = ['customer', 'member', 'other'];
const CANCEL_CHOICES: readonly CancelChoice[] = ['customer', 'duplicate', 'other'];

const isRemovalChoice = (value: Choice): value is RemovalChoice => REMOVE_CHOICES.some((c) => c === value);
const isGiveAwayChoice = (value: Choice): value is GiveAwayReason => GIVE_AWAY_CHOICES.some((c) => c === value);
const isCancelChoice = (value: Choice): value is CancelChoice => CANCEL_CHOICES.some((c) => c === value);

function choiceLabel(kind: EditKind, choice: Choice): string {
  if (kind === 'remove' && isRemovalChoice(choice)) return s.edit.removeReasons[choice];
  if (kind === 'giveAway' && isGiveAwayChoice(choice)) return s.giveAwayReasons[choice];
  if (kind === 'cancel' && isCancelChoice(choice)) return s.edit.cancelReasons[choice];
  return choice;
}

function removalReason(choice: RemovalChoice): LineRemovalReason {
  return choice === 'mistake' ? 'other' : choice;
}

/** «2 Combinats de rom · Fanta Taronja», on the line chips. */
function lineChip(line: OrderLine): string {
  const detail = lineDetail(line);
  return `${lineTitle(line)}${detail === '' ? '' : ` · ${detail}`}`;
}

function lineShort(line: OrderLine): string {
  return lineTitle(line);
}

export interface EditSheetProps {
  readonly kind: EditKind;
  readonly order: Order;
  readonly open: boolean;
  readonly onClose: () => void;
  /**
   * Who does it, on a shared device: the member picked at the tap that opened this (useWithActor), kept with the
   * change. Left out, nobody is named (a personal device).
   */
  readonly actor?: Acted;
}

export function EditSheet({ kind, order, open, onClose, actor = {} }: EditSheetProps): ReactNode {
  const eventId = useEventId();
  const { colors } = useTheme();
  const viewer = useViewer();
  const roster = useRoster();
  const remove = useOptimisticMutation(removeLine);
  const gift = useOptimisticMutation(giveAwayLine);
  const cancel = useOptimisticMutation(cancelOrder);

  // A line the customer already has can't be removed, only given away (ADR 0010).
  const candidates =
    kind === 'giveAway' ? activeLines(order).filter((line) => line.giveAway === undefined) : linesLeft(order);
  const [lineId, setLineId] = useState<LineId | undefined>(candidates.length === 1 ? candidates[0]?.id : undefined);
  const [choice, setChoice] = useState<Choice | undefined>();
  const [note, setNote] = useState('');
  const [approval, setApproval] = useState<{ readonly key: string; readonly token: `apr_${string}` } | undefined>();

  const line = kind === 'cancel' ? undefined : candidates.find((candidate) => candidate.id === lineId);
  const choices: readonly Choice[] =
    kind === 'remove'
      ? REMOVE_CHOICES.filter((candidate) => candidate !== 'idCheckFailed' || line?.alcohol === true)
      : kind === 'giveAway'
        ? GIVE_AWAY_CHOICES
        : CANCEL_CHOICES;
  const picked = choice !== undefined && choices.includes(choice) ? choice : undefined;

  const change: ManagedChange | undefined =
    kind === 'cancel'
      ? { kind: 'cancel' }
      : line === undefined
        ? undefined
        : kind === 'remove'
          ? {
              kind: 'removeLine',
              lineId: line.id,
              reason: removalReason(picked !== undefined && isRemovalChoice(picked) ? picked : 'other'),
            }
          : {
              kind: 'giveAwayLine',
              lineId: line.id,
              reason: picked !== undefined && isGiveAwayChoice(picked) ? picked : 'member',
            };
  const rule = change === undefined ? undefined : changeRule(order, change);
  // Who may do it depends on the line (paid or not) and, for removing, on the reason (a failed ID check never needs
  // a PIN); cancelling and giving away don't depend on the reason, so the pad shows at once.
  const pin = rule !== undefined && (picked !== undefined || kind !== 'remove') && needsPin(rule, viewer);
  const refunds = rule === undefined ? [] : refundPlan(order, rule.refundCents);
  const refundText = s.refundSentence(refunds, !viewer.shared);
  const approvalKey = `${rule?.action ?? ''}:${line?.id ?? order.id}`;
  const approved = approval?.key === approvalKey ? approval.token : undefined;
  const noteNeeded = picked === 'other' && kind !== 'cancel';
  const noteText = note.trim();

  let info: { readonly text: string; readonly tone: 'ok' | 'neutral' } | undefined;
  if (kind === 'remove' && picked === 'idCheckFailed' && rule !== undefined && rule.refundCents > 0) {
    info = { text: s.edit.noManagerNeeded(refundText), tone: 'ok' };
  } else if (kind === 'giveAway' && line !== undefined && rule?.refundCents === 0) {
    info = { text: s.edit.giveAwayInfo(line.totalCents), tone: 'neutral' };
  } else if (kind === 'cancel' && rule !== undefined && !rule.manager) {
    info = { text: s.edit.cancelFree, tone: 'neutral' };
  }

  const why =
    kind === 'cancel'
      ? order.money.paidCents > 0
        ? s.edit.whyCancelPaid(refundText)
        : s.edit.whyReady
      : s.edit.whyPaid(refundText);

  const ready =
    (kind === 'cancel' || line !== undefined) &&
    picked !== undefined &&
    (!noteNeeded || noteText !== '' || kind === 'remove') &&
    (!pin || approved !== undefined);

  const confirmLabel =
    kind === 'cancel'
      ? pin
        ? s.edit.approveCancel
        : s.edit.cancel(order.number)
      : line === undefined
        ? s.edit.pickLine
        : pin
          ? kind === 'remove'
            ? s.edit.approveRemove
            : s.edit.approveGiveAway
          : kind === 'remove'
            ? s.edit.remove(lineShort(line))
            : s.edit.giveAway(lineShort(line));

  const confirm = (): void => {
    const who = actor.actingMember ?? viewer.memberId;
    if (!ready || who === undefined) return;
    const base = {
      eventId,
      orderId: order.id,
      version: order.version,
      memberId: who,
      ...actor,
      ...(approved === undefined ? {} : { approval: approved }),
    };
    const refundNote = rule !== undefined && rule.refundCents > 0 ? ` ${s.capitalized(refundText)}.` : '';
    if (kind === 'cancel') {
      const reason =
        picked !== 'other' && isCancelChoice(picked)
          ? s.edit.cancelReasonText[picked]
          : noteText === ''
            ? undefined
            : noteText;
      cancel.mutate({ ...base, ...(reason === undefined ? {} : { reason }) });
      toast.show({ message: `${s.edit.cancelled}${refundNote}` });
    } else if (line !== undefined && change?.kind === 'removeLine') {
      const typed = picked === 'mistake' ? s.edit.removeReasons.mistake : noteText;
      remove.mutate({ ...base, lineId: line.id, reason: change.reason, ...(typed === '' ? {} : { note: typed }) });
      toast.show({ message: `${s.edit.removed}${refundNote}` });
    } else if (line !== undefined && change?.kind === 'giveAwayLine') {
      gift.mutate({ ...base, lineId: line.id, reason: change.reason, ...(noteText === '' ? {} : { note: noteText }) });
      toast.show({ message: `${s.edit.givenAway(s.giveAwayReasons[change.reason])}${refundNote}` });
    }
    onClose();
  };

  const title =
    kind === 'remove'
      ? s.edit.removeTitle
      : kind === 'giveAway'
        ? s.edit.giveAwayTitle
        : s.edit.cancelTitle(order.number);

  return (
    <Sheet open={open} onClose={onClose} title={title}>
      {kind === 'cancel' ? null : (
        <View style={{ gap: 8 }}>
          <Text variant="h">{s.edit.whichLine}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {candidates.map((candidate) => (
              <Chip
                key={candidate.id}
                label={lineChip(candidate)}
                variant="soft"
                font="text"
                selected={candidate.id === lineId}
                onPress={() => {
                  setLineId(candidate.id);
                  setChoice(undefined);
                }}
              />
            ))}
          </View>
        </View>
      )}
      <View style={{ gap: 8 }}>
        <Text variant="h">{kind === 'giveAway' ? s.edit.whyGiveAway : s.edit.why}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {choices.map((candidate) => (
            <Chip
              key={candidate}
              label={choiceLabel(kind, candidate)}
              variant="soft"
              selected={candidate === picked}
              onPress={() => {
                setChoice(candidate);
              }}
            />
          ))}
        </View>
      </View>
      {picked === 'other' ? (
        <TextField
          label={s.edit.note}
          placeholder={s.edit.notePlaceholder}
          value={note}
          onChangeText={setNote}
          maxLength={200}
          returnKeyType="done"
        />
      ) : null}
      {info === undefined ? null : (
        <View
          style={{
            borderRadius: 22,
            paddingVertical: 14,
            paddingHorizontal: 16,
            backgroundColor: info.tone === 'ok' ? colors.okBg : colors.surface2,
          }}
        >
          <Text variant="bodyStrong" size={14} color={info.tone === 'ok' ? colors.okText : colors.text}>
            {info.text}
          </Text>
        </View>
      )}
      {pin && rule.action !== undefined ? (
        <ApprovalPad
          key={approvalKey}
          why={why}
          managers={approvers(roster.members)}
          action={rule.action}
          eventId={eventId}
          targetId={order.id}
          onApproved={(token) => {
            setApproval({ key: approvalKey, token });
          }}
        />
      ) : null}
      <Button
        label={confirmLabel}
        variant={kind === 'cancel' ? 'danger' : 'primary'}
        size="lg"
        disabled={!ready}
        onPress={confirm}
        style={{ width: '100%' }}
      />
    </Sheet>
  );
}
