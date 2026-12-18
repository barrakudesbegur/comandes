import type { ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import type { AskCashAmount } from '@comandes/domain';

import { useOptimisticMutation, type Event } from '@/api';
import { fade } from '@/motion';
import { haptics } from '@/platform/haptics';
import { Chip, Text, toast } from '@/ui';

import { guardChange } from '../guard.tsx';
import { setAskCashAmount } from '../mutations.ts';
import { m } from '../strings.ts';
import { ASK_CASH_AMOUNT_ORDER } from './model.ts';

/**
 * «Amb què pagaran en efectiu?», under «Cobrar abans de preparar»: «A la cistella i a la comanda», «Només a la comanda»
 * or «Mai». Nothing to confirm (it only changes a question customers may skip), but a shared device still asks for a
 * manager's PIN. It changes at once, for every customer.
 */
export function CashAmountSetting({ event }: { readonly event: Event }): ReactNode {
  const change = useOptimisticMutation(setAskCashAmount);
  const current = event.askCashAmount;

  const apply = async (next: AskCashAmount): Promise<void> => {
    if (next === current) return;
    const guard = await guardChange({
      title: m.askCash.title,
      action: 'event.editSettings',
      eventId: event.id,
      confirmed: true,
    });
    if (guard === null) return;
    change.mutate(
      { eventId: event.id, askCashAmount: next, ...guard },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: m.askCash.done[next] });
        },
      },
    );
  };

  return (
    <View style={{ gap: 10 }}>
      <View style={{ gap: 2 }}>
        <Text variant="bodyStrong" size={16} accessibilityRole="header">
          {m.askCash.title}
        </Text>
        <Animated.View key={current} entering={fade.entering}>
          <Text variant="sub" accessibilityLiveRegion="polite">
            {m.askCash.detail[current]}
          </Text>
        </Animated.View>
      </View>
      <View
        role="radiogroup"
        accessibilityLabel={m.askCash.title}
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}
      >
        {ASK_CASH_AMOUNT_ORDER.map((mode: AskCashAmount) => (
          <Chip
            key={mode}
            label={m.askCash[mode]}
            role="radio"
            variant="soft"
            selected={current === mode}
            onPress={() => {
              void apply(mode);
            }}
          />
        ))}
      </View>
    </View>
  );
}
