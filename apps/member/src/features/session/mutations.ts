import { api, defineMutation, keys, optimisticUpdate, type Me } from '@/api';

/**
 * Setting my PIN (`PUT /me/pin`). It's optimistic like every change: `hasPin` turns true at once, and goes back with a
 * toast if the API refuses (a trivial PIN such as 1234). It runs on its own, outside the event's queue.
 */
export const setPin = defineMutation({
  key: ['me', 'pin'],
  scope: null,
  run: (input: { readonly pin: string }, { idempotencyKey }) =>
    api.me.setPin({ body: { pin: input.pin } }, { idempotencyKey }),
  optimistic: (client) =>
    optimisticUpdate<Me>(client, keys.me(), (me) =>
      me === undefined ? undefined : { ...me, member: { ...me.member, hasPin: true, pinLocked: false } },
    ),
  invalidate: () => [keys.me()],
});
