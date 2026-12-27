import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { handsOverOnPayment, type LineId, type MemberId, type OrderId, type StationId } from '@comandes/domain';

import {
  eventQuery,
  menuQuery,
  openOrdersQuery,
  queryClient,
  reconnectLive,
  useOptimisticMutation,
  useUnreadableOrders,
  type Order,
} from '@/api';
import { useBring } from '@/features/orders/bring';
import { holdOrder, releaseOrder, takeOrders } from '@/features/orders/mutations';
import { assignmentsQuery } from '@/features/orders/queries';
import { ChargeSheet, type ChargeResult } from '@/features/selling';
import { haptics } from '@/platform/haptics';
import { sounds } from '@/platform/sounds';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import {
  BackChip,
  Banner,
  Bubbles,
  Button,
  Chip,
  confirm,
  EmptyState,
  entrySticker,
  SegmentedControl,
  toast,
} from '@/ui';

import type { Actor, ActorTurn } from './acting-gate.ts';
import {
  ActingChip,
  announceNobody,
  announcePick,
  NamePickerDialog,
  RunnerPickerDialog,
  withActor,
} from './ActingMember.tsx';
import { requestApproval } from './Approval.tsx';
import { useScreenAwake } from './awake.ts';
import { BarHeader } from './BarHeader.tsx';
import { useClockOnForeground, useNow } from './clock.ts';
import { useBarConnection, useBarDevice } from './device.tsx';
import { HeldStrip } from './HeldStrip.tsx';
import { useActingIdle } from './idle-watch.ts';
import { usePendingIntents } from './intents.ts';
import { leaveTabletMode } from './leave.ts';
import { columnsFor } from './masonry.ts';
import {
  allDayCounts,
  applyIntents,
  arrivalKey,
  arrivals,
  completesOrder,
  heldOrders,
  readyShelf,
  stationQueue,
  stillToHandOver,
  type CountRow,
  type HeldItem,
  type ShelfItem,
  type StationTicket,
} from './model.ts';
import { handOverOrder, markTicketReady, setCustomerOrdering, undoTicketReady } from './mutations.ts';
import { PaidOrders, RefundFromBar } from './PaidOrders.tsx';
import { rosterQuery, stationsQuery } from './queries.ts';
import { QueueHead } from './QueueHead.tsx';
import { runnersFor } from './runner.ts';
import { SalePanel } from './SalePanel.tsx';
import { Sidebar } from './Sidebar.tsx';
import { StationPicker } from './StationPicker.tsx';
import { onlyPreparingStation, preparingStations } from './stations.ts';
import { chooseStation, restoreActingMember, useActingMember, useStrikes, type ActingMember } from './stores.ts';
import { tb } from './strings.ts';
import { TicketCard } from './TicketCard.tsx';
import { TicketMasonry } from './TicketMasonry.tsx';

/**
 * The bar view (screens.md › Bar view): the member app on a tablet at a station, for hours, shared by several
 * members, in a noisy dark tent. Glanceable (big numbers, colour-coded ages), fast (every tap optimistic) and it never
 * loses a ticket: the queue comes from the open orders the live socket keeps in the cache (persisted, so a restart
 * shows it at once), with this device's pending changes laid over it until the API confirms them.
 */
const GAP = 14;
/** How long a handover waits for «Desfer» before it's sent. */
const HANDOVER_UNDO_MS = 5000;
const READY_UNDO_MS = 8000;

/** A first guess of a ticket's height, before it's measured (BarView › the masonry's `est`). */
function estimateTicket(ticket: StationTicket): number {
  const lines = ticket.lines.reduce(
    (sum, line) =>
      sum +
      54 +
      (line.otherPicks.length > 0 || line.priceLabel !== undefined ? 20 : 0) +
      (line.note === undefined ? 0 : 32),
    0,
  );
  return 236 + lines;
}

/** Narrower than this, there's no room for the sidebar beside the queue: a phone. */
const SIDEBAR_MIN_WIDTH = 760;

type PhoneTab = 'queue' | 'counts' | 'shelf';

/** A phone's bar view: «Per fer», «Recompte» and «Llestes», one at a time. */
function PhoneTabs({
  value,
  onChange,
  queued,
  ready,
}: {
  readonly value: PhoneTab;
  readonly onChange: (tab: PhoneTab) => void;
  readonly queued: number;
  readonly ready: number;
}): ReactNode {
  return (
    <View style={{ paddingHorizontal: 14, paddingBottom: 10 }}>
      <SegmentedControl
        accessibilityLabel={tb.phoneTabs.label}
        value={value}
        onChange={onChange}
        segments={[
          { value: 'queue', label: tb.phoneTabs.queue(queued) },
          { value: 'counts', label: tb.phoneTabs.counts },
          { value: 'shelf', label: tb.phoneTabs.shelf(ready) },
        ]}
      />
    </View>
  );
}

export function BarView(): ReactNode {
  const device = useBarDevice();
  const { eventId, shared } = device;
  useScreenAwake();
  // A shared tablet left untouched for five minutes goes back to «Ningú» (idle.ts).
  useActingIdle(device.eventId, device.shared);
  useClockOnForeground();
  const theme = useTheme();
  const router = useRouter();
  const { width: windowWidth } = useWindowDimensions();
  const now = useNow();

  useEffect(() => {
    restoreActingMember(eventId, shared);
  }, [eventId, shared]);
  // Who is using a shared device. Nobody («Ningú») is a normal state: the bar stays in view, and a change asks
  // «Qui ets?» first, then goes on with the same tap (`act`).
  const acting = useActingMember(eventId);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saleOpen, setSaleOpen] = useState(false);
  const [queueWidth, setQueueWidth] = useState(0);
  // Changes held back for a few seconds so «Desfer» can stop them: the API has no way back from a handover.
  const [collecting, setCollecting] = useState<ReadonlySet<OrderId>>(() => new Set());
  const [finishing, setFinishing] = useState<ReadonlySet<string>>(() => new Set());
  // An order on hold charged at the bar (ADR 0018): the payment that settles it sends it to the queue.
  const [heldCharging, setHeldCharging] = useState<{ readonly order: Order; readonly actor: Actor } | undefined>();
  // An order that owes, handed over from the shelf: charged first, both by whoever tapped «Recollida» or «Lliurar».
  const [charging, setCharging] = useState<
    { readonly order: Order; readonly item: ShelfItem; readonly actor: Actor } | undefined
  >();
  // «Cobrades», and the order being refunded from it.
  const [paidOpen, setPaidOpen] = useState(false);
  const [refunding, setRefunding] = useState<{ readonly order: Order; readonly actor: Actor } | undefined>();
  // On a phone, the queue, the counts and the shelf take turns (a tablet shows them side by side).
  const [phoneTab, setPhoneTab] = useState<PhoneTab>('queue');
  // A delivery the bar marks on its way: whose runner to ask for, and the takes held back for «Desfer».
  const [runnerFor, setRunnerFor] = useState<ShelfItem | undefined>();
  const [taking, setTaking] = useState<ReadonlyMap<OrderId, MemberId>>(() => new Map());

  const event = useQuery(eventQuery(eventId));
  const orders = useQuery(openOrdersQuery(eventId));
  const stations = useQuery(stationsQuery(eventId));
  const roster = useQuery(rosterQuery(eventId));
  const menu = useQuery(menuQuery(eventId));
  const intents = usePendingIntents();
  // Orders a newer API sent that this version can't read: never acted on, but never silently missing either.
  const unreadable = useUnreadableOrders(eventId);
  const connection = useBarConnection();

  // Only stations that prepare are offered («Cartrons» has no queue); a device already at another keeps working there.
  const preparing = stations.data === undefined ? undefined : preparingStations(stations.data);
  const onlyStation = onlyPreparingStation(stations.data)?.id;
  const stationId: StationId | undefined = device.stationId ?? onlyStation;
  const station = stations.data?.find((candidate) => candidate.id === stationId);
  const strikes = useStrikes(eventId, stationId);

  const effective = applyIntents(orders.data ?? [], intents, new Date(now).toISOString());
  const queue =
    stationId === undefined ? [] : stationQueue(effective, stationId).filter((ticket) => !finishing.has(ticket.key));
  const shelf =
    stationId === undefined
      ? []
      : readyShelf(effective, stationId, stations.data)
          .filter((item) => !collecting.has(item.orderId))
          // A take held back for «Desfer» already reads «De camí · Marta».
          .map((item) => {
            const runner = taking.get(item.orderId);
            return runner === undefined ? item : { ...item, takenBy: runner, takeable: false };
          });
  const held = stationId === undefined ? [] : heldOrders(effective, stationId, now);
  const counts = allDayCounts(queue, strikes.struck);

  // New tickets: a sound and a tap of the haptics, once per batch (a reconnect can bring several at once).
  const seenRef = useRef<{ keys: ReadonlySet<string>; primed: boolean }>({ keys: new Set(), primed: false });
  const queueKeys = queue.map(arrivalKey).join(' ');
  const loaded = orders.data !== undefined;
  useEffect(() => {
    if (!loaded) return;
    const next = arrivals(seenRef.current.keys, queueKeys === '' ? [] : queueKeys.split(' '), seenRef.current.primed);
    seenRef.current = { keys: next.seen, primed: true };
    if (next.fresh.length > 0) {
      sounds.newTicket();
      haptics.impact();
    }
  }, [loaded, queueKeys]);

  // Strikes of lines that left the queue are forgotten.
  const lineKeys = queue.flatMap((ticket) => ticket.lines.map((line) => line.key)).join(' ');
  const { prune } = strikes;
  useEffect(() => {
    if (!loaded) return;
    prune(new Set(lineKeys === '' ? [] : lineKeys.split(' ')));
  }, [loaded, lineKeys, prune]);

  const ready = useOptimisticMutation(markTicketReady);
  const unready = useOptimisticMutation(undoTicketReady);
  const handOver = useOptimisticMutation(handOverOrder);
  const ordering = useOptimisticMutation(setCustomerOrdering);
  const take = useOptimisticMutation(takeOrders);
  const hold = useOptimisticMutation(holdOrder);
  const release = useOptimisticMutation(releaseOrder);
  const assignments = useQuery(assignmentsQuery(eventId)).data?.assignments ?? [];

  /**
   * Runs a change with who does it: at once, or after «Qui ets?» when nobody is picked on a shared device. Every
   * change below takes its actor from here, never from a value read before the tap (the picker may have just set it),
   * and keeps it in its input, so a change queued by Laia is still Laia's when it's sent.
   */
  const act = (run: (turn: ActorTurn<ActingMember>) => void): void => {
    withActor(eventId, shared, run);
  };

  const stationName = (id: StationId): string =>
    stations.data?.find((candidate) => candidate.id === id)?.name ?? tb.header.station;
  const memberName = (id: string): string | undefined => roster.data?.find((member) => member.id === id)?.shortName;
  const stickerFor = (row: CountRow) => {
    if (row.illustration !== undefined) return row.illustration;
    const entry = menu.data?.entries.find((candidate) => candidate.id === row.menuEntryId);
    return entry === undefined ? undefined : entrySticker(entry, { variantId: row.variantId, optionIds: [] });
  };

  const onReady = (ticket: StationTicket, lineIds?: readonly LineId[]): void => {
    act(({ actor }) => {
      markReady(ticket, actor, lineIds);
    });
  };

  const markReady = (ticket: StationTicket, actor: Actor, lineIds?: readonly LineId[]): void => {
    const part = lineIds !== undefined && lineIds.length < ticket.lines.length;
    const input = {
      eventId,
      orderId: ticket.orderId,
      stationId: ticket.stationId,
      ...actor,
      ...(part ? { lineIds } : {}),
    };
    const waitingFor = ticket.placedBy === undefined ? undefined : memberName(ticket.placedBy);
    const order = effective.find((candidate) => candidate.id === ticket.orderId);
    if (
      !part &&
      ticket.handover.kind === 'onTheSpot' &&
      order !== undefined &&
      completesOrder(order, ticket.stationId)
    ) {
      // The last ticket of an on-the-spot order hands it over by itself (its member is waiting at the bar), which
      // can't be undone: it's sent after the toast, unless «Desfer» stops it.
      setFinishing((current) => new Set(current).add(ticket.key));
      const release = (): void => {
        setFinishing((current) => {
          const next = new Set(current);
          next.delete(ticket.key);
          return next;
        });
      };
      const timer = setTimeout(() => {
        ready.mutate(input);
        release();
      }, HANDOVER_UNDO_MS);
      toast.show({
        message: tb.ticket.readyToast(undefined, waitingFor),
        duration: HANDOVER_UNDO_MS,
        action: {
          label: t.common.undo,
          onPress: () => {
            haptics.selection();
            clearTimeout(timer);
            release();
          },
        },
      });
      return;
    }
    ready.mutate(input);
    toast.show({
      message: part ? tb.ticket.readyPartToast(ticket.number) : tb.ticket.readyToast(ticket.number, waitingFor),
      duration: READY_UNDO_MS,
      action: {
        label: t.common.undo,
        onPress: () => {
          haptics.selection();
          unready.mutate({ eventId, orderId: ticket.orderId, stationId: ticket.stationId, ...actor });
        },
      },
    });
  };

  // An order's detail over the bar view: charging, removing a line, cancelling or rejecting, from any device.
  const openOrder = (ticket: { readonly orderId: OrderId }): void => {
    router.push({ pathname: '/[eventId]/order/[orderId]', params: { eventId, orderId: ticket.orderId } });
  };

  // «Cobrar abans» and «Preparar igualment» (ADR 0018): each undoes the other. Not in the demo, whose orders aren't the
  // API's.
  const payFirst = (ticket: { readonly orderId: OrderId; readonly number: number | undefined }): void => {
    act(({ actor }) => {
      const input = { eventId, orderId: ticket.orderId, memberId: actor.actingMember ?? device.member?.id, ...actor };
      hold.mutate(input);
      haptics.warning();
      toast.show({
        message: tb.ticket.payFirstToast(ticket.number),
        duration: READY_UNDO_MS,
        action: {
          label: t.common.undo,
          onPress: () => {
            haptics.selection();
            release.mutate(input);
          },
        },
      });
    });
  };
  const prepareAnyway = (item: HeldItem): void => {
    act(({ actor }) => {
      const input = { eventId, orderId: item.orderId, memberId: actor.actingMember ?? device.member?.id, ...actor };
      haptics.success();
      release.mutate(input);
      toast.show({
        message: tb.held.preparedToast(item.number),
        duration: READY_UNDO_MS,
        action: {
          label: t.common.undo,
          onPress: () => {
            haptics.selection();
            hold.mutate(input);
          },
        },
      });
    });
  };
  const chargeHeld = (item: HeldItem): void => {
    act(({ actor }) => {
      const order = effective.find((candidate) => candidate.id === item.orderId);
      if (order !== undefined) setHeldCharging({ order, actor });
    });
  };

  // «Recollida» or «Lliurar» on an order that still owes charges it first: the charge sheet opens, and the order is
  // handed over once nothing is left to pay. Handing it over unpaid would lose that money.
  const onCollect = (item: ShelfItem): void => {
    act(({ actor }) => {
      const order = effective.find((candidate) => candidate.id === item.orderId);
      if (item.owedCents > 0 && order !== undefined) {
        haptics.selection();
        setCharging({ order, item, actor });
        return;
      }
      collect(item, actor);
    });
  };

  const handedOverToast = (item: ShelfItem): string =>
    item.handover.kind === 'delivery' ? tb.sidebar.deliveredToast(item.number) : tb.sidebar.collectedToast(item.number);

  // Charged from the shelf: the order goes with its customer. The payment that settles a delivery members carry whole
  // hands it over by itself (domain › handsOverOnPayment), so it's only said, never sent a second time.
  const onShelfCharged = (item: ShelfItem, order: Order, actor: Actor, result: ChargeResult): void => {
    if (!result.settled) return;
    const live = effective.find((candidate) => candidate.id === order.id) ?? order;
    if (
      result.method !== 'giveAway' &&
      handsOverOnPayment(live, { paymentState: order.paymentState }, { paymentState: 'paid' })
    ) {
      haptics.success();
      toast.show({ message: handedOverToast(item) });
      return;
    }
    collect(item, actor);
  };

  const collect = (item: ShelfItem, actor: Actor): void => {
    haptics.success();
    // Handed over after a moment, so «Desfer» can still stop it: the API has no way back from a handover.
    setCollecting((current) => new Set(current).add(item.orderId));
    const release = (): void => {
      setCollecting((current) => {
        const next = new Set(current);
        next.delete(item.orderId);
        return next;
      });
    };
    const timer = setTimeout(() => {
      // The part that's ready (ADR 0010), less what got handed over meanwhile (by its payment, or another device).
      const open = queryClient.getQueryData(openOrdersQuery(eventId).queryKey) ?? [];
      const lineIds = stillToHandOver(open, item.orderId, item.lineIds);
      if (lineIds.length > 0) handOver.mutate({ eventId, orderId: item.orderId, ...actor, lineIds });
      release();
    }, HANDOVER_UNDO_MS);
    toast.show({
      message: handedOverToast(item),
      duration: HANDOVER_UNDO_MS,
      action: {
        label: t.common.undo,
        onPress: () => {
          clearTimeout(timer);
          release();
        },
      },
    });
  };

  // «Portar-la» on a pickup nobody came for (ADR 0014): the member using the bar brings it, and takes what's ready.
  // Not in the demo, whose orders aren't the API's.
  const { bring, picker: bringPicker } = useBring(eventId, shared ? acting?.memberId : device.member?.id);
  const onBring =
    device.demo === undefined
      ? (item: ShelfItem): void => {
          act(({ actor }) => {
            const order = effective.find((candidate) => candidate.id === item.orderId);
            if (order !== undefined) bring(order, actor);
          });
        }
      : undefined;

  // «De camí» on a delivery nobody carries (screens.md › Sidebar): marked as taken by the member who carries it. On a
  // shared tablet that's a runner picked in «Qui se l'emporta?» (sent as them: the take marks its caller), and who
  // uses the tablet doesn't change; on someone's own device, themselves («M'ho emporto», as on their phone). Held back
  // for «Desfer» as «Recollida» is: the API has no way back from a take, only another take, which moves it.
  const sendTake = (item: ShelfItem, runner: { readonly id: MemberId; readonly name: string }, actor: Actor): void => {
    haptics.success();
    setTaking((current) => new Map(current).set(item.orderId, runner.id));
    const release = (): void => {
      setTaking((current) => {
        const next = new Map(current);
        next.delete(item.orderId);
        return next;
      });
    };
    const timer = setTimeout(() => {
      take.mutate(
        { eventId, orderIds: [item.orderId], memberId: runner.id, ...actor },
        // Until the cache has it, the row keeps reading «De camí · Marta».
        { onSettled: release },
      );
    }, HANDOVER_UNDO_MS);
    toast.show({
      message: tb.sidebar.takenToast(item.number, runner.name),
      duration: HANDOVER_UNDO_MS,
      action: {
        label: t.common.undo,
        onPress: () => {
          haptics.selection();
          clearTimeout(timer);
          release();
        },
      },
    });
  };
  const takeOnShelf =
    device.demo === undefined
      ? {
          as: shared ? ('runner' as const) : ('mine' as const),
          onTake: (item: ShelfItem): void => {
            if (shared) {
              setRunnerFor(item);
              return;
            }
            const me = device.member;
            if (me !== undefined) sendTake(item, { id: me.id, name: me.shortName }, {});
          },
        }
      : undefined;
  const onChangeRunner =
    shared && device.demo === undefined
      ? (item: ShelfItem): void => {
          setRunnerFor(item);
        }
      : undefined;

  const paused = event.data?.customerOrdering.paused ?? false;
  const toggleOrdering = (): void => {
    act((turn) => {
      void switchOrdering(turn);
    });
  };
  const switchOrdering = async ({ acting: asker, actor }: ActorTurn<ActingMember>): Promise<void> => {
    const next = !paused;
    const title = next ? tb.ordering.pauseTitle : tb.ordering.resumeTitle;
    const detail = next ? tb.ordering.pauseDetail : tb.ordering.resumeDetail;
    if (shared || !device.manager) {
      const outcome = await requestApproval({
        action: 'customerOrdering.pause',
        eventId,
        title,
        detail,
        ...(asker === undefined ? {} : { askedBy: { memberId: asker.memberId, shortName: asker.shortName } }),
      });
      if (outcome === undefined) return;
      ordering.mutate(
        { eventId, paused: next, approval: outcome.approval, ...actor },
        {
          onSuccess: () => {
            toast.show({ message: next ? tb.ordering.pausedToast : tb.ordering.resumedToast });
          },
        },
      );
      return;
    }
    if (!(await confirm({ title, message: detail, confirmLabel: t.common.confirm }))) return;
    haptics.success();
    ordering.mutate(
      { eventId, paused: next, ...actor },
      {
        onSuccess: () => {
          toast.show({ message: next ? tb.ordering.pausedToast : tb.ordering.resumedToast });
        },
      },
    );
  };

  const eyebrow =
    event.data === undefined ? undefined : t.events.eyebrow(event.data.name, t.events.status[event.data.status]);
  // A shared tablet's or a manager's header also holds «Estoc» and «Menú» (and the acting member): below 1440 its
  // full row would squeeze the station's name to «B…», as on an iPad in landscape.
  const compact = windowWidth < (shared || device.manager ? 1440 : 1100);
  // As wide as the shelf needs without costing the queue a column (three on an 11" tablet, two on a small one).
  const sidebarWidth = windowWidth >= 1100 ? 340 : 316;
  const showSidebar = windowWidth >= SIDEBAR_MIN_WIDTH;
  // A phone (or a narrow window): one column, the header in two rows, the sidebar's sections as tabs.
  const narrow = !showSidebar;
  const columns = columnsFor(queueWidth, 250, GAP, 4);
  const sidePadding = narrow ? 14 : 22;

  let body: ReactNode;
  if (stationId === undefined) {
    body = (
      <StationPicker
        stations={preparing}
        onPick={(picked) => {
          chooseStation(eventId, picked.id);
        }}
      />
    );
  } else if (narrow && phoneTab !== 'queue') {
    body = (
      <View style={{ flex: 1 }}>
        <PhoneTabs value={phoneTab} onChange={setPhoneTab} queued={queue.length} ready={shelf.length} />
        <Sidebar
          counts={counts}
          shelf={shelf}
          stickerFor={stickerFor}
          stationName={stationName}
          memberName={memberName}
          onCollect={onCollect}
          {...(onBring === undefined ? {} : { onBring })}
          {...(takeOnShelf === undefined ? {} : { take: takeOnShelf })}
          {...(onChangeRunner === undefined ? {} : { onChangeRunner })}
          onOpen={openOrder}
          width="fill"
          sections={phoneTab}
        />
      </View>
    );
  } else {
    body = (
      <View style={{ flex: 1, flexDirection: 'row' }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          {narrow ? (
            <PhoneTabs value={phoneTab} onChange={setPhoneTab} queued={queue.length} ready={shelf.length} />
          ) : null}
          <QueueHead
            inset={sidePadding}
            count={queue.length}
            connection={connection.state}
            pending={connection.pending}
            onReconnect={() => {
              reconnectLive(eventId);
            }}
            demo={device.demo}
          />
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{
              paddingTop: 4,
              paddingLeft: sidePadding,
              paddingRight: narrow ? sidePadding : 18,
              paddingBottom: 110,
            }}
          >
            <View
              onLayout={(layoutEvent) => {
                setQueueWidth(layoutEvent.nativeEvent.layout.width);
              }}
            >
              {unreadable.length === 0 ? null : (
                <Banner
                  tone="bad"
                  glyph="warning"
                  title={tb.queue.unreadable(
                    unreadable.flatMap((order) => (order.number === undefined ? [] : [order.number])),
                    unreadable.length,
                  )}
                  detail={tb.queue.unreadableDetail}
                  style={{ marginBottom: GAP }}
                />
              )}
              <HeldStrip
                items={held}
                memberName={memberName}
                onCharge={chargeHeld}
                onPrepare={prepareAnyway}
                onOpen={openOrder}
              />
              {loaded && queue.length === 0 ? (
                <View
                  style={{
                    borderRadius: theme.radii.card,
                    backgroundColor: theme.colors.surface,
                    marginBottom: GAP,
                  }}
                >
                  <EmptyState title={tb.queue.emptyTitle} detail={tb.queue.emptyDetail} />
                </View>
              ) : null}
              <TicketMasonry
                items={queue}
                keyOf={(ticket) => ticket.key}
                estimate={estimateTicket}
                columns={columns}
                gap={GAP}
                width={queueWidth}
                renderItem={(ticket) => (
                  <TicketCard
                    ticket={ticket}
                    struck={strikes.struck}
                    stationName={stationName}
                    memberName={memberName}
                    onToggleLine={strikes.toggle}
                    onReady={onReady}
                    onOpen={openOrder}
                    {...(device.demo === undefined ? { onPayFirst: payFirst } : {})}
                  />
                )}
              />
            </View>
          </ScrollView>
        </View>
        {showSidebar ? (
          <Sidebar
            counts={counts}
            shelf={shelf}
            stickerFor={stickerFor}
            stationName={stationName}
            memberName={memberName}
            onCollect={onCollect}
            {...(onBring === undefined ? {} : { onBring })}
            {...(takeOnShelf === undefined ? {} : { take: takeOnShelf })}
            {...(onChangeRunner === undefined ? {} : { onChangeRunner })}
            onOpen={openOrder}
            width={sidebarWidth}
          />
        ) : null}
      </View>
    );
  }

  const working = stationId !== undefined;
  return (
    <View
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      onTouchStart={() => {
        sounds.unlock();
      }}
    >
      <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1 }}>
        <Bubbles />
        <BarHeader
          eyebrow={device.demo === undefined ? eyebrow : `${tb.demo.eyebrow} · ${eyebrow ?? ''}`}
          station={station?.name ?? tb.title}
          compact={compact}
          narrow={narrow}
          connection={connection.state}
          // On someone's own phone or tablet, the way out comes first, before the station's name, at every width.
          leading={
            shared || device.demo !== undefined ? undefined : (
              <BackChip
                label={tb.header.leave}
                onPress={() => {
                  if (router.canGoBack()) router.back();
                  else router.replace({ pathname: '/[eventId]/nova', params: { eventId } });
                }}
              />
            )
          }
          left={
            shared ? (
              <ActingChip
                acting={acting}
                onPress={() => {
                  setPickerOpen(true);
                }}
              />
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {/* Someone's own phone or tablet can move to another station; a shared one belongs to its own. */}
                {device.stationId !== undefined && (preparing?.length ?? 0) > 1 && station !== undefined ? (
                  <Chip
                    label={tb.header.changeStation}
                    glyph="station"
                    accessibilityLabel={tb.header.changeStationAria(station.name)}
                    onPress={() => {
                      chooseStation(eventId, undefined);
                    }}
                  />
                ) : null}
                {device.manager && !narrow && stationId !== undefined && device.demo === undefined ? (
                  <Button
                    label={tb.header.setUp}
                    variant="soft"
                    size="sm"
                    icon="settings"
                    onPress={() => {
                      router.push({ pathname: '/[eventId]/bar/enrol', params: { eventId } });
                    }}
                  />
                ) : null}
              </View>
            )
          }
          // Anyone at the bar can reach the switch: a member who isn't a manager is asked for a manager's PIN.
          ordering={
            working
              ? {
                  paused,
                  onPress: toggleOrdering,
                }
              : undefined
          }
          // «Venda» asks who sells as it opens: the sale, its cash and its give-aways go in their name.
          onSale={
            working
              ? () => {
                  act(() => {
                    setSaleOpen(true);
                  });
                }
              : undefined
          }
          // Any order of the event, and where it is now: looking needs nobody picked (plan-order-finder.md).
          onFind={
            working && device.demo === undefined
              ? () => {
                  router.push({ pathname: '/[eventId]/cercar', params: { eventId } });
                }
              : undefined
          }
          onPaid={
            working
              ? () => {
                  setPaidOpen(true);
                }
              : undefined
          }
          onStock={
            working && (shared || device.manager) && device.demo === undefined
              ? () => {
                  act(() => {
                    router.push({ pathname: '/[eventId]/manage/stock', params: { eventId } });
                  });
                }
              : undefined
          }
          onMenu={
            working && (shared || device.manager) && device.demo === undefined
              ? () => {
                  act(() => {
                    router.push({ pathname: '/[eventId]/manage/menu', params: { eventId } });
                  });
                }
              : undefined
          }
        />
        {body}
      </SafeAreaView>
      {shared ? (
        <NamePickerDialog
          eventId={eventId}
          open={pickerOpen}
          acting={acting}
          purpose="switch"
          onClose={() => {
            setPickerOpen(false);
          }}
          onPicked={(picked) => {
            setPickerOpen(false);
            announcePick(picked);
          }}
          onNobody={() => {
            setPickerOpen(false);
            announceNobody();
          }}
          // The way out of tablet mode, on the tablet itself (not in the demo, whose session is the dev's own).
          onLeave={
            device.demo === undefined
              ? () => {
                  setPickerOpen(false);
                  void leaveTabletMode(eventId);
                }
              : undefined
          }
        />
      ) : null}
      {stationId === undefined ? null : (
        <SalePanel
          open={saleOpen}
          onClose={() => {
            setSaleOpen(false);
          }}
          eventId={eventId}
          stationId={stationId}
          station={station?.name ?? tb.title}
          shared={shared}
          actingMember={acting}
        />
      )}
      {stationId === undefined ? null : (
        <PaidOrders
          open={paidOpen}
          onClose={() => {
            setPaidOpen(false);
          }}
          eventId={eventId}
          stationId={stationId}
          // Looking through «Cobrades» needs nobody; giving money back is done in someone's name.
          onRefund={(order) => {
            setPaidOpen(false);
            act(({ actor }) => {
              setRefunding({ order, actor });
            });
          }}
        />
      )}
      {refunding === undefined ? null : (
        <RefundFromBar
          order={refunding.order}
          actor={refunding.actor}
          onClose={() => {
            setRefunding(undefined);
          }}
        />
      )}
      {bringPicker}
      {runnerFor === undefined ? null : (
        <RunnerPickerDialog
          eventId={eventId}
          open
          first={runnersFor(
            runnerFor.handover.kind === 'delivery' ? runnerFor.handover.destination : { kind: 'place' },
            assignments,
          )}
          carrier={runnerFor.takenBy}
          onClose={() => {
            setRunnerFor(undefined);
          }}
          onPick={(runner) => {
            const item = runnerFor;
            setRunnerFor(undefined);
            // Taking it again as its carrier changes nothing.
            if (runner.id === item.takenBy) return;
            sendTake(item, { id: runner.id, name: runner.shortName }, { actingMember: runner.id });
          }}
        />
      )}
      {heldCharging === undefined ? null : (
        <ChargeSheet
          open
          order={heldCharging.order}
          {...(heldCharging.actor.actingMember === undefined ? {} : { actingMember: heldCharging.actor.actingMember })}
          onClose={() => {
            setHeldCharging(undefined);
          }}
        />
      )}
      {charging === undefined ? null : (
        <ChargeSheet
          open
          order={charging.order}
          {...(charging.actor.actingMember === undefined ? {} : { actingMember: charging.actor.actingMember })}
          onClose={() => {
            setCharging(undefined);
          }}
          onCharged={(result) => {
            onShelfCharged(charging.item, charging.order, charging.actor, result);
          }}
        />
      )}
    </View>
  );
}
