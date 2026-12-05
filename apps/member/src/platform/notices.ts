import * as Notifications from 'expo-notifications';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

import { EventId as EventIdSchema, StationId } from '@comandes/contract';
import type { EventId, OrderId } from '@comandes/domain';

import { keys, queryClient, useLiveMessages, type MemberSocketMessage, type Order } from '@/api';

import { isStaleNotice, noticeTarget, orderKnowledge, type OrderKnowledge } from './notice-rules.ts';
import { readJson, storageKeys } from './storage.ts';

/**
 * Stale notices clear themselves (docs/plan-expo-cloud.md): while the app is open, a notice whose order needs nothing
 * more («La 12 és a punt», and someone took it) leaves the notification centre. The app looks a moment after the live
 * socket brings order changes, and when it comes back to the foreground (the socket catches up then). The rules are
 * in notice-rules.ts. The web has no member notices.
 */

/** Order changes come in bursts (a reconnect's catch-up): one look after the last of them. */
const SWEEP_DELAY_MS = 1500;
let timer: ReturnType<typeof setTimeout> | undefined;
let sweeping = false;

function knowledgeOf(eventId: EventId, orderId: OrderId): OrderKnowledge | undefined {
  const list = queryClient.getQueryState<Order[]>(keys.orders.open(eventId));
  const detail = queryClient.getQueryState<Order>(keys.orders.detail(eventId, orderId));
  return orderKnowledge({
    listed: list?.data?.find((order) => order.id === orderId),
    listUpdatedAt: list?.data === undefined ? undefined : list.dataUpdatedAt,
    detail: detail?.data === undefined ? undefined : { order: detail.data, updatedAt: detail.dataUpdatedAt },
  });
}

/** The event of an order the cache holds, for a notice known only by its tag. */
function eventOf(orderId: OrderId): EventId | undefined {
  for (const query of queryClient.getQueryCache().getAll()) {
    const eventId = EventIdSchema.safeParse(query.queryKey[1]);
    if (!eventId.success) continue;
    if (JSON.stringify(query.queryKey) === JSON.stringify(keys.orders.detail(eventId.data, orderId))) {
      return eventId.data;
    }
  }
  return undefined;
}

async function sweep(): Promise<void> {
  if (sweeping) return;
  sweeping = true;
  try {
    for (const presented of await Notifications.getPresentedNotificationsAsync()) {
      const notice = {
        identifier: presented.request.identifier,
        date: presented.date,
        data: presented.request.content.data,
      };
      const target = noticeTarget(notice);
      if (target === undefined) continue;
      const eventId = target.eventId ?? eventOf(target.orderId);
      if (eventId === undefined) continue;
      // A station's tablet: its own part being ready is enough.
      const stationId = readJson(storageKeys.barStation(eventId), StationId);
      if (isStaleNotice(notice, target, knowledgeOf(eventId, target.orderId), stationId)) {
        await Notifications.dismissNotificationAsync(notice.identifier);
      }
    }
  } catch {
    // Tidying only: a notice left behind is harmless, and the next change looks again.
  } finally {
    sweeping = false;
  }
}

function sweepSoon(): void {
  if (Platform.OS === 'web') return;
  if (timer !== undefined) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    void sweep();
  }, SWEEP_DELAY_MS);
}

function onLiveMessage(message: MemberSocketMessage): void {
  if (message.type === 'order.upserted' || message.type === 'snapshot') sweepSoon();
}

/** Mount once per open event (the event's layout does): clears its stale notices while the app is open. */
export function useStaleNotices(eventId: EventId): void {
  useLiveMessages(eventId, onLiveMessage);
  useEffect(() => {
    sweepSoon();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') sweepSoon();
    });
    return () => {
      subscription.remove();
    };
  }, []);
}
