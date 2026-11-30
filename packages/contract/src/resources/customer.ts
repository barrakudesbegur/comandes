import { z } from 'zod';

import { CUSTOMER_PROOF_PATTERN } from '../customer-proof.ts';
import { CustomerId, PushSubscriptionId, Timestamp, Url } from '../primitives.ts';
import { component } from '../registry.ts';

export const CustomerProof = component('CustomerProof', z.string().regex(CUSTOMER_PROOF_PATTERN), {
  description:
    'Proves which customer this is to the API client’s own server, without its customer token: ' +
    '`base64url(HMAC-SHA256(proofKey, "${eventId}.${customerId}"))`, with no padding, where `proofKey` is the ' +
    '`cpr_…` key of the API client that made the request (its UTF-8 bytes, prefix included). Check it with ' +
    '`verifyCustomerProof` from @comandes/client. Never expires.',
  examples: ['JQQzlrCbqG426jfYIugCbXZ80UmNcHx2SxZ6pcDbIx8'],
});

export const CustomerIdentity = component(
  'CustomerIdentity',
  z.object({ customerId: CustomerId, customerProof: CustomerProof }),
  { description: 'Who this customer is, with the proof for the calling app’s server.' },
);

export const PushSubscriptionInput = component(
  'PushSubscriptionInput',
  z.object({
    endpoint: Url,
    expirationTime: z.int().min(0).nullable().exactOptional().meta({
      description: 'As the browser’s `PushSubscription.toJSON()` gives it.',
    }),
    keys: z.object({ p256dh: z.string().min(1), auth: z.string().min(1) }),
  }),
  {
    strategy: 'input',
    description:
      'A Web Push subscription, as `PushSubscription.toJSON()` returns it, for comandes’ VAPID key. Only for apps that ' +
      'use comandes’ push (the customer app). Deleted when the customer’s orders close, or 24 h after the event closes.',
  },
);

export const PushSubscription = component(
  'PushSubscription',
  z.object({ id: PushSubscriptionId, customerId: CustomerId, createdAt: Timestamp }),
);

export const Customer = component(
  'Customer',
  z.object({
    id: CustomerId,
    blocked: z.boolean(),
    createdAt: Timestamp,
    orderCount: z.int().min(0),
  }),
  { description: 'An anonymous customer: one phone at one event.' },
);
