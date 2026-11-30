import { z } from 'zod';

import { CustomerId, PushSubscriptionId, Timestamp, Url } from '../primitives.ts';
import { component } from '../registry.ts';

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
