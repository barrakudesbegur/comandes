import { describe, expect, it } from 'vitest';

import { person, sharedDevice } from './event-fixtures.ts';
import { call, expectStatus, field, text } from './helpers.ts';
import { line, memberOrder, ON_THE_SPOT, openNight, pay } from './order-fixtures.ts';

/**
 * A shared device with nobody picked («Ningú») reads its event so the bar view stays whole, but as nobody in
 * particular: the account that enrolled it (an admin, here, with cash of their own) lends it nothing. No admin's or
 * manager's views, no member's own box, no «mine», no «Fet al teu nom». Naming someone reads as them.
 */
function items(body: unknown): unknown[] {
  const list = field(body, 'items');
  return Array.isArray(list) ? list : [];
}

describe('a shared device with nobody picked', () => {
  it('reads its event as nobody, not as the admin who enrolled it', async () => {
    const night = await openNight();
    const { owner, eventId, stationId, cashBoxId } = night;
    const jo = await person();

    // The admin and Jo each take cash on their own phones: each has a box of their own.
    const ownSale = await memberOrder(owner, eventId, { lines: [line(night.cervesa)], handover: ON_THE_SPOT });
    const ownPaid = await pay(owner, eventId, text(ownSale.body, 'order', 'id'), { method: 'cash', amountCents: 300 });
    expectStatus(ownPaid, 201);
    const ownerBox = text(ownPaid.body, 'payment', 'cashBoxId');
    const joSale = await memberOrder(jo, eventId, { lines: [line(night.aigua)], handover: ON_THE_SPOT });
    const joPaid = await pay(jo, eventId, text(joSale.body, 'order', 'id'), { method: 'cash', amountCents: 150 });
    expectStatus(joPaid, 201);
    const joBox = text(joPaid.body, 'payment', 'cashBoxId');
    // A placed order of the admin's, still open: «mine» for them.
    const pickup = await memberOrder(owner, eventId, { lines: [line(night.cervesa)], handover: { kind: 'pickup' } });
    expectStatus(pickup, 201);
    const pickupId = text(pickup.body, 'order', 'id');

    // The admin enrolls the bar's tablet and leaves it on «Ningú».
    const tablet = await sharedDevice(owner, eventId, stationId);

    // Only the station's box: not every box (as the admin would see), not the admin's own.
    const boxes = await call(`/events/${eventId}/cash-boxes`, { headers: tablet });
    expectStatus(boxes, 200);
    expect(items(boxes.body)).toEqual([expect.objectContaining({ id: cashBoxId, kind: 'station' })]);
    expect(JSON.stringify(boxes.body)).not.toContain(ownerBox);

    // The orders read fine; «mine» is nobody's.
    const open = await call(`/events/${eventId}/orders?status=placed`, { headers: tablet });
    expectStatus(open, 200);
    expect(items(open.body)).toEqual(expect.arrayContaining([expect.objectContaining({ id: pickupId })]));
    const mine = await call(`/events/${eventId}/orders?mine=true`, { headers: tablet });
    expectStatus(mine, 200);
    expect(items(mine.body)).toEqual([]);

    // «Fet al teu nom» is nobody's either, and the events listed are only its own.
    const activity = await call(`/me/activity?eventId=${eventId}`, { headers: tablet });
    expectStatus(activity, 200);
    expect(items(activity.body)).toEqual([]);
    const events = await call('/events', { headers: tablet });
    expectStatus(events, 200);
    expect(items(events.body).map((event) => field(event, 'id'))).toEqual([eventId]);

    // Named, it reads as that member: Jo sees her own box and the station's, never the admin's.
    const asJo = await call(`/events/${eventId}/cash-boxes`, {
      headers: { ...tablet, 'comandes-acting-member': jo.id },
    });
    expectStatus(asJo, 200);
    expect(items(asJo.body).map((box) => field(box, 'id'))).toEqual(expect.arrayContaining([cashBoxId, joBox]));
    expect(JSON.stringify(asJo.body)).not.toContain(ownerBox);

    // The admin's own phone still sees every box.
    const all = await call(`/events/${eventId}/cash-boxes`, { headers: owner.auth });
    expect(items(all.body).map((box) => field(box, 'id'))).toEqual(
      expect.arrayContaining([cashBoxId, ownerBox, joBox]),
    );
  });
});
