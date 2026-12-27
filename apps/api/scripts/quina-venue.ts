// Saves the Quina Musical's venue map (packages/domain/src/quina-venue.ts) to one event, through the API: PUT
// /v1/events/{id}/venue-map with If-Match, as the member who signs in (a manager of the event, or an admin). Run it
// from the repo root (docs/ops/production.md › The venue map):
//
//   node apps/api/scripts/quina-venue.ts --event quina-2026 [--origin <url>] [--dry-run] [--replace]
//
// - `--event`: the event's slug or its `evt_` id.
// - `--origin`: production (the default), staging (https://comandes-staging.barrakudesbegur.org), or a local Worker
//   (http://localhost:<port>). Staging and production sign in through Access in the browser, like production-data.ts
//   (port 8081 must be free); a local Worker can use `--dev-login <email>` instead.
// - `--dry-run`: prints what it would do, with the id each table would have (new or kept), and saves nothing.
// - `--replace`: also takes off the tables the Quina map doesn't have. Without it, the script stops if there are any:
//   a removed table's id is retired, and its printed QR stops working.
//
// It can run again: tables and landmarks keep the ids they have (found by label, A1 to F7, «Premis», «Escenari»,
// «Barra»), a new table gets the id on its printed QR card (PRINTED_TABLE_IDS, the same as in quina's
// data/editions/2026.qr.json) or a fresh one if it has no card, and a map that's already this one isn't saved again. It
// prints the tables' ids by label, for the QRs.
import { parseArgs } from 'node:util';

import { z } from 'zod';

import { Event, VenueMap } from '@comandes/contract';
import { createIdFactory, newTableId, printedTableId, quinaVenueMap, type RandomBytes } from '@comandes/domain';

import { ApiError, signIn } from './member-session.ts';

const PRODUCTION = 'https://comandes.barrakudesbegur.org';
const STAGING = 'https://comandes-staging.barrakudesbegur.org';

const { values } = parseArgs({
  options: {
    event: { type: 'string' },
    origin: { type: 'string', default: PRODUCTION },
    'dev-login': { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
    replace: { type: 'boolean', default: false },
  },
});
const origin = values.origin;
const local = /^http:\/\/localhost:\d{1,5}$/u.test(origin);
if (origin !== PRODUCTION && origin !== STAGING && !local) {
  throw new Error(`--origin is production, staging or http://localhost:<port>, not ${origin}`);
}
if (values['dev-login'] !== undefined && !local) throw new Error('--dev-login only signs in to a local Worker.');
const wanted = values.event;
if (wanted === undefined) throw new Error('Name the event: --event <slug or evt_ id>');

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

const randomBytes: RandomBytes = (length) => crypto.getRandomValues(new Uint8Array(length));
const newId = createIdFactory({ now: () => Date.now(), randomBytes });

const session = await signIn({
  origin,
  devLogin: values['dev-login'],
  deviceName: 'quina-venue script',
  say,
});
try {
  // The event, by slug or id, among the events this member can work at (all of them for an admin).
  const Page = z.looseObject({ items: z.array(Event), nextCursor: z.string().optional() });
  let event: z.output<typeof Event> | undefined;
  let cursor: string | undefined;
  do {
    const query = `?limit=100${cursor === undefined ? '' : `&cursor=${encodeURIComponent(cursor)}`}`;
    const page = await session.call(Page, 'GET', `/events${query}`);
    event = page.items.find((candidate) => candidate.slug === wanted || candidate.id === wanted);
    cursor = page.nextCursor;
  } while (event === undefined && cursor !== undefined);
  if (event === undefined) throw new Error(`No event ${wanted} that this member can work at.`);
  say(`Event: ${event.name} (${event.slug}, ${event.id}, ${event.status})`);

  const current = await session.call(VenueMap, 'GET', `/events/${event.id}/venue-map`);
  const { version, ...content } = current;
  const plan = quinaVenueMap(content, {
    table: (taken, label) => printedTableId(label, taken) ?? newTableId(randomBytes, taken),
    landmark: () => newId('landmark'),
  });
  say(`Map now: version ${String(version)}, ${String(content.tables.length)} tables`);
  const blocked = plan.removedTables.length > 0 && !values.replace;
  if (plan.unchanged) {
    say('It is the Quina map already: nothing to save.');
  } else {
    say(`Tables: ${String(plan.kept.length)} keep their id, ${String(plan.added.length)} new`);
    if (plan.removedOthers.length > 0) say(`Landmarks and areas taken off: ${plan.removedOthers.join(', ')}`);
    if (plan.removedTables.length > 0) {
      say(`Tables taken off (their QR codes stop working): ${plan.removedTables.map((t) => t.label).join(', ')}`);
    }
  }
  if (values['dry-run']) {
    const added = new Set(plan.added);
    say('Table ids it would have:');
    for (const { id, label } of plan.map.tables) say(`  ${label} ${id} ${added.has(label) ? 'new' : 'kept'}`);
  }
  const ids = () => plan.map.tables.map((table) => `${table.label} ${table.id}`).join(', ');
  if (plan.unchanged) {
    say(`Table ids: ${ids()}`);
  } else if (blocked) {
    say('Not saved: add --replace to take those tables off.');
    process.exitCode = 1;
  } else if (values['dry-run']) {
    say('Dry run: nothing saved.');
  } else {
    try {
      const saved = await session.call(VenueMap, 'PUT', `/events/${event.id}/venue-map`, {
        body: plan.map,
        headers: { 'if-match': `"${String(version)}"` },
      });
      say(`Saved: version ${String(saved.version)}`);
      say(`Table ids: ${ids()}`);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'versionConflict') {
        throw new Error('Someone saved the map meanwhile: run the script again.', { cause: error });
      }
      throw error;
    }
  }
} finally {
  await session.signOut();
}
