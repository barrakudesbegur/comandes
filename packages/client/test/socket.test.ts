import { http, HttpResponse, ws } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import { exampleId, LIVE_SOCKET_PATH } from '@comandes/contract';

import {
  connectMemberSocket,
  createComandesClient,
  type MemberSocketMessage,
  type MemberSocketStatus,
  SocketRefusedError,
} from '../src/index.ts';
import { LIVE_PATH } from '../src/socket.ts';
import { AT, BASE, EVENT_ID, FAST_RECONNECT, STREAM_TICKET, useServer } from './fixtures.ts';

const server = useServer();
const live = ws.link('wss://api.test/v1/events/:eventId/live');

type Connection = Parameters<Parameters<typeof live.addEventListener<'connection'>>[1]>[0]['client'];

/** A fake member socket server: it hands out tickets and records each connection. */
function fakeLive(onConnection: (client: Connection, index: number) => void = () => undefined) {
  const connections: Connection[] = [];
  const pings: number[] = [];
  server.use(
    http.post(`${BASE}/stream-tickets`, () =>
      HttpResponse.json({ ticket: STREAM_TICKET, expiresAt: AT }, { status: 201 }),
    ),
    live.addEventListener('connection', ({ client }) => {
      connections.push(client);
      const index = connections.length - 1;
      client.addEventListener('message', (event) => {
        if (event.data === 'ping') pings.push(index);
      });
      onConnection(client, index);
    }),
  );
  return { connections, pings };
}

const resumed = (seq: number) => JSON.stringify({ type: 'resumed', seq, at: AT });
const removed = (seq: number, prevSeq: number) =>
  JSON.stringify({ type: 'menu.entry_removed', seq, prevSeq, at: AT, menuEntryId: exampleId('menuEntry') });

function memberClient() {
  return createComandesClient({
    baseUrl: BASE,
    auth: {
      kind: 'member',
      tokens: { get: () => ({ accessToken: 'mat_a', refreshToken: 'rtk_a' }), set: () => undefined },
    },
  });
}

describe('connectMemberSocket', () => {
  it('opens the contract’s path', () => {
    expect(LIVE_PATH).toBe(LIVE_SOCKET_PATH);
  });

  it('opens with a ticket, resumes from lastEventId, follows seq and drops duplicates', async () => {
    const { connections } = fakeLive((client) => {
      client.send(resumed(5));
      client.send(removed(7, 5));
      client.send(removed(7, 5));
      client.send(removed(8, 7));
    });
    const messages: MemberSocketMessage[] = [];
    const socket = connectMemberSocket(memberClient(), {
      eventId: EVENT_ID,
      lastEventId: 5,
      reconnect: FAST_RECONNECT,
      onMessage: (message) => messages.push(message),
    });
    await vi.waitFor(() => {
      expect(messages.map((message) => message.seq)).toEqual([5, 7, 8]);
    });
    const url = connections[0]?.url;
    expect(url?.searchParams.get('ticket')).toBe(STREAM_TICKET);
    expect(url?.searchParams.get('lastEventId')).toBe('5');
    expect(socket.online).toBe(true);
    expect(socket.lastSeq).toBe(8);

    // A dropped connection comes back from where it was.
    connections[0]?.close(1011, 'restarting');
    await vi.waitFor(() => {
      expect(connections).toHaveLength(2);
    });
    expect(connections[1]?.url.searchParams.get('lastEventId')).toBe('8');
    socket.close();
  });

  it('reconnects for a fresh snapshot when prevSeq shows a gap', async () => {
    const { connections } = fakeLive((client, index) => {
      if (index === 0) {
        client.send(resumed(5));
        client.send(removed(9, 8));
      } else {
        client.send(resumed(20));
      }
    });
    const seqs: number[] = [];
    const socket = connectMemberSocket(memberClient(), {
      eventId: EVENT_ID,
      lastEventId: 5,
      reconnect: FAST_RECONNECT,
      onMessage: (message) => seqs.push(message.seq),
    });
    await vi.waitFor(() => {
      expect(connections).toHaveLength(2);
    });
    expect(connections[1]?.url.searchParams.has('lastEventId')).toBe(false);
    await vi.waitFor(() => {
      expect(seqs).toEqual([5, 20]);
    });
    socket.close();
  });

  it('skips a message type it doesn’t know, but still follows its seq', async () => {
    fakeLive((client) => {
      client.send(resumed(5));
      client.send(JSON.stringify({ type: 'something.new', seq: 6, prevSeq: 5, at: AT }));
      client.send(removed(7, 6));
    });
    const seqs: number[] = [];
    const onError = vi.fn();
    const socket = connectMemberSocket(memberClient(), {
      eventId: EVENT_ID,
      lastEventId: 5,
      onError,
      onMessage: (message) => seqs.push(message.seq),
    });
    await vi.waitFor(() => {
      expect(seqs).toEqual([5, 7]);
    });
    expect(onError).toHaveBeenCalledTimes(1);
    socket.close();
  });

  it('pings, and treats a socket that stops answering as dead', async () => {
    let answering = true;
    const { connections, pings } = fakeLive((client) => {
      client.send(resumed(1));
      client.addEventListener('message', (event) => {
        if (event.data === 'ping' && answering) client.send('pong');
      });
    });
    const statuses: MemberSocketStatus[] = [];
    const socket = connectMemberSocket(memberClient(), {
      eventId: EVENT_ID,
      lastEventId: 1,
      pingIntervalMs: 20,
      pongTimeoutMs: 30,
      reconnect: FAST_RECONNECT,
      onStatus: (status) => statuses.push(status),
    });
    await vi.waitFor(() => {
      expect(pings.length).toBeGreaterThanOrEqual(3);
    });
    expect(connections).toHaveLength(1);
    expect(socket.online).toBe(true);

    answering = false;
    await vi.waitFor(() => {
      expect(connections).toHaveLength(2);
    });
    expect(statuses.some((status) => status.state === 'reconnecting' && !status.online)).toBe(true);
    socket.close();
    expect(socket.status).toMatchObject({ online: false });
  });

  it('stops for good when the server refuses the socket', async () => {
    fakeLive((client) => {
      client.close(4403, 'Device revoked');
    });
    const socket = connectMemberSocket(memberClient(), { eventId: EVENT_ID, reconnect: FAST_RECONNECT });
    const error: unknown = await socket[Symbol.asyncIterator]()
      .next()
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SocketRefusedError);
    expect(socket.status.state).toBe('closed');
  });
});
