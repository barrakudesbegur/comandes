import type { ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import type { EventId, MemberId } from '@comandes/domain';

import { useOptimisticMutation, type Order } from '@/api';
import { arrival, fade, listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import { Button, Card, Glyph, Text, toast } from '@/ui';

import type { Acted } from './acting.ts';
import type { Going } from './collect.ts';
import { collectSpot, lineSummary, linesToGiveOnCollect, minutesSince, waitsToBeCollected } from './model.ts';
import { goCollectOrder, holdOrder, releaseOrder } from './mutations.ts';
import { OrderNumber } from './parts.tsx';
import { PayingLine } from './PayingLine.tsx';
import type { VenueMap } from './queries.ts';
import { s } from './strings.ts';
import { VenueMiniMap } from './VenueMiniMap.tsx';

/**
 * «Cobrar abans de preparar» (ADR 0018) on a phone: the changes («Hi vaig», «Preparar igualment», «Cobrar abans de
 * preparar»), an order's card in Per portar, the banner on its detail, and how the customer says they'll pay.
 */

const UNDO_MS = 8000;

/**
 * The changes to an order's hold, each with its toast. Letting one through and holding one undo each other («Desfer»),
 * as on the bar's tablet. `memberId` is who does it on this device; a shared one's comes with the tap (`actor`).
 */
export function useHoldActions(
  eventId: EventId,
  memberId: MemberId | undefined,
): {
  readonly go: (order: Order, actor: Acted) => void;
  readonly letThrough: (order: Order, actor: Acted) => void;
  readonly hold: (order: Order, actor: Acted) => void;
} {
  const goCollect = useOptimisticMutation(goCollectOrder);
  const release = useOptimisticMutation(releaseOrder);
  const holding = useOptimisticMutation(holdOrder);
  const inputFor = (order: Order, actor: Acted) => ({
    eventId,
    orderId: order.id,
    memberId: actor.actingMember ?? memberId,
    ...actor,
  });
  const undo = (run: () => void) => ({
    label: t.common.undo,
    onPress: () => {
      haptics.selection();
      run();
    },
  });
  return {
    go: (order, actor) => {
      const who = actor.actingMember ?? memberId;
      if (who === undefined) return;
      haptics.success();
      goCollect.mutate({ ...inputFor(order, actor), memberId: who });
      toast.show({ message: s.collect.gone });
    },
    letThrough: (order, actor) => {
      const input = inputFor(order, actor);
      haptics.success();
      release.mutate(input);
      toast.show({
        message: s.collect.released(order.number),
        duration: UNDO_MS,
        action: undo(() => {
          holding.mutate(input);
        }),
      });
    },
    hold: (order, actor) => {
      const input = inputFor(order, actor);
      haptics.warning();
      holding.mutate(input);
      toast.show({
        message: s.collect.held(order.number),
        duration: UNDO_MS,
        action: undo(() => {
          release.mutate(input);
        }),
      });
    },
  };
}

/** «Porta-li: 2 Cartrons normals»: what's ready goes with whoever collects. */
function GiveLine({ order }: { readonly order: Order }): ReactNode {
  const { colors } = useTheme();
  const lines = linesToGiveOnCollect(order);
  if (lines.length === 0) return null;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingVertical: 8,
        paddingHorizontal: 14,
        borderRadius: 999,
        backgroundColor: colors.catCard,
      }}
    >
      <Glyph name="take" color={colors.text} size={18} />
      <Text variant="bodyStrong" size={15} style={{ flexShrink: 1 }}>
        {s.collect.bring(lines)}
      </Text>
    </View>
  );
}

/**
 * An order on hold in Per portar: its number, where, what, how long it waits, how they'll pay, and what to bring.
 * - Nobody going: «Hi vaig» and «Cobrar 42,50 €».
 * - Me: its table on the map, «Cobrar», and «Preparar igualment» or «No hi és» once there.
 * - Someone else: quiet, «Hi va Marta».
 * A tap on it opens the order, whose detail has everything else. `highlighted`: a push opened it.
 */
export function CollectCard({
  order,
  going,
  goingName,
  venue,
  now,
  highlighted,
  onOpen,
  onGo,
  onCharge,
  onRelease,
  onNotThere,
}: {
  readonly order: Order;
  readonly going: Going;
  readonly goingName: string | undefined;
  readonly venue: VenueMap | undefined;
  readonly now: number;
  readonly highlighted: boolean;
  readonly onOpen: () => void;
  readonly onGo: () => void;
  readonly onCharge: () => void;
  readonly onRelease: () => void;
  readonly onNotThere: () => void;
}): ReactNode {
  const { colors } = useTheme();
  const spot = collectSpot(order);
  const where = spot === undefined ? '' : s.where(spot);
  const late = waitsToBeCollected(order, now);
  const waits = order.hold === undefined ? '' : s.collect.waits(minutesSince(order.hold.at, now));
  const other = going.kind === 'other';
  return (
    <Animated.View entering={arrival.entering} exiting={listItem.exiting} layout={listItem.layout}>
      <Card
        {...(highlighted ? { selected: true } : {})}
        {...(other ? { variant: 'flat' as const } : {})}
        style={{
          padding: 12,
          paddingBottom: 14,
          gap: 12,
          ...(other
            ? { borderWidth: 2, borderStyle: 'dashed', borderColor: colors.line, backgroundColor: colors.catOff }
            : {}),
        }}
      >
        <Card
          variant="flat"
          onPress={onOpen}
          accessibilityLabel={[s.collect.open(order.number, where), waits].join(', ')}
          style={{
            flexDirection: 'row',
            alignItems: 'flex-start',
            gap: 12,
            minHeight: 48,
            backgroundColor: 'transparent',
          }}
        >
          <OrderNumber number={order.number} size={44} minWidth={52} />
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
              <Text variant="lead" numberOfLines={1} style={{ flexShrink: 1 }}>
                {where}
              </Text>
              <Text variant="label" {...(late ? { color: colors.warnText } : {})}>
                {other ? s.collect.goesNow(goingName ?? '…') : waits}
              </Text>
            </View>
            <Text variant="sub" size={14}>
              {lineSummary(order)}
            </Text>
          </View>
          <View style={{ marginTop: 10 }}>
            <Glyph name="chevronRight" color={colors.text3} size={22} />
          </View>
        </Card>
        <PayingLine order={order} />
        {other ? null : <GiveLine order={order} />}
        {going.kind === 'me' && venue !== undefined && spot?.kind === 'table' ? (
          <VenueMiniMap map={venue} tableId={spot.tableId} accessibilityLabel={s.deliver.mapLabel(spot.label)} />
        ) : null}
        {other ? null : (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {going.kind === 'me' ? null : (
              <Button
                label={s.collect.go}
                accessibilityLabel={s.collect.goAria(order.number, where)}
                variant="soft"
                haptic={false}
                onPress={onGo}
                style={{ flexGrow: 1 }}
              />
            )}
            <Button
              label={s.deliver.charge(order.money.balanceCents)}
              variant="primary"
              onPress={onCharge}
              style={{ flexGrow: 2 }}
            />
          </View>
        )}
        {going.kind === 'me' ? (
          <Animated.View entering={fade.entering} style={{ flexDirection: 'row', gap: 10 }}>
            <Button
              label={s.collect.release}
              variant="soft"
              size="sm"
              haptic={false}
              onPress={onRelease}
              style={{ flexGrow: 1 }}
            />
            <Button
              label={s.collect.notThere}
              accessibilityLabel={s.collect.notThereAria(order.number)}
              variant="soft"
              size="sm"
              onPress={onNotThere}
              style={{ flexGrow: 1 }}
            />
          </Animated.View>
        ) : null}
      </Card>
    </Animated.View>
  );
}

/**
 * On the detail of an order on hold, before anything else: that nobody makes it yet, who goes to collect it, how
 * they'll pay and what to bring, with «Hi vaig» and «Preparar igualment». «Cobrar» is the detail's own main button.
 */
export function HoldBanner({
  order,
  going,
  goingName,
  now,
  onGo,
  onRelease,
}: {
  readonly order: Order;
  readonly going: Going;
  readonly goingName: string | undefined;
  readonly now: number;
  readonly onGo: () => void;
  readonly onRelease: () => void;
}): ReactNode {
  const { colors } = useTheme();
  const spot = collectSpot(order);
  const waited = order.hold === undefined ? 0 : minutesSince(order.hold.at, now);
  const who =
    going.kind === 'nobody'
      ? waited < 1
        ? undefined
        : s.collect.waits(waited)
      : going.kind === 'me'
        ? s.collect.youGo
        : s.collect.goes(goingName ?? '…', s.find.ago(minutesSince(going.since, now)));
  return (
    <Animated.View
      entering={arrival.entering}
      layout={listItem.layout}
      role="status"
      style={{ gap: 12, borderRadius: 26, padding: 16, backgroundColor: colors.warnBg }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
        <Glyph name="clock" color={colors.warnText} size={26} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="h" size={19} color={colors.warnText}>
            {s.collect.bannerTitle}
          </Text>
          <Text variant="bodyStrong" size={14} color={colors.warnText}>
            {s.collect.bannerDetail}
          </Text>
          {who === undefined ? null : (
            <Text variant="bodyStrong" size={14} color={colors.warnText}>
              {s.capitalized(who)}
            </Text>
          )}
        </View>
      </View>
      <PayingLine order={order} color={colors.warnText} size={14} />
      <GiveLine order={order} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {spot === undefined || going.kind === 'me' ? null : (
          <Button
            label={s.collect.go}
            accessibilityLabel={s.collect.goAria(order.number, s.where(spot))}
            size="sm"
            haptic={false}
            onPress={onGo}
            style={{ flexGrow: 1 }}
          />
        )}
        <Button label={s.collect.release} size="sm" haptic={false} onPress={onRelease} style={{ flexGrow: 1 }} />
      </View>
    </Animated.View>
  );
}
