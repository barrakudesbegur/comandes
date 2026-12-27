import type { ApprovalToken, LineId, MemberId } from '@comandes/domain';

import type { Event, Order } from '@/api';

import type {
  ApprovalIssued,
  ApprovalRequest,
  BarClient,
  CustomerOrderingInput,
  DispatchInput,
  EnrolInput,
  HandOverInput,
  LeaveInput,
  SharedDeviceEnrolled,
  TicketInput,
} from './types.ts';

/**
 * The bar view's API calls, given the client to send them with. Pure (no React Native), so their headers are unit
 * tested against the real `@comandes/client` (test/bar-commands.test.ts).
 *
 * The acting member travels in each change's input and goes out as `Comandes-Acting-Member` with it: a «Llest»
 * queued offline by Laia still says Laia when it's sent, even if Pau picked his name in between. Without one, the
 * client falls back to whoever is picked now (src/api/client.ts).
 */
export interface SendOptions {
  readonly idempotencyKey: string;
}

function headersFor(
  input: { readonly actingMember?: MemberId; readonly approval?: ApprovalToken },
  { idempotencyKey }: SendOptions,
) {
  return {
    idempotencyKey,
    ...(input.actingMember === undefined ? {} : { actingMember: input.actingMember }),
    ...(input.approval === undefined ? {} : { approval: input.approval }),
  };
}

/** Only some lines (ADR 0010), as the body the API takes; nothing for all of them. */
function linesBody(lineIds: readonly LineId[] | undefined) {
  return lineIds === undefined ? {} : { body: { lineIds: [...lineIds] } };
}

/**
 * «Lliurar» is one persisted mutation. The ready and dispatch writes each have a stable key, so retrying
 * after a lost response resumes the same operation. Only the exact revision made ready here may be sent.
 */
export async function markTicketReady(client: BarClient, input: TicketInput, options: SendOptions): Promise<Order> {
  const { eventId, orderId, stationId } = input;
  const ready = await client.orders.markTicketReady(
    { params: { eventId, orderId, stationId }, ...linesBody(input.lineIds) },
    { ...headersFor(input, options), ...(input.version === undefined ? {} : { ifMatch: input.version }) },
  );
  if (
    input.dispatch !== true ||
    input.version === undefined ||
    ready.version !== input.version + 1 ||
    ready.status !== 'ready' ||
    ready.handover.kind !== 'delivery' ||
    ready.taken !== undefined
  ) {
    return ready;
  }
  return dispatchOrder(
    client,
    { ...input, version: ready.version },
    { idempotencyKey: `${options.idempotencyKey}.dispatch` },
  );
}

/** Undo the trip first, which cancels the payment timer. Only undo readiness for the lines this tap prepared. */
export async function undoTicketReady(client: BarClient, input: TicketInput, options: SendOptions): Promise<Order> {
  const { eventId, orderId, stationId } = input;
  let version = input.version;
  if (input.dispatch === true && version !== undefined) {
    const returned = await dispatchOrder(
      client,
      { ...input, version, undo: true },
      { idempotencyKey: `${options.idempotencyKey}.recall` },
    );
    version = returned.version;
  }
  return client.orders.undoTicketReady(
    { params: { eventId, orderId, stationId }, ...linesBody(input.lineIds) },
    {
      ...headersFor(input, options),
      ...(version === undefined ? {} : { ifMatch: version }),
    },
  );
}

/** «Recollida»: a ready pickup (or the part that's ready here) is handed over at the station. */
export function handOverOrder(client: BarClient, input: HandOverInput, options: SendOptions): Promise<Order> {
  const { eventId, orderId } = input;
  return client.orders.handOver(
    { params: { eventId, orderId }, ...linesBody(input.lineIds) },
    headersFor(input, options),
  );
}

export function dispatchOrder(client: BarClient, input: DispatchInput, options: SendOptions): Promise<Order> {
  const { eventId, orderId, version } = input;
  return client.orders.dispatch(
    { params: { eventId, orderId }, ...(input.undo === true ? { body: { undo: true as const } } : {}) },
    { ...headersFor(input, options), ifMatch: version },
  );
}

/** The «Comandes de clients» switch: a manager action, so it carries a PIN's approval on a shared device. */
export function setCustomerOrdering(
  client: BarClient,
  input: CustomerOrderingInput,
  options: SendOptions,
): Promise<Event> {
  return client.events.setCustomerOrdering(
    { params: { eventId: input.eventId }, body: { paused: input.paused } },
    headersFor(input, options),
  );
}

/** A manager's PIN, typed on the pad, for a one-use approval of one action (domain.md › Who may do what). */
export function createApproval(
  client: BarClient,
  request: ApprovalRequest & { readonly memberId: MemberId; readonly pin: string; readonly actingMember?: MemberId },
  options: SendOptions,
): Promise<ApprovalIssued> {
  return client.approvals.create(
    {
      body: {
        memberId: request.memberId,
        pin: request.pin,
        action: request.action,
        eventId: request.eventId,
        ...(request.targetId === undefined ? {} : { targetId: request.targetId }),
      },
    },
    headersFor(request, options),
  );
}

/**
 * «Sortir del mode tauleta»: this shared device revokes itself (`DELETE /devices/{deviceId}`), which ends its session at
 * once. It carries the manager's approval and names that manager as who acts: their PIN proves it.
 */
export function revokeThisDevice(client: BarClient, input: LeaveInput, options: SendOptions): Promise<void> {
  return client.devices.revoke({ params: { deviceId: input.deviceId } }, headersFor(input, options));
}

/** Makes this device the station's shared device. Its new session replaces the manager's on it. */
export function enrolSharedDevice(
  client: BarClient,
  input: EnrolInput,
  options: SendOptions,
): Promise<SharedDeviceEnrolled> {
  return client.devices.enrollShared(
    { params: { eventId: input.eventId }, body: { stationId: input.stationId, name: input.name } },
    { idempotencyKey: options.idempotencyKey },
  );
}
