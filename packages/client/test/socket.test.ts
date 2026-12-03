import { http, HttpResponse, ws } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import { exampleId, LIVE_SOCKET_PATH } from '@comandes/contract';

import {
  type ComandesClientOptions,
  connectMemberSocket,
  createComandesClient,
  type MemberSocketMessage,
  type MemberSocketStatus,
  SOCKET_CLOSE_CODES,
  SocketRefusedError,
} from '../src/index.ts';
import { LIVE_PATH } from '../src/socket.ts';
import { AT, BASE, EVENT_ID, FAST_RECONNECT, problem, SESSION_TIMES, STREAM_TICKET, useServer } from './fixtures.ts';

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

function memberClient(options: Partial<ComandesClientOptions> = {}) {
  return createComandesClient({
    baseUrl: BASE,
    auth: {
      kind: 'member',
      tokens: { get: () => ({ accessToken: 'mat_a', refreshToken: 'rtk_a' }), set: () => undefined },
    },
    ...options,
  });
}

/** The seq of a message, or `undefined` for one this version doesn't know. */
const seqOf = (message: MemberSocketMessage): number | undefined =>
  message.type === 'unknown' ? undefined : message.seq;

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
      expect(messages.map(seqOf)).toEqual([5, 7, 8]);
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
    const seqs: (number | undefined)[] = [];
    const socket = connectMemberSocket(memberClient(), {
      eventId: EVENT_ID,
      lastEventId: 5,
      reconnect: FAST_RECONNECT,
      onMessage: (message) => seqs.push(seqOf(message)),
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

  it('delivers a message type it doesn’t know as unknown, and still follows its seq', async () => {
    const newer = { type: 'something.new', seq: 6, prevSeq: 5, at: AT };
    fakeLive((client) => {
      client.send(resumed(5));
      client.send(JSON.stringify(newer));
      client.send(removed(7, 6));
    });
    const messages: MemberSocketMessage[] = [];
    const onError = vi.fn();
    const onValidationIssue = vi.fn();
    const socket = connectMemberSocket(memberClient({ onValidationIssue }), {
      eventId: EVENT_ID,
      lastEventId: 5,
      onError,
      onMessage: (message) => messages.push(message),
    });
    await vi.waitFor(() => {
      expect(messages.map(seqOf)).toEqual([5, undefined, 7]);
    });
    expect(messages[1]).toEqual({ type: 'unknown', raw: newer });
    expect(socket.lastSeq).toBe(7);
    expect(onValidationIssue).toHaveBeenCalledWith(expect.objectContaining({ source: 'live', received: newer }));
    expect(onError).not.toHaveBeenCalled();
    socket.close();
  });

  it('delivers a known message with a newer enum value as it came, or as unknown in strict mode', async () => {
    const newer = {
      type: 'changed',
      seq: 6,
      prevSeq: 5,
      at: AT,
      resource: 'lockers',
      change: { type: 'order.ready' },
    };
    const run = async (validation: 'lenient' | 'strict') => {
      server.resetHandlers();
      fakeLive((client) => {
        client.send(resumed(5));
        client.send(JSON.stringify(newer));
      });
      const messages: MemberSocketMessage[] = [];
      const onError = vi.fn();
      const socket = connectMemberSocket(memberClient({ validation }), {
        eventId: EVENT_ID,
        lastEventId: 5,
        onError,
        onMessage: (message) => messages.push(message),
      });
      await vi.waitFor(() => {
        expect(messages).toHaveLength(2);
      });
      socket.close();
      return { message: messages[1], onError };
    };
    const lenient = await run('lenient');
    expect(lenient.message?.type === 'changed' ? lenient.message.resource : undefined).toBe('lockers');
    expect(lenient.onError).not.toHaveBeenCalled();
    const strict = await run('strict');
    expect(strict.message).toEqual({ type: 'unknown', raw: newer });
    expect(strict.onError).toHaveBeenCalledTimes(1);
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

  it('checkAlive pings at once, and reconnects within the probe timeout when nothing answers', async () => {
    let answering = true;
    const { connections, pings } = fakeLive((client) => {
      client.send(resumed(1));
      client.addEventListener('message', (event) => {
        if (event.data === 'ping' && answering) client.send('pong');
      });
    });
    const socket = connectMemberSocket(memberClient(), {
      eventId: EVENT_ID,
      lastEventId: 1,
      // The regular pings are far away: only checkAlive can find out.
      pingIntervalMs: 60_000,
      pongTimeoutMs: 60_000,
      probeTimeoutMs: 30,
      reconnect: FAST_RECONNECT,
    });
    await vi.waitFor(() => {
      expect(socket.online).toBe(true);
    });
    socket.checkAlive();
    await vi.waitFor(() => {
      expect(pings).toEqual([0]);
    });
    // It answered: still the same connection.
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(connections).toHaveLength(1);

    answering = false;
    socket.checkAlive();
    await vi.waitFor(() => {
      expect(connections).toHaveLength(2);
    });
    // The fresh connection resumes from where the dead one was.
    expect(new URL(connections[1]?.url ?? '').searchParams.get('lastEventId')).toBe('1');
    socket.close();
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
    expect(socket.status).toMatchObject({ state: 'closed', reason: 'refused' });
  });

  it('stops with sessionEnded when the API ends the session (4001) and a refresh can’t bring it back', async () => {
    const { connections } = fakeLive((client) => {
      client.send(resumed(1));
      client.close(SOCKET_CLOSE_CODES.sessionEnded, 'Session ended');
    });
    let refreshes = 0;
    server.use(
      http.post(`${BASE}/auth/refresh`, () => {
        refreshes += 1;
        return problem('unauthorized');
      }),
    );
    const set = vi.fn();
    const client = createComandesClient({
      baseUrl: BASE,
      auth: { kind: 'member', tokens: { get: () => ({ accessToken: 'mat_a', refreshToken: 'rtk_a' }), set } },
    });
    const socket = connectMemberSocket(client, { eventId: EVENT_ID, reconnect: FAST_RECONNECT });
    await vi.waitFor(() => {
      expect(socket.status.state).toBe('closed');
    });
    expect(socket.status).toMatchObject({ state: 'closed', reason: 'sessionEnded', online: false });
    expect(socket.status.error).toBeInstanceOf(SocketRefusedError);
    expect(socket.status.error).toMatchObject({ code: 4001, reason: 'sessionEnded' });
    expect(refreshes).toBe(1);
    expect(set).toHaveBeenCalledWith(undefined);
    expect(connections).toHaveLength(1);
  });

  it('reconnects after a 4001 when the session refresh works', async () => {
    const { connections } = fakeLive((client, index) => {
      client.send(resumed(1));
      if (index === 0) client.close(SOCKET_CLOSE_CODES.sessionEnded, 'Session ended');
    });
    server.use(
      http.post(`${BASE}/auth/refresh`, () =>
        HttpResponse.json({
          transport: 'bearer',
          accessToken: 'mat_0123456789abcdefghjkmnpqrstvwxyz',
          refreshToken: 'rtk_0123456789abcdefghjkmnpqrstvwxyz',
          ...SESSION_TIMES,
        }),
      ),
    );
    const socket = connectMemberSocket(memberClient(), { eventId: EVENT_ID, reconnect: FAST_RECONNECT });
    await vi.waitFor(() => {
      expect(connections).toHaveLength(2);
    });
    await vi.waitFor(() => {
      expect(socket.status.state).toBe('open');
    });
    socket.close();
  });

  it('keeps reconnecting after a drop or a server error', async () => {
    const { connections } = fakeLive((client, index) => {
      client.send(resumed(1));
      if (index === 0) client.close(1011, 'Error');
    });
    const socket = connectMemberSocket(memberClient(), { eventId: EVENT_ID, reconnect: FAST_RECONNECT });
    await vi.waitFor(() => {
      expect(connections).toHaveLength(2);
    });
    expect(socket.status.state).not.toBe('closed');
    socket.close();
  });
});
