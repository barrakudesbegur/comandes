import { DurableObject } from 'cloudflare:workers';
import { z } from 'zod';

import { parseId } from '@comandes/domain';

import { canonicalJson, sha256Hex } from '../auth/crypto.ts';
import { openForReplay } from '../auth/sealed.ts';
import { type Config, config } from '../env.ts';
import { warmRedsys } from '../features/payments/gateway.ts';
import { venueMapVersion } from '../features/venue/venue.ts';
import { ApiProblem, toApiProblem, validationProblem, zodIssues } from '../http/problem.ts';
import { type AlarmHost, nextAlarmAt, runDueTasks } from './alarms.ts';
import {
  attachmentOf,
  deviceTag,
  MAX_REPLAY,
  MEMBER_TAG,
  memberMessage,
  sendToMembers,
  sessionTag,
  SseHub,
} from './fanout.ts';
import { type AnyCommand, type AnyQuery, checkAccess, type CommandContext } from './framework.ts';
import { COMMANDS, QUERIES } from './handlers/index.ts';
import { idempotencyScope, RoomIdempotency } from './idempotency.ts';
import { EventLog } from './log.ts';
import { RoomSql } from './sql.ts';
import { RoomState } from './state.ts';
import type { CommandEnvelope, LogActor, LogEntry, QueryEnvelope, RoomCaller, RoomReply } from './types.ts';
import { eventStateView, eventView, memberViews, menuView, orderViews } from './views.ts';

const COMMAND_TABLE: Readonly<Record<string, AnyCommand>> = COMMANDS;
const QUERY_TABLE: Readonly<Record<string, AnyQuery>> = QUERIES;

/**
 * One per event (ADR 0003), named by the event id in the EU jurisdiction (src/room/stub.ts). It is the only writer
 * for the event's data: it handles one request at a time, so "check the stock, take the next order number, record
 * the order" is one step with no locks. It keeps the event log (`seq`) and fans it out to the member WebSockets
 * (hibernated), the SSE streams and, through its alarm, the webhook outbox.
 *
 * The Worker calls it over RPC (`execute`, `query`) with an already-authenticated caller, and forwards the live
 * WebSocket and the SSE streams to `fetch`.
 */

/** What the Worker sends with a forwarded stream request, in this header (the room is reachable only from the Worker). */
export const SUBJECT_HEADER = 'x-comandes-subject';

export const StreamSubject = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('member'), memberId: z.string(), sessionId: z.string(), deviceId: z.string() }),
  z.object({ kind: z.literal('customer'), tokenHash: z.string() }),
  z.object({ kind: z.literal('pay'), tokenHash: z.string() }),
  z.object({ kind: z.literal('public') }),
]);
export type StreamSubject = z.output<typeof StreamSubject>;

export class EventRoom extends DurableObject<Env> {
  readonly #sql: RoomSql;
  readonly #state: RoomState;
  readonly #log: EventLog;
  readonly #idempotency: RoomIdempotency;
  readonly #sse = new SseHub();
  #alarmAt: number | undefined | null = null;
  /** Local only (`stats()`): each command's calls and rows written since this object was created. */
  readonly #rowsByCommand = new Map<string, { calls: number; rowsWritten: number }>();
  readonly #createdAt = new Date().toISOString();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.#sql = new RoomSql(ctx.storage.sql);
    this.#state = new RoomState(this.#sql);
    this.#log = new EventLog(this.#sql, this.#state);
    this.#idempotency = new RoomIdempotency(this.#sql);
    // Keep-alive pings are answered by the runtime, without waking a hibernated room.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    void ctx.blockConcurrencyWhile(() => {
      this.#state.load();
      return Promise.resolve();
    });
  }

  get #config(): Config {
    return config(this.env);
  }

  // Commands and queries -------------------------------------------------------------------------------------------

  async execute(envelope: CommandEnvelope): Promise<RoomReply> {
    this.#sql.resetCounters();
    const spec = Object.hasOwn(COMMAND_TABLE, envelope.command) ? COMMAND_TABLE[envelope.command] : undefined;
    let claimed: string | undefined;
    try {
      if (spec === undefined) throw new ApiProblem('notFound', {}, `No room command ${envelope.command}`);
      this.#checkEvent(envelope.eventId, envelope.command === 'event.configure');
      const parsed = spec.input.safeParse(envelope.input);
      if (!parsed.success) throw validationProblem(zodIssues(parsed.error));
      const input: unknown = parsed.data;

      let idempotency: { readonly key: string; readonly hash: string } | undefined;
      if (envelope.idempotencyKey === undefined) {
        if (spec.idempotent === true) throw new ApiProblem('idempotencyKeyMissing');
      } else {
        const key = `${idempotencyScope(envelope.caller)}:${envelope.command}:${envelope.idempotencyKey}`;
        const hash = await sha256Hex(canonicalJson({ command: envelope.command, input }));
        const existing = this.#idempotency.find(key, Date.now());
        if (existing !== undefined) {
          if (existing.hash !== hash) throw new ApiProblem('idempotencyKeyReused');
          return this.#ok(await openForReplay(this.#config.sessionPepper, key, existing.response), false, true);
        }
        if (!this.#idempotency.claim(key)) throw new ApiProblem('idempotencyKeyInUse', { retryAfterSeconds: 1 });
        claimed = key;
        idempotency = { key, hash };
      }

      // A first access check before any network work, then again inside the transaction with the state as it is.
      checkAccess(spec.access, envelope.caller, input, this.#state);
      const nowIso = new Date().toISOString();
      const prepared: unknown =
        spec.prepare === undefined
          ? undefined
          : await spec.prepare(
              {
                room: this.#state,
                config: this.#config,
                env: this.env,
                caller: envelope.caller,
                now: nowIso,
                ...(idempotency === undefined ? {} : { idempotencyKey: idempotency.key }),
                ...(envelope.requestId === undefined ? {} : { requestId: envelope.requestId }),
              },
              input,
            );

      let output: unknown;
      let approvalUsed = false;
      let entries: readonly LogEntry[] = [];
      const writtenBefore = this.#sql.totals.rowsWritten;
      try {
        this.ctx.storage.transactionSync(() => {
          const access = checkAccess(spec.access, envelope.caller, input, this.#state);
          approvalUsed = access.approvalUsed;
          const context = this.#context(envelope, access.actor, prepared);
          output = spec.run(context, input);
          entries = this.#log.flush();
          if (idempotency !== undefined) {
            const recorded = spec.recordAs === undefined ? output : spec.recordAs(output, prepared);
            this.#idempotency.record(idempotency.key, envelope.command, idempotency.hash, recorded, context.nowMs);
          }
        });
      } catch (error) {
        this.#log.discard();
        this.#state.reload();
        throw error;
      }
      if (this.env.ENVIRONMENT === 'local') {
        const counted = this.#rowsByCommand.get(envelope.command) ?? { calls: 0, rowsWritten: 0 };
        counted.calls += 1;
        counted.rowsWritten += this.#sql.totals.rowsWritten - writtenBefore;
        this.#rowsByCommand.set(envelope.command, counted);
      }
      this.#fanOut(entries);
      await this.#scheduleAlarm();
      return this.#ok(output, approvalUsed, false);
    } catch (error) {
      return this.#failure(error);
    } finally {
      if (claimed !== undefined) this.#idempotency.release(claimed);
    }
  }

  async query(envelope: QueryEnvelope): Promise<RoomReply> {
    // The event's views list Redsys only while it takes our key: make sure this isolate has asked lately.
    await warmRedsys(this.env, this.#config).catch((error: unknown) => {
      console.warn('The Redsys probe failed', error);
    });
    this.#sql.resetCounters();
    try {
      const spec = Object.hasOwn(QUERY_TABLE, envelope.query) ? QUERY_TABLE[envelope.query] : undefined;
      if (spec === undefined) throw new ApiProblem('notFound', {}, `No room query ${envelope.query}`);
      this.#checkEvent(envelope.eventId, false);
      const parsed = spec.input.safeParse(envelope.input);
      if (!parsed.success) throw validationProblem(zodIssues(parsed.error));
      checkAccess(spec.access, envelope.caller, parsed.data, this.#state);
      const value: unknown = spec.run(
        {
          room: this.#state,
          sql: this.#sql,
          config: this.#config,
          caller: envelope.caller,
          now: new Date().toISOString(),
        },
        parsed.data,
      );
      return this.#ok(value, false, false);
    } catch (error) {
      return this.#failure(error);
    }
  }

  /**
   * Local only (`GET /v1/internal/rooms/{eventId}/stats`, for the load test in load/): the rows this object wrote and
   * read since it was created, in total and per command. The total also holds what no command wrote (alarms' own
   * rows, the schema on first load).
   */
  stats(): {
    readonly since: string;
    readonly rowsWritten: number;
    readonly rowsRead: number;
    readonly commands: Readonly<Record<string, { readonly calls: number; readonly rowsWritten: number }>>;
  } {
    if (this.env.ENVIRONMENT !== 'local') throw new Error('Room stats are local only');
    return { since: this.#createdAt, ...this.#sql.totals, commands: Object.fromEntries(this.#rowsByCommand) };
  }

  /** Closes the live sockets of a session or a device that just ended (instant revocation). */
  disconnect(target: { readonly sessionId?: string; readonly deviceId?: string }): number {
    const sockets = [
      ...(target.sessionId === undefined ? [] : this.ctx.getWebSockets(sessionTag(target.sessionId))),
      ...(target.deviceId === undefined ? [] : this.ctx.getWebSockets(deviceTag(target.deviceId))),
    ];
    for (const ws of sockets) {
      try {
        ws.close(4001, 'Session ended');
      } catch {
        // Already closing.
      }
    }
    return sockets.length;
  }

  #checkEvent(eventId: string, configuring: boolean): void {
    if (configuring) return;
    if (!this.#state.configured) throw new ApiProblem('notFound');
    if (this.#state.eventId !== eventId) throw new Error(`Room of ${this.#state.eventId} called for ${eventId}`);
  }

  #context(envelope: CommandEnvelope, initialActor: LogActor, prepared: unknown): CommandContext<unknown> {
    const now = new Date();
    let actor = initialActor;
    const log = this.#log;
    return {
      room: this.#state,
      sql: this.#sql,
      config: this.#config,
      now: now.toISOString(),
      nowMs: now.getTime(),
      caller: envelope.caller,
      get actor() {
        return actor;
      },
      ...(envelope.requestId === undefined ? {} : { requestId: envelope.requestId }),
      prepared,
      emit: (entry) =>
        log.append(entry, {
          actor,
          at: now.toISOString(),
          ...(envelope.requestId === undefined ? {} : { requestId: envelope.requestId }),
        }),
      nextSeq: () => this.#state.lastSeq + log.pendingCount + 1,
      change: (type) =>
        actor.kind === 'member' ? { type, memberId: actor.memberId, identification: actor.identification } : { type },
      setActor: (next) => {
        actor = next;
      },
    };
  }

  #ok(value: unknown, approvalUsed: boolean, replayed: boolean): RoomReply {
    return {
      ok: true,
      valueJson: JSON.stringify(value ?? null),
      seq: this.#state.lastSeq,
      rowsWritten: this.#sql.rowsWritten,
      approvalUsed,
      replayed,
    };
  }

  #failure(error: unknown): RoomReply {
    const problem = toApiProblem(error);
    if (problem === undefined) {
      console.error('EventRoom command failed', error);
      return { ok: false, problem: new ApiProblem('internal').toWire(), rowsWritten: this.#sql.rowsWritten };
    }
    return { ok: false, problem: problem.toWire(), rowsWritten: this.#sql.rowsWritten };
  }

  #fanOut(entries: readonly LogEntry[]): void {
    if (entries.length === 0) return;
    sendToMembers(this.ctx.getWebSockets(MEMBER_TAG), entries);
    this.#sse.send(entries);
  }

  // Alarms ---------------------------------------------------------------------------------------------------------

  get #alarmHost(): AlarmHost {
    return {
      room: this.#state,
      sql: this.#sql,
      log: this.#log,
      idempotency: this.#idempotency,
      config: this.#config,
      env: this.env,
      system: async (command, input) => {
        const reply = await this.execute({ command, input, caller: { kind: 'system' }, eventId: this.#state.eventId });
        if (!reply.ok) console.error(`Alarm command ${command} failed`, reply.problem);
      },
    };
  }

  async #scheduleAlarm(): Promise<void> {
    const next = nextAlarmAt(this.#alarmHost, Date.now());
    if (next === undefined) return;
    if (this.#alarmAt === null) this.#alarmAt = (await this.ctx.storage.getAlarm()) ?? undefined;
    if (this.#alarmAt !== undefined && this.#alarmAt <= next) return;
    await this.ctx.storage.setAlarm(next);
    this.#alarmAt = next;
  }

  override async alarm(): Promise<void> {
    this.#alarmAt = undefined;
    if (!this.#state.configured) return;
    await runDueTasks(this.#alarmHost, Date.now());
    await this.#scheduleAlarm();
  }

  // Streams ----------------------------------------------------------------------------------------------------------

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const subject = StreamSubject.safeParse(JSON.parse(request.headers.get(SUBJECT_HEADER) ?? 'null'));
    if (!subject.success || !this.#state.configured) return new Response(null, { status: 404 });
    const lastEventId = parseLastEventId(request, url);
    switch (url.pathname) {
      case '/live':
        return subject.data.kind === 'member'
          ? this.#acceptMember(subject.data, lastEventId)
          : new Response(null, { status: 403 });
      case '/stream/public':
        return this.#sse.open({
          audience: { kind: 'public' },
          lastEventId,
          log: this.#log,
          lastSeq: this.#state.lastSeq,
          signal: request.signal,
          snapshot: () => ({
            type: 'snapshot',
            seq: Math.max(this.#state.lastSeq, 1),
            at: new Date().toISOString(),
            event: eventStateView(this.#state),
            readyBoard: orderViews.readyBoard(this.#state),
            venueMapVersion: venueMapVersion(this.#sql),
          }),
        });
      case '/stream/customer': {
        if (subject.data.kind === 'pay') {
          // A pay token streams just its one order, while the token is valid (the pay page's «Pagat»).
          const order = orderViews.payLinkOrder(this.#state, subject.data.tokenHash, Date.now());
          if (order === undefined) return new Response(null, { status: 401 });
          return this.#sse.open({
            audience: { kind: 'order', orderId: order.id },
            lastEventId,
            log: this.#log,
            lastSeq: this.#state.lastSeq,
            signal: request.signal,
            snapshot: () => ({
              type: 'snapshot',
              seq: Math.max(this.#state.lastSeq, 1),
              at: new Date().toISOString(),
              orders: [order],
            }),
          });
        }
        if (subject.data.kind !== 'customer') return new Response(null, { status: 403 });
        const customerId = customerIdByTokenHash(this.#sql, subject.data.tokenHash);
        if (customerId === undefined) return new Response(null, { status: 401 });
        return this.#sse.open({
          audience: { kind: 'customer', customerId },
          lastEventId,
          log: this.#log,
          lastSeq: this.#state.lastSeq,
          signal: request.signal,
          snapshot: () => ({
            type: 'snapshot',
            seq: Math.max(this.#state.lastSeq, 1),
            at: new Date().toISOString(),
            orders: orderViews.customerOrders(this.#state, customerId),
          }),
        });
      }
      default:
        return Promise.resolve(new Response(null, { status: 404 }));
    }
  }

  #acceptMember(subject: Extract<StreamSubject, { kind: 'member' }>, lastEventId: number | undefined): Response {
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    const memberId = parseId('member', subject.memberId);
    const deviceId = parseId('device', subject.deviceId);
    if (memberId === undefined || deviceId === undefined) return new Response(null, { status: 400 });
    this.ctx.acceptWebSocket(server, [MEMBER_TAG, sessionTag(subject.sessionId), deviceTag(deviceId)]);
    const now = new Date().toISOString();
    const lastSeq = this.#state.lastSeq;
    let lastSent: number;
    const replay =
      lastEventId !== undefined && lastEventId >= 0 && lastEventId <= lastSeq
        ? this.#log.since(lastEventId, MAX_REPLAY)
        : undefined;
    if (replay !== undefined && !replay.more) {
      server.send(JSON.stringify({ type: 'resumed', seq: lastEventId ?? 0, at: now }));
      lastSent = lastEventId ?? 0;
      for (const entry of replay.entries) {
        const message = memberMessage(entry, lastSent);
        if (message === undefined) continue;
        server.send(message);
        lastSent = entry.seq;
      }
    } else {
      server.send(
        JSON.stringify({
          type: 'snapshot',
          seq: Math.max(lastSeq, 1),
          at: now,
          event: eventView(this.#state, this.#config),
          menu: menuView(this.#state, 'member'),
          orders: orderViews.openOrders(this.#state),
          stockItems: [...this.#state.stockItems().values()].sort((a, b) => a.name.localeCompare(b.name, 'ca')),
          collaborators: memberViews.collaborators(this.#state),
        }),
      );
      lastSent = Math.max(lastSeq, 1);
    }
    server.serializeAttachment({ memberId, sessionId: subject.sessionId, deviceId, lastSent });
    return new Response(null, { status: 101, webSocket: client });
  }

  override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    // Changes go through REST; the socket only carries them out. `ping` never gets here (auto-response).
    if (message === 'ping') ws.send('pong');
  }

  override webSocketClose(ws: WebSocket, code: number): void {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, 'Bye');
    } catch {
      // Already closed.
    }
  }

  override webSocketError(ws: WebSocket): void {
    if (attachmentOf(ws) === undefined) return;
    try {
      ws.close(1011, 'Error');
    } catch {
      // Already closed.
    }
  }
}

function parseLastEventId(request: Request, url: URL): number | undefined {
  const raw = request.headers.get('last-event-id') ?? url.searchParams.get('lastEventId');
  if (raw === null || !/^\d{1,12}$/u.test(raw)) return undefined;
  return Number(raw);
}

const CustomerIdRow = z.object({ id: z.string() });

/** The customer a token hash belongs to. */
export function customerIdByTokenHash(sql: RoomSql, tokenHash: string): ReturnType<typeof parseId<'customer'>> {
  const row = sql.one(CustomerIdRow, 'SELECT id FROM customers WHERE token_hash = ?', tokenHash);
  return parseId('customer', row?.id);
}

export type { RoomCaller };
