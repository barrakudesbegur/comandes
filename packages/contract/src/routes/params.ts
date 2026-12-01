import { z } from 'zod';

import {
  ApiClientId,
  CashBoxId,
  CategoryId,
  CustomerId,
  DeviceId,
  EventId,
  InvitationId,
  LineId,
  MemberId,
  MenuEntryId,
  OrderId,
  PaymentId,
  ProductId,
  StationId,
  StockItemId,
  CollaboratorId,
  WebhookEndpointId,
} from '../primitives.ts';

/** Path parameters, shared by every route that uses them. */
export const eventParams = z.object({ eventId: EventId });
export const orderParams = z.object({ eventId: EventId, orderId: OrderId });
export const ticketParams = z.object({ eventId: EventId, orderId: OrderId, stationId: StationId });
export const lineParams = z.object({ eventId: EventId, orderId: OrderId, lineId: LineId });
export const entryParams = z.object({ eventId: EventId, entryId: MenuEntryId });
export const stationParams = z.object({ eventId: EventId, stationId: StationId });
export const stockItemParams = z.object({ eventId: EventId, stockItemId: StockItemId });
export const collaboratorParams = z.object({ eventId: EventId, collaboratorId: CollaboratorId });
export const managerParams = z.object({ eventId: EventId, memberId: MemberId });
export const customerParams = z.object({ eventId: EventId, customerId: CustomerId });
export const cashBoxParams = z.object({ eventId: EventId, boxId: CashBoxId });
export const unmatchedParams = z.object({ eventId: EventId, paymentId: PaymentId });
export const cardIntentParams = z.object({
  eventId: EventId,
  paymentIntentId: z
    .string()
    .max(255)
    .regex(/^pi_[A-Za-z0-9_]+$/u),
});
export const deviceParams = z.object({ deviceId: DeviceId });
export const memberParams = z.object({ memberId: MemberId });
export const invitationParams = z.object({ invitationId: InvitationId });
export const categoryParams = z.object({ categoryId: CategoryId });
export const productParams = z.object({ productId: ProductId });
export const clientParams = z.object({ clientId: ApiClientId });
export const endpointParams = z.object({ clientId: ApiClientId, endpointId: WebhookEndpointId });
