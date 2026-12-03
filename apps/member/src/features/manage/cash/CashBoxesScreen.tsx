import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { formatEur } from '@comandes/domain';

import { errorMessage, toApiError, useOptimisticMutation } from '@/api';
import { listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useCurrentEvent, useEventEyebrow, useEventId } from '@/shell/event-context';
import { Banner, Button, EmptyState, Keypad, Screen, Sheet, SkeletonCard, Text, toast, useMoneyEntry } from '@/ui';

import { ManagerNav, NotAllowed } from '../components.tsx';
import { cashBoxesQuery } from '../data/queries.ts';
import type { CashBox } from '../data/types.ts';
import { guardChange, useManagerAccess } from '../guard.tsx';
import { setCashBoxFloat } from '../mutations.ts';
import { m } from '../strings.ts';
import { BoxRow } from './BoxRow.tsx';
import { cashStrings as c } from './strings.ts';

/** The cash boxes (screens.md › Manager tools › Cash boxes): each box's float, expected, counted and difference. */
export function CashBoxesScreen(): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const access = useManagerAccess();
  return (
    <Screen
      title={c.title}
      {...(eyebrow === undefined ? {} : { eyebrow })}
      back={{ fallback: { href: { pathname: '/[eventId]/manage', params: { eventId } }, label: m.hub.title } }}
      toolbar={access.allowed ? <ManagerNav eventId={eventId} /> : undefined}
    >
      {access.allowed ? <Boxes /> : <NotAllowed />}
    </Screen>
  );
}

function Boxes(): ReactNode {
  const eventId = useEventId();
  const event = useCurrentEvent();
  const query = useQuery(cashBoxesQuery(eventId));
  const [floatFor, setFloatFor] = useState<CashBox | undefined>(undefined);
  if (query.isPending) {
    return (
      <View style={{ gap: 12 }}>
        <SkeletonCard lines={2} />
        <SkeletonCard lines={2} />
      </View>
    );
  }
  if (query.isError) {
    return <Banner tone="bad" glyph="warning" title={errorMessage(toApiError(query.error))} />;
  }
  const boxes = query.data;
  const canSetFloat = event.status !== 'closed';
  return (
    <>
      <Text variant="body" tone="secondary">
        {c.lead}
      </Text>
      {boxes.length === 0 ? <EmptyState title={c.empty} detail={c.emptyDetail} stickers={['product-xarrup']} /> : null}
      {boxes.map((box) => (
        <Animated.View key={box.id} entering={listItem.entering} layout={listItem.layout}>
          <BoxRow
            box={box}
            onPress={() => {
              router.push({ pathname: '/[eventId]/manage/cash/[boxId]', params: { eventId, boxId: box.id } });
            }}
            footer={
              <View style={{ gap: 10 }}>
                <Text variant="sub">{c.breakdown(box.floatCents, box.paymentsCents, box.refundsCents)}</Text>
                {canSetFloat ? (
                  <Button
                    label={box.floatCents === undefined ? c.setFloat : c.changeFloat}
                    size="sm"
                    variant="soft"
                    icon="cash"
                    onPress={() => {
                      setFloatFor(box);
                    }}
                  />
                ) : null}
              </View>
            }
          />
        </Animated.View>
      ))}
      {floatFor === undefined ? null : (
        <FloatSheet
          box={floatFor}
          onClose={() => {
            setFloatFor(undefined);
          }}
        />
      )}
    </>
  );
}

/** The float: what a box starts with, typed on the money keypad. */
function FloatSheet({ box, onClose }: { readonly box: CashBox; readonly onClose: () => void }): ReactNode {
  const eventId = useEventId();
  const amount = useMoneyEntry(box.floatCents === undefined ? '' : formatEur(box.floatCents, { symbol: false }));
  const save = useOptimisticMutation(setCashBoxFloat);
  const submit = async (): Promise<void> => {
    const guard = await guardChange({
      title: c.floatAsk(box.label, amount.cents),
      message: c.floatDetail,
      confirmLabel: c.floatYes,
      action: 'cashBox.setFloat',
      eventId,
      targetId: box.id,
    });
    if (guard === null) return;
    onClose();
    save.mutate(
      { eventId, boxId: box.id, floatCents: amount.cents, ...guard },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: c.floatSaved(box.label, amount.cents) });
        },
      },
    );
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={c.floatTitle(box.label)}
      footer={
        <Button
          label={c.floatYes}
          variant="primary"
          disabled={amount.cents === (box.floatCents ?? -1)}
          onPress={() => {
            void submit();
          }}
        />
      }
    >
      <Text variant="sub">{c.floatLead}</Text>
      <Text variant="bodyStrong" tone="secondary">
        {c.floatNow(box.floatCents)}
      </Text>
      <View style={{ alignItems: 'center', paddingVertical: 8 }}>
        <Text variant="amount" size={56} accessibilityLiveRegion="polite">
          {formatEur(amount.cents)}
        </Text>
      </View>
      <Keypad onKey={amount.press} />
    </Sheet>
  );
}
