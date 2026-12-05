import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { Menu } from '@comandes/contract';

import { newId } from '../src/auth/crypto.ts';
import { config } from '../src/env.ts';
import { hashedKeyFor } from '../src/files/illustrations.ts';
import type { EventRoom } from '../src/room/event-room.ts';
import { roomFor } from '../src/room/stub.ts';
import { runSeed, SeedInput } from '../src/seed/run.ts';
import { addEntry, createStation, eventIdOf, person } from './event-fixtures.ts';
import { admin, call, createEvent, expectStatus, field, type Member, text, unique } from './helpers.ts';

/**
 * Illustrations under hashed keys (`product-xarrup.3f9a1c0b7d22.svg`): a hashed key names one file for good and is
 * cached for a year; a legacy one is revalidated every time. A new drawing is a new key, so the seed (and
 * scripts/production-data.ts) saves what shows it, and the menus that aren't closed get the new URL.
 */

const IMMUTABLE = 'public, max-age=31536000, immutable';

function svg(label: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg"><title>${label}</title></svg>`;
}

async function keyFor(fileName: string, body: string): Promise<string> {
  const key = await hashedKeyFor(fileName, new TextEncoder().encode(body));
  if (key === undefined) throw new Error(`No key for ${fileName}`);
  return key;
}

function upload(owner: Member, key: string, body: string) {
  return call(`/illustrations/${key}`, {
    method: 'PUT',
    headers: { ...owner.auth, 'content-type': 'image/svg+xml' },
    body,
  });
}

/** Every log entry the room has, oldest first: its type and the id it's about. */
async function logEntries(eventId: string): Promise<{ readonly type: string; readonly id?: string }[]> {
  return runInDurableObject(roomFor(env, eventIdOf(eventId)), (_room: EventRoom, state) => {
    const rows = state.storage.sql.exec('SELECT entries FROM log ORDER BY seq').toArray();
    return rows.flatMap((row) => {
      const entries = row['entries'];
      if (typeof entries !== 'string') return [];
      const parsed: unknown = JSON.parse(entries);
      if (!Array.isArray(parsed)) return [];
      return parsed.map((entry: unknown) => {
        const audit = field(entry, 'audit');
        const target = audit === undefined ? undefined : field(audit, 'target', 'id');
        return { type: text(entry, 'type'), ...(typeof target === 'string' ? { id: target } : {}) };
      });
    });
  });
}

describe('serving illustrations', () => {
  it('takes a hashed key only with its file’s hash, and the same file again', async () => {
    const owner = await admin();
    const body = svg(unique('dibuix'));
    const key = await keyFor('test-dibuix.svg', body);
    expect(key).toMatch(/^test-dibuix\.[0-9a-f]{12}\.svg$/u);

    const wrong = await upload(owner, 'test-dibuix.000000000000.svg', body);
    expectStatus(wrong, 400);
    expect(field(wrong.body, 'code')).toBe('validation');
    expect(field(wrong.body, 'issues', 0, 'path')).toEqual(['key']);
    // Another file's hash is just as wrong.
    expectStatus(await upload(owner, await keyFor('test-dibuix.svg', svg('un altre')), body), 400);
    expectStatus(await call(`/illustrations/test-dibuix.000000000000.svg`), 404);

    expectStatus(await upload(owner, key, body), 204);
    expectStatus(await upload(owner, key, body), 204);
    // A legacy key, as member app builds already out there upload.
    expectStatus(await upload(owner, 'test-dibuix.svg', body), 204);

    // Only admins upload.
    const member = await person();
    expectStatus(await upload(member, key, body), 403);
  });

  it('caches a hashed key for good, revalidates a legacy one, and answers a matching ETag with 304', async () => {
    const owner = await admin();
    const body = svg(unique('cache'));
    const hashed = await keyFor('test-cache.svg', body);
    expectStatus(await upload(owner, hashed, body), 204);
    expectStatus(await upload(owner, 'test-cache.svg', body), 204);

    for (const [key, cacheControl] of [
      [hashed, IMMUTABLE],
      ['test-cache.svg', 'no-cache'],
    ] as const) {
      const got = await call(`/illustrations/${key}`);
      expectStatus(got, 200);
      expect(got.body).toBe(body);
      expect(Object.fromEntries(got.headers)).toMatchObject({
        'cache-control': cacheControl,
        'content-type': 'image/svg+xml',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        'cross-origin-resource-policy': 'cross-origin',
        'x-content-type-options': 'nosniff',
      });
      const etag = got.headers.get('etag');
      expect(etag).toMatch(/^"[0-9a-f]+"$/u);

      const same = await call(`/illustrations/${key}`, { headers: { 'if-none-match': etag ?? '' } });
      expectStatus(same, 304);
      expect(same.body).toBeUndefined();
      expect(same.headers.get('etag')).toBe(etag);
      expect(same.headers.get('cache-control')).toBe(cacheControl);

      const other = await call(`/illustrations/${key}`, { headers: { 'if-none-match': '"0123"' } });
      expectStatus(other, 200);
      expect(other.body).toBe(body);
    }

    // A legacy key uploaded over: the next check gets the new file, with a new ETag.
    const before = (await call('/illustrations/test-cache.svg')).headers.get('etag') ?? '';
    const replaced = svg(unique('cache'));
    expectStatus(await upload(owner, 'test-cache.svg', replaced), 204);
    const after = await call('/illustrations/test-cache.svg', { headers: { 'if-none-match': before } });
    expectStatus(after, 200);
    expect(after.body).toBe(replaced);
    expect(after.headers.get('etag')).not.toBe(before);

    expectStatus(await call('/illustrations/test-cap.svg'), 404);
    expectStatus(await call('/illustrations/Not-A-Key.svg'), 404);
  });
});

describe('a changed drawing reaching the menus', () => {
  it('moves a legacy key to a hashed one on a seed rerun, at every event that isn’t closed, and then changes nothing', async () => {
    const origin = config(env).publicOrigin;
    const seed = (files: Record<string, string>) =>
      runSeed(env, config(env), SeedInput.parse({ files }), newId('request'));

    // What production holds today: the catalog naming legacy keys.
    const first = await seed({});
    const quina = first.events[0];
    if (quina === undefined) throw new Error('No event');
    expect(quina.status).toBe('open');
    const xarrupId = quina.entries.find((entry) => entry.name === 'Xarrup')?.productId;
    if (xarrupId === undefined) throw new Error('No Xarrup');
    const menuOf = async (owner: Member, eventId: string) => {
      const result = await call(`/events/${eventId}/menu`, { headers: owner.auth });
      expectStatus(result, 200);
      const menu = Menu.parse(result.body);
      const xarrup = menu.entries.find((entry) => entry.productId === xarrupId);
      return { xarrup, begudes: menu.categories.find((category) => category.name === 'Begudes') };
    };

    // A draft event and a closed one with Xarrup on their menus, beside the seed's open ones.
    const owner = await person({ admin: true });
    const events = [];
    for (const name of ['Esborrany', 'Tancada']) {
      const event = await createEvent(owner, name);
      const stationId = await createStation(owner, event.id);
      const entry = await addEntry(owner, event.id, { productId: xarrupId, stationId });
      events.push({ id: event.id, entryId: entry.id });
    }
    const [draft, closed] = events;
    if (draft === undefined || closed === undefined) throw new Error('No events');
    expectStatus(await call(`/events/${closed.id}/open`, { method: 'POST', headers: owner.auth }), 200);
    expectStatus(await call(`/events/${closed.id}/close`, { method: 'POST', headers: owner.auth }), 200);
    const open = { id: quina.id, entryId: (await menuOf(owner, quina.id)).xarrup?.id };

    const legacy = await menuOf(owner, draft.id);
    expect(legacy.xarrup?.illustration?.url).toBe(`${origin}/v1/illustrations/product-xarrup.svg`);
    expect(legacy.begudes?.icon?.url).toBe(`${origin}/v1/illustrations/icon-copa.svg`);
    const closedBefore = await menuOf(owner, closed.id);
    const logged = {
      open: (await logEntries(open.id)).length,
      draft: (await logEntries(draft.id)).length,
      closed: (await logEntries(closed.id)).length,
    };

    // The fixed drawing and icon, uploaded by the seed: under their hashed keys, which the catalog now names.
    const files = { 'product-xarrup.svg': svg('xarrup arreglat'), 'icon-copa.svg': svg('copa arreglada') };
    const drawing = await keyFor('product-xarrup.svg', files['product-xarrup.svg']);
    const icon = await keyFor('icon-copa.svg', files['icon-copa.svg']);
    const second = await seed(files);
    expect(second.uploadedIllustrations).toBe(2);
    expect(second.catalog).toMatchObject({ productsUpdated: 1, categoriesUpdated: 1 });

    for (const event of [open, draft]) {
      const menu = await menuOf(owner, event.id);
      expect(menu.xarrup?.id).toBe(event.entryId);
      expect(menu.xarrup?.illustration?.url).toBe(`${origin}/v1/illustrations/${drawing}`);
      expect(menu.begudes?.icon?.url).toBe(`${origin}/v1/illustrations/${icon}`);
    }
    // Phones swap them live: `menu.category_updated` went out for the icon (member socket, public stream), and
    // `menu.entry_updated` for the entry (member socket, public stream, webhook).
    const begudesId = legacy.begudes?.id;
    if (begudesId === undefined) throw new Error('No Begudes');
    expect((await logEntries(draft.id)).slice(logged.draft)).toEqual([
      { type: 'menu.category_updated', id: begudesId },
      { type: 'menu.entry_updated', id: draft.entryId },
    ]);
    const openAdded = (await logEntries(open.id)).slice(logged.open);
    expect(openAdded).toContainEqual({ type: 'menu.category_updated', id: begudesId });
    expect(openAdded).toContainEqual({ type: 'menu.entry_updated', id: open.entryId });
    // The closed event is history: as it was, and nothing logged.
    expect(await menuOf(owner, closed.id)).toEqual(closedBefore);
    expect(await logEntries(closed.id)).toHaveLength(logged.closed);

    // The new URL is the new file, cached for good; the plain name holds it too, for what still names that.
    const served = await call(`/illustrations/${drawing}`);
    expectStatus(served, 200);
    expect(served.body).toBe(files['product-xarrup.svg']);
    expect(served.headers.get('cache-control')).toBe(IMMUTABLE);
    expect((await call('/illustrations/product-xarrup.svg')).body).toBe(files['product-xarrup.svg']);

    // The same files again, or none: the keys stay, nothing is saved, and no menu hears of it.
    const now = {
      open: (await logEntries(open.id)).length,
      draft: (await logEntries(draft.id)).length,
    };
    for (const again of [await seed(files), await seed({})]) {
      expect(again.catalog).toMatchObject({ productsUpdated: 0, categoriesUpdated: 0 });
    }
    expect(await logEntries(draft.id)).toHaveLength(now.draft);
    expect((await logEntries(open.id)).slice(now.open).filter((entry) => entry.type.startsWith('menu.'))).toEqual([]);
    expect((await menuOf(owner, draft.id)).xarrup?.illustration?.url).toBe(`${origin}/v1/illustrations/${drawing}`);
  });
});
