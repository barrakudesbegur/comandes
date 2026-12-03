import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { formatEur, type EventId } from '@comandes/domain';

import { useOptimisticMutation, type Order } from '@/api';
import { listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { useTheme } from '@/theme';
import { Button, Card, EmptyState, Glyph, ListRow, Screen, SearchField, Sheet, SkeletonCard, Text, toast } from '@/ui';

import { NotAllowed } from '../components.tsx';
import { openOrdersForManagerQuery, unmatchedPaymentsQuery } from '../data/queries.ts';
import type { UnmatchedPayment } from '../data/types.ts';
import { clock } from '../format.ts';
import { guardChange, useManagerAccess } from '../guard.tsx';
import { attachUnmatchedPayment } from '../mutations.ts';
import { m } from '../strings.ts';

/** Card payments taken in Stripe's own app whose note matched no order (screens.md › Unmatched card payments). */
export function UnmatchedPaymentsScreen(): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const access = useManagerAccess();
  const payments = useQuery(unmatchedPaymentsQuery(eventId));
  const [attaching, setAttaching] = useState<UnmatchedPayment | undefined>(undefined);
  const { colors } = useTheme();
  const list = payments.data ?? [];
  return (
    <Screen
      title={m.cards.title}
      {...(eyebrow === undefined ? {} : { eyebrow })}
      back={{ fallback: { href: { pathname: '/[eventId]/manage', params: { eventId } }, label: m.hub.title } }}
    >
      {!access.allowed ? (
        <NotAllowed />
      ) : (
        <>
          <Text variant="sub" size={14}>
            {m.cards.lead}
          </Text>
          {payments.data === undefined ? (
            <SkeletonCard />
          ) : list.length === 0 ? (
            <EmptyState title={m.cards.empty} detail={m.cards.emptyDetail} stickers={['product-cartro-normal']} />
          ) : (
            list.map((payment) => (
              <Animated.View
                key={payment.id}
                entering={listItem.entering}
                exiting={listItem.exiting}
                layout={listItem.layout}
              >
                <Card padding={16} style={{ gap: 12 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <View
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: 22,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: colors.infoBg,
                      }}
                    >
                      <Glyph name="tapToPay" color={colors.infoText} size={22} />
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text variant="amount" size={24}>
                        {formatEur(payment.amountCents)}
                      </Text>
                      <Text variant="sub">
                        {`${m.cards.card(payment.cardBrand, payment.last4)} · ${clock(payment.takenAt)}`}
                      </Text>
                      <Text variant="bodyStrong" size={14}>
                        {m.cards.note(payment.note)}
                      </Text>
                    </View>
                  </View>
                  <Button
                    label={m.cards.attach}
                    variant="primary"
                    size="sm"
                    onPress={() => {
                      setAttaching(payment);
                    }}
                  />
                </Card>
              </Animated.View>
            ))
          )}
          <AttachSheet
            eventId={eventId}
            payment={attaching}
            onClose={() => {
              setAttaching(undefined);
            }}
          />
        </>
      )}
    </Screen>
  );
}

function orderName(order: Order): string {
  return order.number === undefined ? 'comanda' : `comanda ${String(order.number)}`;
}

function AttachSheet({
  eventId,
  payment,
  onClose,
}: {
  readonly eventId: EventId;
  readonly payment: UnmatchedPayment | undefined;
  readonly onClose: () => void;
}): ReactNode {
  const orders = useQuery({ ...openOrdersForManagerQuery(eventId), enabled: payment !== undefined });
  const attach = useOptimisticMutation(attachUnmatchedPayment);
  const [search, setSearch] = useState('');
  const query = search.trim().toLocaleLowerCase('ca');
  const candidates = (orders.data ?? [])
    .filter((order) => payment !== undefined && order.money.balanceCents >= payment.amountCents)
    .filter((order) => {
      if (query === '') return true;
      const table =
        order.handover.kind === 'delivery' && order.handover.destination.kind === 'table'
          ? order.handover.destination.tableLabel
          : '';
      return String(order.number ?? '').includes(query) || table.toLocaleLowerCase('ca').includes(query);
    })
    .sort((a, b) => {
      // The note often holds the order number or the table: those first.
      const note = payment?.note?.toLocaleLowerCase('ca') ?? '';
      const score = (order: Order) => (note !== '' && note.includes(String(order.number ?? '—')) ? 0 : 1);
      return score(a) - score(b);
    });

  const pick = async (order: Order): Promise<void> => {
    if (payment === undefined) return;
    onClose();
    const amount = formatEur(payment.amountCents);
    const guard = await guardChange({
      title: m.cards.attachAsk(amount, orderName(order)),
      message: m.cards.attachDetail,
      confirmLabel: m.cards.attachYes,
      action: 'unmatchedPayment.attach',
      eventId,
      targetId: order.id,
    });
    if (guard === null) return;
    attach.mutate(
      { eventId, paymentId: payment.id, orderId: order.id, ...guard },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: m.cards.attached(orderName(order)) });
        },
      },
    );
  };

  return (
    <Sheet open={payment !== undefined} onClose={onClose} title={m.cards.pickOrder} snapPoints={[0.75]}>
      {payment === undefined ? null : (
        <>
          <Text variant="sub">{m.cards.pickLead(formatEur(payment.amountCents))}</Text>
          <SearchField value={search} onChangeText={setSearch} placeholder={m.cards.search} />
          <Card variant="well" padding={14} style={{ paddingVertical: 2 }}>
            {candidates.length === 0 ? (
              <Text variant="bodyStrong" tone="secondary" style={{ paddingVertical: 14 }}>
                {orders.isPending ? '…' : m.cards.noOrders}
              </Text>
            ) : (
              candidates.map((order, index) => (
                <ListRow
                  key={order.id}
                  title={m.cards.orderLine(order.number, formatEur(order.money.balanceCents))}
                  subtitle={order.lines
                    .map((line) =>
                      line.kind === 'menuEntry' ? `${String(line.quantity)} × ${line.productName}` : line.description,
                    )
                    .join(', ')}
                  divider={index < candidates.length - 1}
                  onPress={() => {
                    void pick(order);
                  }}
                />
              ))
            )}
          </Card>
        </>
      )}
    </Sheet>
  );
}
