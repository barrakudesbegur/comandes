import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { cents, formatEur, type Cents, type PayFirstMode } from '@comandes/domain';

import { useOptimisticMutation, type Event } from '@/api';
import { fade } from '@/motion';
import { haptics } from '@/platform/haptics';
import { Button, Card, Chip, Keypad, moneyEntryCents, nextMoneyEntry, Sheet, Text, toast } from '@/ui';

import { guardChange } from '../guard.tsx';
import { setPayFirst } from '../mutations.ts';
import { m } from '../strings.ts';
import { aboveText, modeDetail, modeLabel, PAY_FIRST_ORDER, samePolicy, validAbove, type PayFirst } from './model.ts';

/**
 * «Cobrar abans de preparar» (ADR 0018), beside «Comandes de clients»: «Mai», «A partir de 50 €» or «Sempre», and the
 * amount for the middle one. A manager picks; it asks first (and, on a shared device, for a manager's PIN), then
 * changes at once, for the orders placed from then on.
 */
export function PayFirstSetting({ event }: { readonly event: Event }): ReactNode {
  const change = useOptimisticMutation(setPayFirst);
  const [typing, setTyping] = useState<string | undefined>();
  const policy = event.payFirst;

  const apply = async (next: PayFirst, confirmed = false): Promise<void> => {
    if (samePolicy(policy, next)) return;
    const guard = await guardChange({
      title: m.payFirst.ask[next.mode](aboveText(next.aboveCents)),
      message: m.payFirst.askDetail,
      confirmLabel: m.payFirst.yes,
      action: 'event.editSettings',
      eventId: event.id,
      ...(confirmed ? { confirmed } : {}),
    });
    if (guard === null) return;
    change.mutate(
      { eventId: event.id, payFirst: next, ...guard },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: m.payFirst.done[next.mode](aboveText(next.aboveCents)) });
        },
      },
    );
  };

  const typed: Cents = typing === undefined ? cents(0) : moneyEntryCents(typing);
  return (
    <View style={{ gap: 10 }}>
      <View style={{ gap: 2 }}>
        <Text variant="bodyStrong" size={16} accessibilityRole="header">
          {m.payFirst.title}
        </Text>
        <Animated.View key={policy.mode} entering={fade.entering}>
          <Text variant="sub" accessibilityLiveRegion="polite">
            {modeDetail(policy)}
          </Text>
        </Animated.View>
      </View>
      <View
        role="radiogroup"
        accessibilityLabel={m.payFirst.title}
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}
      >
        {PAY_FIRST_ORDER.map((mode: PayFirstMode) => (
          <Chip
            key={mode}
            label={modeLabel(mode, policy.aboveCents)}
            role="radio"
            variant="soft"
            selected={policy.mode === mode}
            onPress={() => {
              void apply({ ...policy, mode });
            }}
          />
        ))}
      </View>
      {policy.mode === 'above' ? (
        <Animated.View entering={fade.entering} exiting={fade.exiting}>
          <Button
            label={m.payFirst.changeAmount}
            variant="soft"
            size="sm"
            icon="edit"
            onPress={() => {
              setTyping('');
            }}
            style={{ alignSelf: 'flex-start' }}
          />
        </Animated.View>
      ) : null}
      <Sheet
        open={typing !== undefined}
        onClose={() => {
          setTyping(undefined);
        }}
        title={m.payFirst.amountTitle}
        footer={
          <Button
            label={m.payFirst.amountYes(aboveText(validAbove(typed) ? typed : policy.aboveCents))}
            variant="primary"
            disabled={!validAbove(typed)}
            onPress={() => {
              setTyping(undefined);
              void apply({ mode: 'above', aboveCents: typed }, true);
            }}
          />
        }
      >
        <View style={{ gap: 12 }}>
          <Card variant="well" padding={14} style={{ alignItems: 'center' }}>
            <Text variant="amount" size={48} accessibilityLiveRegion="polite">
              {formatEur(typing === '' ? policy.aboveCents : typed)}
            </Text>
          </Card>
          <Text variant="sub">{m.payFirst.amountDetail}</Text>
          <Keypad
            onKey={(key) => {
              setTyping((current) => nextMoneyEntry(current ?? '', key));
            }}
          />
        </View>
      </Sheet>
    </View>
  );
}
