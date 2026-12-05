import { describe, expect, it } from 'vitest';

import type { Order } from '../src/api/types.ts';
import { at, BAR, CACTUS, EVENT_ID, fixtureId, LAIA, makeOrder, MARC } from '../src/features/orders/dev/fixtures.ts';
import {
  isStaleNotice,
  needsAttention,
  noticeTarget,
  noticeTime,
  orderKnowledge,
  type OrderKnowledge,
  type PresentedNotice,
} from '../src/platform/notice-rules.ts';

const KITCHEN = fixtureId('station', 2);

/** «La 12 és a punt»: a delivery to the cactus table, ready, nobody carrying it. */
const ready = makeOrder({
  n: 1,
  number: 12,
  status: 'ready',
  where: { table: CACTUS, label: '🌵' },
  by: LAIA,
  minutes: 6,
  readyMinutes: 12,
  lines: [{ entry: 'Clara' }, { entry: 'Aigua' }],
});
const taken = makeOrder({
  n: 1,
  number: 12,
  status: 'ready',
  where: { table: CACTUS, label: '🌵' },
  by: LAIA,
  minutes: 6,
  readyMinutes: 12,
  taken: { by: MARC, minutes: 14 },
  lines: [{ entry: 'Clara' }, { entry: 'Aigua' }],
});
const handedOver: Order = { ...ready, status: 'handedOver', seq: ready.seq + 5 };
const cancelled: Order = { ...ready, status: 'cancelled', seq: ready.seq + 5 };
/** Being prepared, at the bar and in the kitchen. */
const placed = makeOrder({
  n: 2,
  number: 13,
  status: 'placed',
  where: { table: CACTUS, label: '🌵' },
  by: LAIA,
  minutes: 8,
  lines: [{ entry: 'Clara' }, { entry: 'Aigua' }],
});
const ticket = placed.tickets[0];
if (ticket === undefined) throw new Error('No ticket');
const barReady: Order = {
  ...placed,
  tickets: [
    { ...ticket, status: 'ready', readyAt: at(10) },
    { ...ticket, stationId: KITCHEN, status: 'preparing' },
  ],
};
/** Part of it ready while the rest is prepared (ADR 0010). */
const partReady: Order = {
  ...placed,
  lines: placed.lines.map((line, index) => (index === 0 ? { ...line, readyAt: at(10) } : line)),
};
const onTheSpotDone = makeOrder({
  n: 3,
  status: 'handedOver',
  where: 'onTheSpot',
  by: LAIA,
  minutes: 5,
  lines: [{ entry: 'Clara' }],
});

const T = 1_800_000_000_000;

function known(order: Order, heardAt = T + 1_000, dropped = false): OrderKnowledge {
  return { order, heardAt, dropped };
}

describe('noticeTime', () => {
  it('reads iOS’s seconds and Android’s milliseconds as milliseconds', () => {
    expect(noticeTime(1_800_000_000)).toBe(1_800_000_000_000);
    expect(noticeTime(1_800_000_000.5)).toBe(1_800_000_000_500);
    expect(noticeTime(1_800_000_000_000)).toBe(1_800_000_000_000);
  });
});

describe('noticeTarget', () => {
  it('reads the order push’s data', () => {
    expect(
      noticeTarget({ identifier: 'x', data: { kind: 'order.ready', eventId: EVENT_ID, orderId: ready.id } }),
    ).toEqual({ kind: 'order.ready', eventId: EVENT_ID, orderId: ready.id });
  });

  it('reads the data Android kept as the FCM payload, a JSON string in `body`', () => {
    const body = JSON.stringify({ kind: 'order.placed', eventId: EVENT_ID, orderId: placed.id });
    expect(noticeTarget({ identifier: 'x', data: { title: '…', message: '…', body } })).toEqual({
      kind: 'order.placed',
      eventId: EVENT_ID,
      orderId: placed.id,
    });
  });

  it('falls back to the order tag, the identifier Android gives a push it drew itself', () => {
    expect(noticeTarget({ identifier: `order:${ready.id}`, data: {} })).toEqual({
      kind: undefined,
      eventId: undefined,
      orderId: ready.id,
    });
    const foreign = `expo-notifications://foreign_notifications?tag=${encodeURIComponent(`order:${ready.id}`)}&id=0`;
    expect(noticeTarget({ identifier: foreign, data: { 'android.title': 'La 12 és a punt' } })).toEqual({
      kind: undefined,
      eventId: undefined,
      orderId: ready.id,
    });
  });

  it('leaves stock notices, test pushes, other notices and anything unreadable alone', () => {
    const menuEntryId = fixtureId('menuEntry', 1);
    expect(noticeTarget({ identifier: 'x', data: { kind: 'stock.low', eventId: EVENT_ID, menuEntryId } })).toBe(
      undefined,
    );
    // «Avís de prova» (POST /me/push-test), as iOS lists it and as Android draws it from FCM's data, tagged `test`.
    expect(noticeTarget({ identifier: 'test', data: { kind: 'test' } })).toBeUndefined();
    expect(
      noticeTarget({
        identifier: 'expo-notifications://foreign_notifications?tag=test&id=0',
        data: { title: 'Avís de prova', body: JSON.stringify({ kind: 'test' }) },
      }),
    ).toBeUndefined();
    expect(noticeTarget({ identifier: 'tap-to-pay-launch', data: {} })).toBeUndefined();
    expect(noticeTarget({ identifier: 'order:nope', data: null })).toBeUndefined();
    expect(noticeTarget({ identifier: 'x', data: { body: '{not json' } })).toBeUndefined();
    expect(noticeTarget({ identifier: 'expo-notifications://foreign_notifications?tag=%E0%A4%A&id=0', data: {} })).toBe(
      undefined,
    );
  });
});

describe('orderKnowledge', () => {
  it('takes the newest copy, and when the cache heard it', () => {
    const newer: Order = { ...taken, seq: ready.seq + 1 };
    expect(
      orderKnowledge({ listed: ready, listUpdatedAt: T + 50, detail: { order: newer, updatedAt: T + 20 } }),
    ).toEqual({ order: newer, heardAt: T + 20, dropped: false });
    expect(
      orderKnowledge({ listed: newer, listUpdatedAt: T + 50, detail: { order: ready, updatedAt: T + 20 } }),
    ).toEqual({ order: newer, heardAt: T + 50, dropped: false });
  });

  it('uses the open list alone, or the detail alone', () => {
    expect(orderKnowledge({ listed: ready, listUpdatedAt: T, detail: undefined })).toEqual(known(ready, T));
    expect(
      orderKnowledge({ listed: undefined, listUpdatedAt: undefined, detail: { order: ready, updatedAt: T } }),
    ).toEqual(known(ready, T));
  });

  it('knows an open order the open list dropped since closed while the app wasn’t listening', () => {
    expect(
      orderKnowledge({ listed: undefined, listUpdatedAt: T + 10, detail: { order: ready, updatedAt: T } }),
    ).toEqual(known(ready, T + 10, true));
  });

  it('doesn’t call it dropped when the detail is the newer, or already says it closed', () => {
    expect(
      orderKnowledge({ listed: undefined, listUpdatedAt: T, detail: { order: ready, updatedAt: T + 10 } }),
    ).toEqual(known(ready, T + 10));
    expect(
      orderKnowledge({ listed: undefined, listUpdatedAt: T + 10, detail: { order: handedOver, updatedAt: T } }),
    ).toEqual(known(handedOver, T));
  });

  it('knows nothing of an order the cache never had', () => {
    expect(orderKnowledge({ listed: undefined, listUpdatedAt: T, detail: undefined })).toBeUndefined();
  });
});

describe('needsAttention', () => {
  it('«a punt»: while something ready is carried by nobody', () => {
    expect(needsAttention('order.ready', known(ready))).toBe(true);
    expect(needsAttention('order.ready', known(partReady))).toBe(true);
  });

  it('«a punt»: done once taken, handed over, cancelled, or dropped', () => {
    expect(needsAttention('order.ready', known(taken))).toBe(false);
    expect(needsAttention('order.ready', known(handedOver))).toBe(false);
    expect(needsAttention('order.ready', known(cancelled))).toBe(false);
    expect(needsAttention('order.ready', known(ready, T, true))).toBe(false);
    expect(needsAttention('order.ready', known(placed))).toBe(false);
  });

  it('on the spot, «Ja està llesta» stays though the order handed itself over, unless it was cancelled', () => {
    expect(needsAttention('order.ready', known(onTheSpotDone))).toBe(true);
    expect(needsAttention('order.ready', known(onTheSpotDone, T, true))).toBe(true);
    expect(needsAttention(undefined, known(onTheSpotDone))).toBe(true);
    expect(needsAttention('order.ready', known({ ...onTheSpotDone, status: 'cancelled' }))).toBe(false);
    expect(needsAttention('order.ready', known({ ...onTheSpotDone, status: 'expired' }))).toBe(false);
  });

  it('«Nova comanda»: while it’s being prepared', () => {
    expect(needsAttention('order.placed', known(placed))).toBe(true);
    expect(needsAttention('order.placed', known(ready))).toBe(false);
    expect(needsAttention('order.placed', known(cancelled))).toBe(false);
    expect(needsAttention('order.placed', known(placed, T, true))).toBe(false);
  });

  it('«Nova comanda» on a station’s tablet: until its own part is ready', () => {
    expect(needsAttention('order.placed', known(barReady), BAR)).toBe(false);
    expect(needsAttention('order.placed', known(barReady), KITCHEN)).toBe(true);
    expect(needsAttention('order.placed', known(barReady))).toBe(true);
  });

  it('known only by its tag: while either reading would keep it', () => {
    expect(needsAttention(undefined, known(ready))).toBe(true);
    expect(needsAttention(undefined, known(placed))).toBe(true);
    expect(needsAttention(undefined, known(taken))).toBe(false);
    expect(needsAttention(undefined, known(handedOver))).toBe(false);
    expect(needsAttention(undefined, known(cancelled))).toBe(false);
  });

  it('`order.taken` never: it was only a signal', () => {
    expect(needsAttention('order.taken', known(ready))).toBe(false);
  });
});

describe('isStaleNotice', () => {
  const notice: PresentedNotice = {
    identifier: 'n1',
    date: T / 1000,
    data: { kind: 'order.ready', eventId: EVENT_ID, orderId: ready.id },
  };
  const target = { kind: 'order.ready', eventId: EVENT_ID, orderId: ready.id } as const;

  it('clears a notice whose order the cache heard of since, and needs nothing more', () => {
    expect(isStaleNotice(notice, target, known(taken, T + 500))).toBe(true);
    expect(isStaleNotice(notice, target, known(handedOver, T))).toBe(true);
  });

  it('keeps it while its order still needs someone', () => {
    expect(isStaleNotice(notice, target, known(ready, T + 500))).toBe(false);
  });

  it('never judges with what the cache knew before the notice came: the push may have beaten the socket', () => {
    expect(isStaleNotice(notice, target, known(taken, T - 1))).toBe(false);
  });

  it('keeps it when the cache knows nothing of the order', () => {
    expect(isStaleNotice(notice, target, undefined)).toBe(false);
  });

  it('reads Android’s milliseconds too', () => {
    expect(isStaleNotice({ ...notice, date: T }, target, known(taken, T + 500))).toBe(true);
    expect(isStaleNotice({ ...notice, date: T + 1_000 }, target, known(taken, T + 500))).toBe(false);
  });
});
