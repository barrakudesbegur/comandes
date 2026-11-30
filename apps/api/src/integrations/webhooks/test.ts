import { WebhookPayload } from '@comandes/contract';
import type { EventId } from '@comandes/domain';

import { newId } from '../../auth/crypto.ts';
import type { WebhookEndpointRecord } from '../../db/api-clients.ts';
import type { Config } from '../../env.ts';
import { queryRoom } from '../../room/stub.ts';
import { type DeliveryView, recordDeliveries } from './deliveries.ts';
import { sendWebhook } from './outbox.ts';
import { signingSecretsOf } from './secrets.ts';

/**
 * «Send test» in the admin: one `webhook.test` message to an endpoint now, signed like any delivery, whatever types
 * the endpoint asked for. Its `seq` is the event's current one. It isn't retried: the answer is its first attempt,
 * also kept in the delivery log. Locally, to anywhere but this machine, it's skipped and answered as failed.
 */

export const TEST_MESSAGE = 'Prova de Comandes: si veus això, el webhook funciona.';

export async function sendTestWebhook(
  env: Env,
  config: Pick<Config, 'environment' | 'sessionPepper'>,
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
  const secrets = await signingSecretsOf(config.sessionPepper, endpoint, nowMs);
  const body = JSON.stringify(payload);
  const result = await sendWebhook({ url: endpoint.url, secrets }, messageId, body, nowMs, config.environment);
  const delivery: DeliveryView = {
    id: newId('webhookDelivery'),
    messageId,
    endpointId: endpoint.id,
    type: 'webhook.test',
    eventId,
    seq,
    attempt: 1,
    status: result.kind === 'delivered' ? 'succeeded' : 'failed',
    ...(result.kind === 'skipped' || result.status === undefined ? {} : { responseStatus: result.status }),
    at: timestamp,
  };
  await recordDeliveries(env.DB, [delivery]);
  return delivery;
}
