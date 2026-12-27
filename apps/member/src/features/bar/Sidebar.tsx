import type { ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { formatEur, type MemberId, type StationId } from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import { arrival, fade, listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { fontFamily, useTheme } from '@/theme';
import { AgeSign, Button, Chip, Divider, Pill, readAs, Sticker, Text, type StickerSource } from '@/ui';

import { useNow } from './clock.ts';
import { ageMinutes, waitedTooLong, type CountRow, type ShelfItem, type TicketLine } from './model.ts';
import { tb } from './strings.ts';
import { ticketLabel } from './TicketCard.tsx';

/**
 * The bar view's sidebar (BarView › `.side`): what's left to prepare, all day, by entry («Cervesa ×14»), and the
 * ready shelf: pickups to hand over with «Recollida», and deliveries to mark delivered with «Lliurar», in one tap; the
 * bar can also mark them on their way for a runner («De camí», DeliveryState below). A row's first line is what the bar
 * looks for: the number, the table or name, and the price; everything else goes under it. A pickup says how long it has waited; once nobody seems to be coming (ADR 0014) it offers «Portar-la» too. What no station
 * prepares (a bingo card) isn't on the counter, so each row lists it, in the cards' rose, to give with the order.
 */
export interface SidebarProps {
  readonly counts: readonly CountRow[];
  readonly shelf: readonly ShelfItem[];
  readonly stickerFor: (row: CountRow) => StickerSource | { readonly url: string } | undefined;
  readonly stationName: (stationId: StationId) => string;
  readonly memberName: (memberId: MemberId) => string | undefined;
  /** «Recollida» on a pickup, «Lliurar» on a delivery: handed over, charged first if it still owes. */
  readonly onCollect: (item: ShelfItem) => void;
  /** «Portar-la» on a pickup nobody came for: brought where the customer said they'd be, or «On és?» first. */
  readonly onBring?: (item: ShelfItem) => void;
  /**
   * A delivery with ready lines nobody carries: marked on its way. `runner` on a shared tablet («De camí», then
   * «Qui se l'emporta?»), `mine` on someone's own device («M'ho emporto»).
   */
  readonly take?: { readonly as: 'runner' | 'mine'; readonly onTake: (item: ShelfItem) => void };
  /** A delivery one member carries, on a shared tablet: «De camí · Marta» changes who carries it. */
  readonly onChangeRunner?: (item: ShelfItem) => void;
  /** Opens the order: charging a delivery, removing a line, cancelling. */
  readonly onOpen?: (item: ShelfItem) => void;
  /** Beside the queue (a tablet): its width. On a phone it fills the screen instead, as one of the bar's tabs. */
  readonly width?: number | 'fill';
  /** On a phone, each section is its own tab: «Recompte» or «Llestes». Both, beside the queue. */
  readonly sections?: 'both' | 'counts' | 'shelf';
}

export function Sidebar({
  counts,
  shelf,
  stickerFor,
  stationName,
  memberName,
  onCollect,
  onBring,
  take,
  onChangeRunner,
  onOpen,
  width = 322,
  sections = 'both',
}: SidebarProps): ReactNode {
  const theme = useTheme();
  const units = counts.reduce((sum, row) => sum + row.quantity, 0);
  const pickups = shelf.filter((item) => item.handover.kind === 'pickup').length;
  return (
    <View
      style={{
        ...(width === 'fill'
          ? { flex: 1, marginLeft: 16, marginRight: 16 }
          : { width, flexShrink: 0, marginRight: 18 }),
        marginBottom: 18,
        borderRadius: theme.radii.card,
        backgroundColor: theme.colors.surface,
        boxShadow: boxShadow(theme.shadows.card),
        overflow: 'hidden',
      }}
    >
      <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: 20, gap: 22 }}>
        {sections === 'shelf' ? null : (
          <View style={{ gap: 6 }}>
            <SectionHead title={tb.sidebar.counts} detail={tb.sidebar.units(units)} />
            <View>
              {counts.map((row) => (
                // A count that goes fades where it is: sliding up, it would cross the row above mid-way.
                <Animated.View
                  key={row.key}
                  entering={listItem.entering}
                  exiting={fade.exiting}
                  layout={listItem.layout}
                >
                  <View
                    {...readAs(tb.sidebar.countAria(row.name, row.quantity))}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 42, paddingVertical: 3 }}
                  >
                    <Sticker source={stickerFor(row)} size={28} />
                    <Text variant="lead" size={16} style={{ flex: 1, minWidth: 0 }} numberOfLines={1}>
                      {row.name}
                    </Text>
                    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 2 }}>
                      <Text variant="bodyStrong" size={17} tone="secondary">
                        ×
                      </Text>
                      <Text variant="amount" size={24} style={{ fontVariant: ['tabular-nums'] }}>
                        {String(row.quantity)}
                      </Text>
                    </View>
                  </View>
                  <Divider />
                </Animated.View>
              ))}
              {counts.length === 0 ? (
                <Text variant="body" tone="secondary" style={{ paddingVertical: 6 }}>
                  {tb.sidebar.countsEmpty}
                </Text>
              ) : null}
            </View>
          </View>
        )}

        {sections === 'counts' ? null : (
          <View style={{ gap: 6 }}>
            <SectionHead title={tb.sidebar.shelf} detail={tb.sidebar.shelfCount(pickups, shelf.length - pickups)} />
            <View>
              {shelf.map((item) => (
                <Animated.View
                  key={item.key}
                  entering={listItem.entering}
                  exiting={listItem.exiting}
                  layout={listItem.layout}
                >
                  <ShelfRow
                    item={item}
                    stationName={stationName}
                    memberName={memberName}
                    onCollect={onCollect}
                    {...(onBring === undefined ? {} : { onBring })}
                    {...(take === undefined ? {} : { take })}
                    {...(onChangeRunner === undefined ? {} : { onChangeRunner })}
                    {...(onOpen === undefined ? {} : { onOpen })}
                  />
                  <Divider />
                </Animated.View>
              ))}
              {shelf.length === 0 ? (
                <Text variant="body" tone="secondary" style={{ paddingVertical: 6 }}>
                  {tb.sidebar.shelfEmpty}
                </Text>
              ) : null}
            </View>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

function SectionHead({ title, detail }: { readonly title: string; readonly detail: string }): ReactNode {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
      <Text variant="heading" size={24} accessibilityRole="header">
        {title}
      </Text>
      <Text variant="sub" numberOfLines={1} style={{ flexShrink: 1 }}>
        {detail}
      </Text>
    </View>
  );
}

function shelfTitle(item: ShelfItem, memberName: (memberId: MemberId) => string | undefined): string {
  switch (item.handover.kind) {
    case 'pickup':
      return item.customerName ?? tb.sidebar.pickupTitle;
    case 'delivery':
      return item.handover.destination.kind === 'table'
        ? tb.ticket.table(item.handover.destination.tableLabel)
        : item.handover.destination.place;
    case 'onTheSpot': {
      const waiting = item.placedBy === undefined ? undefined : memberName(item.placedBy);
      return waiting === undefined ? tb.ticket.onTheSpot : tb.ticket.waitingFor(waiting);
    }
  }
}

function ShelfRow({
  item,
  stationName,
  memberName,
  onCollect,
  onBring,
  take,
  onChangeRunner,
  onOpen,
}: {
  readonly item: ShelfItem;
  readonly stationName: (stationId: StationId) => string;
  readonly memberName: (memberId: MemberId) => string | undefined;
  readonly onCollect: (item: ShelfItem) => void;
  readonly onBring?: (item: ShelfItem) => void;
  readonly take?: SidebarProps['take'];
  readonly onChangeRunner?: (item: ShelfItem) => void;
  readonly onOpen?: (item: ShelfItem) => void;
}): ReactNode {
  const { colors } = useTheme();
  const now = useNow();
  const pickup = item.handover.kind === 'pickup';
  // A pickup: how long it has waited, and where the customer said they'd be (ADR 0014).
  const late = waitedTooLong(item, now);
  const spot =
    item.handover.kind === 'pickup' && item.handover.destination !== undefined
      ? item.handover.destination.kind === 'table'
        ? tb.ticket.atTable(item.handover.destination.tableLabel)
        : item.handover.destination.place
      : undefined;
  const since =
    item.waitingSince === undefined
      ? tb.sidebar.readyAgo(ageMinutes(item.readyAt, now))
      : tb.sidebar.waitingAgo(ageMinutes(item.waitingSince, now));
  const ground =
    item.handover.kind === 'pickup'
      ? colors.catDrink
      : item.handover.kind === 'onTheSpot'
        ? colors.catFood
        : item.handover.destination.kind === 'table'
          ? colors.catBeer
          : colors.catMix;
  const owed =
    item.owedCents === 0
      ? undefined
      : item.paymentState === 'partlyPaid'
        ? tb.ticket.partlyPaid(item.owedCents)
        : tb.ticket.unpaid(item.owedCents);
  // A free order (all give-aways) has no price to show.
  const price = item.dueCents === 0 ? undefined : formatEur(item.dueCents);
  const paid = item.paymentState === 'paid' ? tb.ticket.paid : undefined;
  const title = shelfTitle(item, memberName);
  const taker = item.takenBy === undefined ? undefined : memberName(item.takenBy);
  // Under the order, on a row of its own that wraps: what can be done, then the state. Beside the order they'd squeeze
  // its table and its price.
  const actions: ReactNode = item.collectable ? (
    <>
      <Button
        label={tb.sidebar.collect}
        variant="tint"
        size="sm"
        haptic={false}
        accessibilityLabel={tb.sidebar.collectAria(item.number)}
        onPress={() => {
          onCollect(item);
        }}
        style={{ flexGrow: 1 }}
      />
      {late && onBring !== undefined ? (
        <Animated.View entering={arrival.entering} exiting={arrival.exiting} style={{ flexGrow: 1 }}>
          <Button
            label={tb.sidebar.bring}
            variant="soft"
            size="sm"
            icon="take"
            haptic={false}
            accessibilityLabel={tb.sidebar.bringAria(item.number)}
            onPress={() => {
              onBring(item);
            }}
          />
        </Animated.View>
      ) : null}
    </>
  ) : item.deliverable ? (
    <>
      <Button
        label={tb.sidebar.deliver}
        variant="primary"
        size="sm"
        haptic={false}
        accessibilityLabel={tb.sidebar.deliverAria(item.number)}
        onPress={() => {
          onCollect(item);
        }}
        style={{ flexGrow: 1 }}
      />
      <DeliveryState
        item={item}
        taker={taker}
        {...(take === undefined ? {} : { take })}
        {...(onChangeRunner === undefined ? {} : { onChangeRunner })}
      />
    </>
  ) : undefined;
  return (
    <View style={{ paddingVertical: 11, gap: 8 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tb.sidebar.rowAria(
          tb.ticket.openAria(ticketLabel(item.number)),
          title,
          price,
          owed ?? paid,
        )}
        disabled={onOpen === undefined}
        onPress={() => {
          haptics.selection();
          onOpen?.(item);
        }}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          minHeight: 54,
          borderRadius: 16,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <View
          style={{
            width: 54,
            height: 54,
            borderRadius: 27,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: ground,
          }}
        >
          <Text
            variant="number"
            size={26}
            style={{ fontFamily: fontFamily('display', 800), lineHeight: 30 }}
            numberOfLines={1}
            adjustsFontSizeToFit
          >
            {item.number === undefined ? tb.ticket.onTheSpot : String(item.number)}
          </Text>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
            <Text variant="heading" size={20} numberOfLines={2} style={{ flex: 1, minWidth: 0 }}>
              {title}
            </Text>
            {price === undefined ? null : (
              <Text
                variant="amount"
                size={20}
                numberOfLines={1}
                style={{ flexShrink: 0, fontVariant: ['tabular-nums'] }}
                {...(owed === undefined ? {} : { color: colors.badText })}
              >
                {price}
              </Text>
            )}
          </View>
          <Text variant="sub" numberOfLines={2} {...(late ? { color: colors.warnText } : {})}>
            {spot === undefined ? since : `${since} · ${spot}`}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
            {owed === undefined ? null : <Pill label={owed} tone="bad" />}
            {paid === undefined ? null : <Pill label={paid} tone="ok" glyph="check" />}
            {item.alcohol && pickup ? <AgeSign size={22} /> : null}
            {item.waitingStations.length > 0 ? (
              <Pill
                label={tb.sidebar.waitingStations(item.waitingStations.map(stationName).join(', '))}
                tone="neutral"
              />
            ) : null}
          </View>
        </View>
      </Pressable>
      {actions === undefined ? null : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>{actions}</View>
      )}
      {item.toGive.length === 0 ? null : (
        <View style={{ gap: 6 }}>
          {item.toGive.map((line) => (
            <Animated.View
              key={line.key}
              entering={listItem.entering}
              exiting={listItem.exiting}
              layout={listItem.layout}
            >
              <GiveLine line={line} />
            </Animated.View>
          ))}
        </View>
      )}
    </View>
  );
}

/**
 * A line to give with the order (a bingo card): nobody prepares it, so it isn't on the counter. Its sticker and its
 * name on the cards' rose, read as «Per donar: 2 Cartrons normals».
 */
function GiveLine({ line }: { readonly line: TicketLine }): ReactNode {
  const theme = useTheme();
  const picks = line.otherPicks.length === 0 ? '' : ` · ${tb.ticket.picks(line.otherPicks)}`;
  return (
    <View
      {...readAs(tb.sidebar.giveAria(line.title, line.otherPicks))}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 6,
        paddingLeft: 8,
        paddingRight: 14,
        borderRadius: theme.radii.pill,
        backgroundColor: theme.colors.catCard,
      }}
    >
      <Sticker source={line.illustration} size={30} accessibilityLabel={tb.sidebar.giveSticker} />
      <Text variant="lead" size={16} numberOfLines={2} style={{ flex: 1, minWidth: 0 }}>
        {`${line.title}${picks}`}
      </Text>
    </View>
  );
}

/**
 * A delivery's state, quieter than «Lliurar» and beside it: what nobody carries yet can be marked on its way («De camí» or «M'ho emporto»);
 * once one member carries it, «De camí · Marta», which a shared tablet can tap to change who carries it. Several
 * carriers read «De camí». Without the means to take (the demo), what's left waits for a member.
 */
function DeliveryState({
  item,
  taker,
  take,
  onChangeRunner,
}: {
  readonly item: ShelfItem;
  readonly taker: string | undefined;
  readonly take?: SidebarProps['take'];
  readonly onChangeRunner?: (item: ShelfItem) => void;
}): ReactNode {
  if (item.takeable) {
    if (take === undefined) return <Pill label={tb.sidebar.waitingMember} tone="warn" />;
    const runner = take.as === 'runner';
    return (
      <Animated.View entering={arrival.entering} exiting={arrival.exiting}>
        <Button
          label={runner ? tb.sidebar.onItsWay : tb.sidebar.takeMine}
          accessibilityLabel={runner ? tb.sidebar.onItsWayAria(item.number) : tb.sidebar.takeMineAria(item.number)}
          variant="soft"
          size="sm"
          icon="take"
          // The take plays its own success haptic; opening «Qui se l'emporta?» is a selection.
          haptic={runner ? 'selection' : false}
          onPress={() => {
            take.onTake(item);
          }}
        />
      </Animated.View>
    );
  }
  const label = item.takenBy === undefined || taker === undefined ? tb.sidebar.takenSomeone : tb.sidebar.taken(taker);
  if (item.takenBy !== undefined && onChangeRunner !== undefined) {
    return (
      <Animated.View entering={fade.entering} style={{ flexShrink: 1 }}>
        <Chip
          label={label}
          glyph="take"
          accessibilityLabel={tb.sidebar.changeRunnerAria(taker)}
          onPress={() => {
            onChangeRunner(item);
          }}
        />
      </Animated.View>
    );
  }
  return (
    <Animated.View entering={fade.entering} style={{ flexShrink: 1 }}>
      <Pill label={label} tone="info" />
    </Animated.View>
  );
}
