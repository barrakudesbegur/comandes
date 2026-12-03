import { onlineManager, type QueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { connectMemberSocket, type MemberSocket, type MemberSocketStatus } from '@comandes/client';
import type { EventId } from '@comandes/domain';

import { lenientClient, noticeSessionError } from './client.ts';
import { ApiError } from './errors.ts';
import { applySocketMessage, readCursor } from './live-apply.ts';
import { queryClient } from './query-client.ts';
import { strictSocketMessage } from './strict.ts';
import type { MemberSocketMessage as Message } from './types.ts';

/**
 * The member WebSocket of one event (api.md › Live channel for members), through @comandes/client's
 * `connectMemberSocket`, which gets the stream ticket, resumes from `lastEventId`, checks the `seq` chain (a gap
 * reconnects for a fresh snapshot), pings, and reconnects with backoff.
 *
 * This wrapper adds what's the app's: every message lands in the query cache (live-apply.ts), the cursor it resumes
 * from is the one persisted with that cache, and it reconnects at once when the network or the app comes back.
 * Screens read its state with `useLiveStatus` and listen with `useLiveMessages`; the event's layout keeps it open.
 */
export type LiveStatus = 'connecting' | 'open' | 'offline' | 'closed';

export type LiveListener = (message: Message) => void;

function statusOf(status: MemberSocketStatus): LiveStatus {
  if (status.state === 'open') return 'open';
  if (status.state === 'closed') return 'closed';
  return onlineManager.isOnline() ? 'connecting' : 'offline';
}

class LiveConnection {
  readonly eventId: EventId;
  private readonly client: QueryClient;
  private socket: MemberSocket | undefined;
  private readonly cleanups: (() => void)[] = [];

  constructor(eventId: EventId, client: QueryClient) {
    this.eventId = eventId;
    this.client = client;
  }

  start(): void {
    const lastEventId = readCursor(this.client, this.eventId);
    this.socket = connectMemberSocket(lenientClient, {
      eventId: this.eventId,
      ...(lastEventId === undefined ? {} : { lastEventId }),
      onMessage: (lenient) => {
        // The client reads messages leniently; the app applies only what this version reads strictly (strict.ts).
        const message = applySocketMessage(this.client, this.eventId, strictSocketMessage(lenient));
        if (message !== undefined) publishMessage(this.eventId, message);
      },
      onStatus: (status) => {
        publishStatus(this.eventId, statusOf(status));
        // The API ended this session or device (close code 4001) and the client's refresh couldn't bring it back:
        // the same as a 401 that reached the app. On native the token store already heard it; on the web this signs
        // out.
        if (status.state === 'closed' && status.reason === 'sessionEnded') {
          noticeSessionError(new ApiError('problem', 'The session ended', { status: 401 }));
        }
      },
    });
    const unsubscribeOnline = onlineManager.subscribe((online) => {
      if (online) this.socket?.reconnect();
      else publishStatus(this.eventId, 'offline');
    });
    // Back in the foreground: a socket that slept "open" may be dead without a close event. `checkAlive` pings it
    // and reconnects within seconds if nothing answers; the fresh socket resumes from the cursor, so what changed
    // meanwhile shows at once. One that isn't open retries now.
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') this.socket?.checkAlive();
    });
    this.cleanups.push(unsubscribeOnline, () => {
      appState.remove();
    });
  }

  stop(): void {
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    this.socket?.close();
    this.socket = undefined;
    publishStatus(this.eventId, 'closed');
  }

  reconnect(): void {
    this.socket?.reconnect();
  }
}

// One connection per event, shared by every screen of it ---------------------------------------------------------

const connections = new Map<EventId, { readonly connection: LiveConnection; users: number }>();
const statuses = new Map<EventId, LiveStatus>();
const statusListeners = new Set<() => void>();
const messageListeners = new Map<EventId, Set<LiveListener>>();

function publishStatus(eventId: EventId, status: LiveStatus): void {
  if (statuses.get(eventId) === status) return;
  statuses.set(eventId, status);
  for (const listener of statusListeners) listener();
}

function publishMessage(eventId: EventId, message: Message): void {
  for (const listener of messageListeners.get(eventId) ?? []) listener(message);
}

function acquire(eventId: EventId): void {
  const existing = connections.get(eventId);
  if (existing !== undefined) {
    existing.users += 1;
    return;
  }
  const connection = new LiveConnection(eventId, queryClient);
  connections.set(eventId, { connection, users: 1 });
  connection.start();
}

function release(eventId: EventId): void {
  const entry = connections.get(eventId);
  if (entry === undefined) return;
  entry.users -= 1;
  if (entry.users > 0) return;
  connections.delete(eventId);
  entry.connection.stop();
}

/** Keeps the event's socket open while the calling component is mounted (the event's layout does it, once). */
export function useLiveConnection(eventId: EventId): void {
  useEffect(() => {
    acquire(eventId);
    return () => {
      release(eventId);
    };
  }, [eventId]);
}

/** Reconnects the event's socket now, e.g. from a «Tornar-ho a provar» button. */
export function reconnectLive(eventId: EventId): void {
  connections.get(eventId)?.connection.reconnect();
}

function subscribeStatuses(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

/** The connection state, for the header's «Connectat» pill and the offline banner. */
export function useLiveStatus(eventId: EventId | undefined): LiveStatus {
  const read = (): LiveStatus => (eventId === undefined ? 'closed' : (statuses.get(eventId) ?? 'connecting'));
  return useSyncExternalStore(subscribeStatuses, read, read);
}

/**
 * Listens to the event's live messages, after they're applied to the cache (sounds for new tickets, arrival
 * animations). Pass a stable listener (the React Compiler memoizes an inline one).
 */
export function useLiveMessages(eventId: EventId, listener: LiveListener): void {
  useEffect(() => {
    const listeners = messageListeners.get(eventId) ?? new Set<LiveListener>();
    messageListeners.set(eventId, listeners);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [eventId, listener]);
}
