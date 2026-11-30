import { WebhookPayload } from '@comandes/contract';
import type { EventId } from '@comandes/domain';

import { newId } from '../../auth/crypto.ts';
import type { WebhookEndpointRecord } from '../../db/api-clients.ts';
import { queryRoom } from '../../room/stub.ts';
import { type DeliveryView, recordDeliveries } from './deliveries.ts';
import { sendWebhook } from './outbox.ts';

/**
 * «Send test» in the admin: one `webhook.test` message to an endpoint now, signed like any delivery, whatever types
 * the endpoint asked for. Its `seq` is the event's current one. It isn't retried: the answer is its first attempt,
 * also kept in the delivery log.
 */

export const TEST_MESSAGE = 'Prova de comandes: si veus això, el webhook funciona.';

export async function sendTestWebhook(
  env: Env,
  endpoint: WebhookEndpointRecord,
  eventId: EventId,
  nowMs: number,
): Promise<DeliveryView> {
  const event = await queryRoom(env, eventId, 'event.getPublic', {}, { kind: 'system' });
  const seq = event.seq ?? 1;
  const timestamp = new Date(nowMs).toISOString();
  const payload = WebhookPayload.parse({
    type: 'webhook.test',
    timestamp,
    eventId,
    seq,
    data: { message: TEST_MESSAGE },
  });
  const messageId = newId('webhookMessage');
  const secrets = [
    endpoint.secret,
    ...(endpoint.previousSecret !== undefined &&
    endpoint.previousSecretExpiresAt !== undefined &&
    Date.parse(endpoint.previousSecretExpiresAt) > nowMs
      ? [endpoint.previousSecret]
      : []),
  ];
  const result = await sendWebhook({ url: endpoint.url, secrets }, messageId, JSON.stringify(payload), nowMs);
  const delivery: DeliveryView = {
    id: newId('webhookDelivery'),
    messageId,
    endpointId: endpoint.id,
    type: 'webhook.test',
    eventId,
    seq,
    attempt: 1,
    status: result.kind === 'delivered' ? 'succeeded' : 'failed',
    ...(result.status === undefined ? {} : { responseStatus: result.status }),
    at: timestamp,
  };
  await recordDeliveries(env.DB, [delivery]);
  return delivery;
}
