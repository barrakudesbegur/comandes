import type {
  ApiClientId,
  ApiClientScope,
  CustomerId,
  DeviceId,
  DeviceKind,
  EventLogEntryType,
  Identification,
  MemberAccess,
  MemberId,
  OrderId,
  RequestId,
  WebhookEventType,
} from '@comandes/domain';

import type { WireProblem } from '../http/problem.ts';

/**
 * What crosses the Worker → EventRoom RPC boundary. Everything here is structured-cloneable plain data: the Worker
 * has already authenticated the caller (sessions and keys live in D1), and the room authorizes the action against
 * its own, authoritative event status.
 */

/** A verified, unused approval from `Comandes-Approval`, with what its approver may do at this event. */
export interface ApprovalGrant {
  readonly approverId: MemberId;
  readonly approverIsManager: boolean;
  readonly approverIsAdmin: boolean;
  readonly action: string;
  readonly targetId?: string;
  /** Its hash in D1, so the Worker can mark it used once the room says it was. */
  readonly hash: string;
}

export type RoomCaller =
  /** A member: the session's member on a personal device, the acting member on a shared one. */
  | {
      readonly kind: 'member';
      readonly member: MemberAccess;
      readonly isManager: boolean;
      readonly device: { readonly id: DeviceId; readonly kind: DeviceKind; readonly stationId?: string };
      readonly sessionId: string;
      readonly approval?: ApprovalGrant;
    }
  /** A customer's phone: the token's hash (the room keeps the customers), and the app it came through. */
  | { readonly kind: 'customer'; readonly tokenHash: string; readonly apiClientId?: ApiClientId; readonly ip: string }
  /** A customer-facing app with no customer token yet (creating a customer, or a first order). */
  | { readonly kind: 'client'; readonly apiClientId: ApiClientId; readonly ip: string }
  /** A pay token from a member's pay QR; the IP is for PAYCOMET's fraud checks. */
  | { readonly kind: 'pay'; readonly tokenHash: string; readonly apiClientId?: ApiClientId; readonly ip?: string }
  /** A server's secret key, limited by its scopes. */
  | { readonly kind: 'secret'; readonly apiClientId: ApiClientId; readonly scopes: readonly ApiClientScope[] }
  /** The Worker itself: the seed, event creation, copying, alarms. */
  | { readonly kind: 'system' };

export type RoomCallerKind = RoomCaller['kind'];

/** Who did it, as the event log (the event's audit trail) records it. */
export type LogActor =
  | {
      readonly kind: 'member';
      readonly memberId: MemberId;
      readonly identification: Identification;
      readonly approverId?: MemberId;
      readonly deviceId?: DeviceId;
    }
  | { readonly kind: 'customer'; readonly customerId: CustomerId }
  | { readonly kind: 'apiClient'; readonly apiClientId: ApiClientId }
  | { readonly kind: 'system' };

/**
 * One event log entry. Each audience's payload is rendered when the entry is made and kept with it, so a stream
 * that catches up from the log sends exactly what it would have sent live.
 * - `members`: the member WebSocket message, without `seq`, `prevSeq` and `at` (`MemberSocketMessage`).
 * - `public`: the public SSE stream's event, without `seq` and `at` (`PublicStreamEvent`). Only for what customers
 *   may see.
 * - `customer`: the order's customer-facing stream event (`CustomerStreamEvent`): for its customer's stream, when it
 *   has one, and for the stream a pay token opens on that one order.
 * - `webhook`: the webhook it becomes (`WebhookPayload`'s `type` and `data`), for endpoints that asked for it.
 * - `audit`: what the audit log shows for it.
 */
export interface LogEntry {
  readonly seq: number;
  readonly at: string;
  readonly type: EventLogEntryType;
  readonly actor: LogActor;
  readonly requestId?: RequestId;
  readonly members?: { readonly type: string } & Record<string, unknown>;
  readonly public?: { readonly type: string } & Record<string, unknown>;
  readonly customer?: {
    readonly customerId?: CustomerId;
    /** Left out only on entries logged before pay-token streams. */
    readonly orderId?: OrderId;
    readonly message: { readonly type: string } & Record<string, unknown>;
  };
  readonly webhook?: { readonly type: WebhookEventType; readonly data: Record<string, unknown> };
  readonly audit?: {
    readonly action: string;
    readonly target?: { readonly kind: string; readonly id: string };
    readonly before?: unknown;
    readonly after?: unknown;
    readonly reason?: string;
  };
}

export type NewLogEntry = Omit<LogEntry, 'seq' | 'at' | 'actor' | 'requestId'>;

export interface CommandEnvelope {
  readonly command: string;
  readonly input: unknown;
  readonly caller: RoomCaller;
  readonly requestId?: RequestId;
  /** The `Idempotency-Key`, unquoted. Required by commands marked `idempotent`. */
  readonly idempotencyKey?: string;
  /** The event id, so a room that was never set up refuses instead of making a stray one. */
  readonly eventId: string;
}

export interface QueryEnvelope {
  readonly query: string;
  readonly input: unknown;
  readonly caller: RoomCaller;
  readonly eventId: string;
}

/**
 * A room's answer. The value travels as JSON text: every command's output is plain JSON anyway (it's what the API
 * sends and what idempotency stores), and RPC can't type an `unknown` value.
 */
export type RoomReply =
  | {
      readonly ok: true;
      readonly valueJson: string;
      /** The room's last seq after it. */
      readonly seq: number;
      /** SQLite rows written by this command, counted for the Workers Free budget (tests check it). */
      readonly rowsWritten: number;
      /** Whether the approval the caller sent was used (the Worker then marks it used). */
      readonly approvalUsed: boolean;
      /** A replay of an earlier request with the same `Idempotency-Key`. */
      readonly replayed: boolean;
    }
  | { readonly ok: false; readonly problem: WireProblem; readonly rowsWritten: number };
