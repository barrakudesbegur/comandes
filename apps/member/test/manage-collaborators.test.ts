import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { exampleId } from '@comandes/contract';
import { cents, formatEur, MAX_ALLOWANCE, type CollaboratorId } from '@comandes/domain';

import { keys } from '../src/api/keys.ts';
import { applyLiveMessage, applySnapshotParts, mergeCollaborator } from '../src/api/live-apply.ts';
import type { Collaborator } from '../src/api/types.ts';
import {
  AllowanceBurst,
  allowanceLabel,
  canRemove,
  changeFrom,
  isEmptyChange,
  nameTaken,
  newCollaborator,
  parseAllowance,
  putCollaborator,
  shownAllowance,
  withChange,
} from '../src/features/manage/collaborators/model.ts';
import { collaboratorFigures } from '../src/features/metrics/format.ts';

const eventId = exampleId('event');
const at = '2026-12-27T21:30:00.000Z';
const later = '2026-12-27T21:45:00.000Z';
const djId = exampleId('collaborator', 1);
const bandId = exampleId('collaborator', 2);

function collaborator(
  id: CollaboratorId,
  name: string,
  used: number,
  allowance: number | undefined,
  version = 2,
): Collaborator {
  return {
    id,
    name,
    kind: id === djId ? 'dj' : 'band',
    ...(allowance === undefined ? {} : { allowance }),
    used,
    version,
    createdAt: at,
    updatedAt: at,
  };
}

describe('how an allowance reads', () => {
  it('says what’s left, warns at the last one and when used up, and says how many past it', () => {
    expect(allowanceLabel(undefined, 14)).toStrictEqual({ text: 'Sense límit', tone: 'neutral' });
    expect(allowanceLabel(6, 2)).toStrictEqual({ text: 'Queden 4', tone: 'ok' });
    expect(allowanceLabel(6, 5)).toStrictEqual({ text: 'Queda 1', tone: 'warn' });
    expect(allowanceLabel(6, 6)).toStrictEqual({ text: 'Esgotades', tone: 'warn' });
    expect(allowanceLabel(6, 7)).toStrictEqual({ text: '1 de més', tone: 'bad' });
    expect(allowanceLabel(0, 0)).toStrictEqual({ text: 'Esgotades', tone: 'warn' });
  });

  it('reads an allowance typed in: digits only, up to the maximum, else nothing', () => {
    expect(parseAllowance(' 12 ')).toBe(12);
    expect(parseAllowance('0')).toBe(0);
    expect(parseAllowance(String(MAX_ALLOWANCE))).toBe(MAX_ALLOWANCE);
    expect(parseAllowance('1000')).toBeUndefined();
    expect(parseAllowance('-1')).toBeUndefined();
    expect(parseAllowance('2,5')).toBeUndefined();
    expect(parseAllowance('')).toBeUndefined();
  });
});

describe('changes before the server answers', () => {
  const dj = collaborator(djId, 'DJ Pau', 3, 6);

  it('applies a change as the server will, bumping the version, and keeps the same values as they are', () => {
    expect(withChange(dj, { allowance: 8 }, later)).toStrictEqual({
      ...dj,
      allowance: 8,
      version: 3,
      updatedAt: later,
    });
    const unlimited = withChange(dj, { allowance: null, note: 'Escenari' }, later);
    expect(unlimited).not.toHaveProperty('allowance');
    expect(unlimited).toMatchObject({ note: 'Escenari', version: 3 });
    expect(withChange(dj, { allowance: 6, name: 'DJ Pau' }, later)).toBe(dj);
  });

  it('sends only what an edit changed', () => {
    expect(changeFrom(dj, { name: 'DJ Pau', kind: 'dj', allowance: 6, note: null })).toStrictEqual({});
    expect(isEmptyChange(changeFrom(dj, { name: 'DJ Pau', kind: 'dj', allowance: 6, note: null }))).toBe(true);
    expect(changeFrom(dj, { name: 'DJ Pau Riera', kind: 'band', allowance: null, note: 'Escenari' })).toStrictEqual({
      name: 'DJ Pau Riera',
      kind: 'band',
      allowance: null,
      note: 'Escenari',
    });
  });

  it('shows a new collaborator at once, with nothing given, and keeps the list by name', () => {
    const band = newCollaborator(bandId, { name: 'Els Catarres', kind: 'band', allowance: 12 }, at);
    expect(band).toStrictEqual({
      id: bandId,
      name: 'Els Catarres',
      kind: 'band',
      allowance: 12,
      used: 0,
      version: 1,
      createdAt: at,
      updatedAt: at,
    });
    expect(putCollaborator([dj], band).map((item) => item.name)).toStrictEqual(['DJ Pau', 'Els Catarres']);
    const renamed = { ...dj, name: 'Ajuntament' };
    expect(putCollaborator([dj, band], renamed).map((item) => item.name)).toStrictEqual(['Ajuntament', 'Els Catarres']);
  });

  it('knows a name taken, case and accents aside, but not the collaborator’s own', () => {
    expect(nameTaken([dj], ' dj pau ')).toBe(true);
    expect(nameTaken([dj], 'DJ Pau', djId)).toBe(false);
    expect(nameTaken([dj], 'Muntatge')).toBe(false);
  });

  it('lets only one nothing was given to leave the list', () => {
    expect(canRemove(dj)).toBe(false);
    expect(canRemove({ ...dj, used: 0 })).toBe(true);
  });
});

describe('the cache, kept live by the socket', () => {
  it('takes what was given from the server, but keeps a newer change on screen', () => {
    const dj = collaborator(djId, 'DJ Pau', 3, 6);
    const changed = withChange(dj, { allowance: 8 }, later);
    // A give-away announced meanwhile, at the version before the ± landed.
    const merged = mergeCollaborator([changed], { ...dj, used: 4 });
    expect(merged).toStrictEqual([{ ...changed, used: 4 }]);
    // The change's own answer is newer: it replaces the copy.
    expect(mergeCollaborator(merged, { ...changed, used: 4 })).toStrictEqual([{ ...changed, used: 4 }]);
    expect(mergeCollaborator(undefined, dj)).toBeUndefined();
  });

  it('fills the list from the snapshot, then follows updates and removals', () => {
    const client = new QueryClient();
    const dj = collaborator(djId, 'DJ Pau', 3, 6);
    const band = collaborator(bandId, 'Els Catarres', 0, undefined);
    client.setQueryData(keys.event.liveCursor(eventId), 10);
    applySnapshotParts(client, eventId, {
      seq: 10,
      event: undefined,
      menu: undefined,
      orders: [],
      collaborators: [dj, band],
    });
    expect(client.getQueryData(keys.event.collaborators(eventId))).toStrictEqual([dj, band]);
    applyLiveMessage(
      client,
      eventId,
      { type: 'collaborator.updated', seq: 11, prevSeq: 10, at, collaborator: { ...dj, used: 5 } },
      { checkChain: false },
    );
    expect(client.getQueryData<Collaborator[]>(keys.event.collaborators(eventId))?.[0]?.used).toBe(5);
    applyLiveMessage(
      client,
      eventId,
      { type: 'collaborator.removed', seq: 12, prevSeq: 11, at, collaboratorId: bandId },
      { checkChain: false },
    );
    expect(
      client.getQueryData<Collaborator[]>(keys.event.collaborators(eventId))?.map((item) => item.id),
    ).toStrictEqual([djId]);
  });
});

describe('a burst of ± taps on an allowance', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends the value reached once taps stop for a second, one change for the whole burst', () => {
    const flushed: [CollaboratorId, number][] = [];
    const burst = new AllowanceBurst({ onFlush: (id, allowance) => flushed.push([id, allowance]) });
    const dj = collaborator(djId, 'DJ Pau', 3, 6);
    expect(burst.tap(djId, 1, 6)).toBe(7);
    vi.advanceTimersByTime(600);
    expect(burst.tap(djId, 1, 7)).toBe(8);
    expect(burst.tap(djId, -1, 8)).toBe(7);
    expect(shownAllowance(dj, burst.pendingFor(djId))).toBe(7);
    vi.advanceTimersByTime(999);
    expect(flushed).toStrictEqual([]);
    vi.advanceTimersByTime(1);
    expect(flushed).toStrictEqual([[djId, 7]]);
    // Its PIN being asked: it still shows, whatever the cache does meanwhile.
    expect(shownAllowance({ ...dj, used: 5 }, burst.pendingFor(djId))).toBe(7);
  });

  it('never goes below 0 nor past the maximum', () => {
    const burst = new AllowanceBurst({ onFlush: () => undefined });
    expect(burst.tap(djId, -1, 0)).toBeUndefined();
    expect(burst.tap(djId, 1, MAX_ALLOWANCE)).toBeUndefined();
    expect(burst.pendingFor(djId)).toBeUndefined();
  });

  it('shows a sent value until the cache moves past the version it was sent on, then forgets it', () => {
    const burst = new AllowanceBurst({ onFlush: () => undefined });
    const dj = collaborator(djId, 'DJ Pau', 3, 6, 2);
    burst.tap(djId, 1, 6);
    burst.flush(djId);
    burst.sent(djId, 2);
    expect(shownAllowance(dj, burst.pendingFor(djId))).toBe(7);
    // A give-away announced meanwhile keeps the version: the sent value still shows.
    burst.prune([{ ...dj, used: 4 }]);
    expect(shownAllowance({ ...dj, used: 4 }, burst.pendingFor(djId))).toBe(7);
    // The optimistic copy (version 3) has it: the cache shows it from then on, and a rollback shows the cache.
    const applied = withChange(dj, { allowance: 7 }, later);
    burst.prune([applied]);
    expect(burst.pendingFor(djId)).toBeUndefined();
    expect(shownAllowance(dj, burst.pendingFor(djId))).toBe(6);
  });

  it('puts the allowance back when the PIN is refused, but keeps taps made while it was asked', () => {
    const flushed: number[] = [];
    const burst = new AllowanceBurst({ onFlush: (_id, allowance) => flushed.push(allowance) });
    const dj = collaborator(djId, 'DJ Pau', 3, 6);
    burst.tap(djId, 1, 6);
    vi.advanceTimersByTime(1000);
    expect(flushed).toStrictEqual([7]);
    burst.dropSending(djId);
    expect(shownAllowance(dj, burst.pendingFor(djId))).toBe(6);

    burst.tap(djId, 1, 6);
    vi.advanceTimersByTime(1000);
    // Taps while the PIN is asked keep collecting, and go after it.
    expect(burst.tap(djId, 1, 7)).toBe(8);
    vi.advanceTimersByTime(1000);
    expect(flushed).toStrictEqual([7, 7]);
    burst.dropSending(djId);
    expect(shownAllowance(dj, burst.pendingFor(djId))).toBe(8);
    vi.advanceTimersByTime(1000);
    expect(flushed).toStrictEqual([7, 7, 8]);
  });

  it('hands every burst over when the screen closes', () => {
    const flushed: [CollaboratorId, number][] = [];
    const burst = new AllowanceBurst({ onFlush: (id, allowance) => flushed.push([id, allowance]) });
    burst.tap(djId, -1, 6);
    burst.tap(bandId, 1, 12);
    burst.flush();
    burst.dispose();
    expect(flushed).toStrictEqual([
      [djId, 5],
      [bandId, 13],
    ]);
  });
});

describe('collaborators in the figures', () => {
  const rows = [
    { collaboratorId: djId, name: 'DJ Pau', kind: 'dj', allowance: 6, quantity: 7, valueCents: cents(1750) },
    { collaboratorId: bandId, name: 'Els Catarres', kind: 'band', quantity: 9, valueCents: cents(2250) },
  ] as const;

  it('reads units, the allowance as it stands, and the value only with money', () => {
    expect(collaboratorFigures(rows, true)).toStrictEqual([
      {
        key: djId,
        name: 'DJ Pau',
        kind: 'DJ',
        detail: '7 invitacions · 1 de més',
        tone: 'bad',
        value: formatEur(cents(1750)),
        aria: `DJ Pau, DJ, 7 invitacions · 1 de més, ${formatEur(cents(1750))}`,
      },
      {
        key: bandId,
        name: 'Els Catarres',
        kind: 'Grup',
        detail: '9 invitacions',
        tone: 'neutral',
        value: formatEur(cents(2250)),
        aria: `Els Catarres, Grup, 9 invitacions, ${formatEur(cents(2250))}`,
      },
    ]);
    expect(collaboratorFigures(rows, false).map((figure) => figure.value)).toStrictEqual(['7', '9']);
    expect(collaboratorFigures([{ collaboratorId: djId, name: 'DJ Pau', quantity: 1 }], true)).toMatchObject([
      { kind: undefined, value: '1', detail: '1 invitació' },
    ]);
  });
});
