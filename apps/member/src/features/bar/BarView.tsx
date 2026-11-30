import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { MemberId, OrderId, StationId } from '@comandes/domain';

import {
  eventQuery,
  menuQuery,
  openOrdersQuery,
  reconnectLive,
  useOptimisticMutation,
  useUnreadableOrders,
  type Order,
} from '@/api';
import { ChargeSheet } from '@/features/selling';
import { haptics } from '@/platform/haptics';
import { sounds } from '@/platform/sounds';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import { Banner, Bubbles, Button, confirm, EmptyState, entrySticker, toast } from '@/ui';

import { ActingChip, NamePickerDialog, WhoIsUsing } from './ActingMember.tsx';
import { requestApproval } from './Approval.tsx';
import { useScreenAwake } from './awake.ts';
import { BarHeader } from './BarHeader.tsx';
import { useClockOnForeground, useNow } from './clock.ts';
import { useBarConnection, useBarDevice } from './device.tsx';
import { usePendingIntents } from './intents.ts';
import { columnsFor } from './masonry.ts';
import {
  allDayCounts,
  applyIntents,
  arrivals,
  completesOrder,
  readyShelf,
  stationQueue,
  type CountRow,
  type ShelfItem,
  type StationTicket,
} from './model.ts';
import { handOverOrder, markTicketReady, setCustomerOrdering, undoTicketReady } from './mutations.ts';
import { PaidOrders, RefundFromBar } from './PaidOrders.tsx';
import { rosterQuery, stationsQuery } from './queries.ts';
import { QueueHead } from './QueueHead.tsx';
import { SalePanel } from './SalePanel.tsx';
import { Sidebar } from './Sidebar.tsx';
import { StationPicker } from './StationPicker.tsx';
import { chooseStation, clearActingMember, restoreActingMember, useActingMember, useStrikes } from './stores.ts';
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
    (sum, line) => sum + 54 + (line.options.length > 0 ? 20 : 0) + (line.note === undefined ? 0 : 32),
    0,
  );
  return 236 + lines;
}

export function BarView(): ReactNode {
  const device = useBarDevice();
  const { eventId, shared } = device;
  useScreenAwake();
  useClockOnForeground();
  const theme = useTheme();
  const router = useRouter();
  const { width: windowWidth } = useWindowDimensions();
  const now = useNow();

  useEffect(() => {
    restoreActingMember(eventId, shared);
  }, [eventId, shared]);
  const acting = useActingMember(eventId);
  const [confirming, setConfirming] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saleOpen, setSaleOpen] = useState(false);
  const [queueWidth, setQueueWidth] = useState(0);
  // Changes held back for a few seconds so «Desfer» can stop them: the API has no way back from a handover.
  const [collecting, setCollecting] = useState<ReadonlySet<OrderId>>(() => new Set());
  const [finishing, setFinishing] = useState<ReadonlySet<string>>(() => new Set());
  // A pickup the customer pays at the bar: charged first, then handed over.
  const [charging, setCharging] = useState<{ readonly order: Order; readonly item: ShelfItem } | undefined>();
  // «Cobrades», and the order being refunded from it.
  const [paidOpen, setPaidOpen] = useState(false);
  const [refunding, setRefunding] = useState<Order | undefined>();

  const event = useQuery(eventQuery(eventId));
  const orders = useQuery(openOrdersQuery(eventId));
  const stations = useQuery(stationsQuery(eventId));
  const roster = useQuery(rosterQuery(eventId));
  const menu = useQuery(menuQuery(eventId));
  const intents = usePendingIntents();
  // Orders a newer API sent that this version can't read: never acted on, but never silently missing either.
  const unreadable = useUnreadableOrders(eventId);
  const connection = useBarConnection();

  const onlyStation = stations.data?.length === 1 ? stations.data[0]?.id : undefined;
  const stationId: StationId | undefined = device.stationId ?? onlyStation;
  const station = stations.data?.find((candidate) => candidate.id === stationId);
  const strikes = useStrikes(eventId, stationId);

  const effective = applyIntents(orders.data ?? [], intents, new Date(now).toISOString());
  const queue =
    stationId === undefined ? [] : stationQueue(effective, stationId).filter((ticket) => !finishing.has(ticket.key));
  const shelf =
    stationId === undefined ? [] : readyShelf(effective, stationId).filter((item) => !collecting.has(item.orderId));
  const counts = allDayCounts(queue, strikes.struck);

  // New tickets: a sound and a tap of the haptics, once per batch (a reconnect can bring several at once).
  const seenRef = useRef<{ keys: ReadonlySet<string>; primed: boolean }>({ keys: new Set(), primed: false });
  const queueKeys = queue.map((ticket) => ticket.key).join(' ');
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

  const actor: { readonly actingMember?: MemberId } =
    shared && acting !== undefined ? { actingMember: acting.memberId } : {};

  const stationName = (id: StationId): string =>
    stations.data?.find((candidate) => candidate.id === id)?.name ?? tb.header.station;
  const memberName = (id: string): string | undefined => roster.data?.find((member) => member.id === id)?.shortName;
  const stickerFor = (row: CountRow) => {
    if (row.illustration !== undefined) return row.illustration;
    const entry = menu.data?.entries.find((candidate) => candidate.id === row.menuEntryId);
    return entry === undefined ? undefined : entrySticker(entry, { variantId: row.variantId, optionIds: [] });
  };

  const onReady = (ticket: StationTicket): void => {
    const input = { eventId, orderId: ticket.orderId, stationId: ticket.stationId, ...actor };
    const waitingFor = ticket.placedBy === undefined ? undefined : memberName(ticket.placedBy);
    const order = effective.find((candidate) => candidate.id === ticket.orderId);
    if (ticket.handover.kind === 'onTheSpot' && order !== undefined && completesOrder(order, ticket.stationId)) {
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
      message: tb.ticket.readyToast(ticket.number, waitingFor),
      duration: READY_UNDO_MS,
      action: {
        label: t.common.undo,
        onPress: () => {
          haptics.selection();
          unready.mutate(input);
        },
      },
    });
  };

  // «Recollida» on a pickup that still owes (the customer chose to pay at the bar) charges it first: the charge sheet
  // opens, and the order is handed over once nothing is left to pay. Handing it over unpaid would lose that money.
  const onCollect = (item: ShelfItem): void => {
    const order = effective.find((candidate) => candidate.id === item.orderId);
    if (item.handover.kind === 'pickup' && item.owedCents > 0 && order !== undefined) {
      haptics.selection();
      setCharging({ order, item });
      return;
    }
    collect(item);
  };

  const collect = (item: ShelfItem): void => {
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
      handOver.mutate({ eventId, orderId: item.orderId, ...actor });
      release();
    }, HANDOVER_UNDO_MS);
    toast.show({
      message: tb.sidebar.collectedToast(item.number),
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

  const paused = event.data?.customerOrdering.paused ?? false;
  const toggleOrdering = async (): Promise<void> => {
    const next = !paused;
    const title = next ? tb.ordering.pauseTitle : tb.ordering.resumeTitle;
    const detail = next ? tb.ordering.pauseDetail : tb.ordering.resumeDetail;
    if (shared || !device.manager) {
      const outcome = await requestApproval({
        action: 'customerOrdering.pause',
        eventId,
        title,
        detail,
        ...(acting === undefined ? {} : { askedBy: { memberId: acting.memberId, shortName: acting.shortName } }),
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
  const compact = windowWidth < 1100;
  const sidebarWidth = windowWidth >= 1100 ? 322 : 276;
  const showSidebar = windowWidth >= 760;
  const columns = columnsFor(queueWidth, 250, GAP, 4);

  let body: ReactNode;
  if (shared && (acting === undefined || confirming)) {
    body = (
      <WhoIsUsing
        eventId={eventId}
        acting={acting}
        confirming={confirming}
        onPicked={() => {
          haptics.success();
          setConfirming(true);
        }}
        onNotMe={() => {
          clearActingMember(eventId);
          setConfirming(false);
        }}
        onDone={() => {
          setConfirming(false);
        }}
      />
    );
  } else if (stationId === undefined) {
    body = (
      <StationPicker
        stations={stations.data}
        onPick={(picked) => {
          chooseStation(eventId, picked.id);
        }}
      />
    );
  } else {
    body = (
      <View style={{ flex: 1, flexDirection: 'row' }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <QueueHead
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
            contentContainerStyle={{ paddingTop: 4, paddingLeft: 22, paddingRight: 18, paddingBottom: 110 }}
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
            width={sidebarWidth}
          />
        ) : null}
      </View>
    );
  }

  const working = stationId !== undefined && !(shared && (acting === undefined || confirming));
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
          station={station?.name ?? (shared ? tb.title : tb.enrol.newTablet)}
          compact={compact}
          connection={connection.state}
          left={
            shared ? (
              working || acting !== undefined ? (
                <ActingChip
                  acting={acting}
                  onPress={() => {
                    setPickerOpen(true);
                  }}
                />
              ) : null
            ) : device.manager && stationId !== undefined && device.demo === undefined ? (
              <Button
                label={tb.header.setUp}
                variant="soft"
                size="sm"
                icon="settings"
                onPress={() => {
                  router.push({ pathname: '/[eventId]/bar/enrol', params: { eventId } });
                }}
              />
            ) : null
          }
          ordering={
            working && (shared || device.manager)
              ? {
                  paused,
                  onPress: () => {
                    void toggleOrdering();
                  },
                }
              : undefined
          }
          onSale={
            working
              ? () => {
                  setSaleOpen(true);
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
                  router.push({ pathname: '/[eventId]/manage/stock', params: { eventId } });
                }
              : undefined
          }
        />
        {body}
      </SafeAreaView>
      <NamePickerDialog
        eventId={eventId}
        open={pickerOpen}
        acting={acting}
        onClose={() => {
          setPickerOpen(false);
        }}
        onPicked={(picked) => {
          setPickerOpen(false);
          haptics.success();
          toast.info(tb.header.acting(picked.shortName));
        }}
      />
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
          onRefund={(order) => {
            setPaidOpen(false);
            setRefunding(order);
          }}
        />
      )}
      {refunding === undefined ? null : (
        <RefundFromBar
          order={refunding}
          onClose={() => {
            setRefunding(undefined);
          }}
        />
      )}
      {charging === undefined ? null : (
        <ChargeSheet
          open
          order={charging.order}
          {...(actor.actingMember === undefined ? {} : { actingMember: actor.actingMember })}
          onClose={() => {
            setCharging(undefined);
          }}
          onCharged={(result) => {
            if (result.settled) collect(charging.item);
          }}
        />
      )}
    </View>
  );
}
