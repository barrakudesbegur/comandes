import { describe, expect, it } from 'vitest';

import { cents, DEFAULT_VAT_RATE } from '@comandes/domain';

import type { Collaborator } from '../src/api/types.ts';
import {
  allowanceLine,
  allowanceWarning,
  EMPTY_GIVE_AWAY,
  giveAwayChoice,
  giveAwayReducer,
  givenToLabel,
  type GiveAwayDraft,
  type GiveAwayEvent,
} from '../src/features/selling/charge/give-away.ts';
import { applyGiveAway } from '../src/features/selling/charge/order-patch.ts';
import { giveAwaySaleOrder, newSale } from '../src/features/selling/charge/sale.ts';
import { fakeId, fakeMenu } from '../src/features/selling/fake/fake-menu.ts';
import { buildFakeOrder, FakeRoom } from '../src/features/selling/fake/fake-orders.ts';
import { quickPick } from '../src/features/selling/menu/product-pick.ts';

const DJ = fakeId('collaborator', 1);
const CREW = fakeId('collaborator', 3);
const LAIA = fakeId('member', 7);
const ME = fakeId('member', 1);

function collaborator(overrides: Partial<Collaborator> = {}): Collaborator {
  return {
    id: DJ,
    name: 'DJ Pau',
    kind: 'dj',
    allowance: 6,
    used: 2,
    version: 1,
    createdAt: '2026-12-27T19:00:00.000Z',
    updatedAt: '2026-12-27T19:00:00.000Z',
    ...overrides,
  };
}

const LIST: readonly Collaborator[] = [
  collaborator(),
  collaborator({ id: CREW, name: 'Muntatge', kind: 'crew', used: 0 }),
];

function draft(...events: readonly GiveAwayEvent[]): GiveAwayDraft {
  return events.reduce(giveAwayReducer, EMPTY_GIVE_AWAY);
}

describe('«A qui?»', () => {
  it('asks who first, then who exactly, before «Invitar» can go', () => {
    expect(giveAwayChoice(EMPTY_GIVE_AWAY, LIST)).toBeUndefined();
    expect(giveAwayChoice(draft({ type: 'giveAwayTo', to: 'collaborator' }), LIST)).toBeUndefined();
    expect(
      giveAwayChoice(
        draft({ type: 'giveAwayTo', to: 'collaborator' }, { type: 'giveAwayCollaborator', collaboratorId: DJ }),
        LIST,
      ),
    ).toEqual({ giveAway: { reason: 'collaborator', collaboratorId: DJ } });
    expect(giveAwayChoice(draft({ type: 'giveAwayTo', to: 'customer' }), LIST)).toEqual({
      giveAway: { reason: 'customer' },
    });
    expect(giveAwayChoice(draft({ type: 'giveAwayTo', to: 'other' }), LIST)).toBeUndefined();
    expect(
      giveAwayChoice(draft({ type: 'giveAwayTo', to: 'other' }, { type: 'giveAwayNote', note: '  Aniversari ' }), LIST),
    ).toEqual({ giveAway: { reason: 'other', note: 'Aniversari' } });
  });

  it('starts «Membre» on me, and lets another member be picked', () => {
    const mine = draft({ type: 'giveAwayTo', to: 'member', memberId: ME });
    expect(giveAwayChoice(mine, LIST)).toEqual({ giveAway: { reason: 'member', recipientMemberId: ME } });
    const hers = giveAwayReducer(mine, { type: 'giveAwayMember', memberId: LAIA });
    expect(giveAwayChoice(hers, LIST)).toEqual({ giveAway: { reason: 'member', recipientMemberId: LAIA } });
    expect(giveAwayChoice(draft({ type: 'giveAwayTo', to: 'member' }), LIST)).toBeUndefined();
  });

  it('forgets the last choice’s who when the answer changes, but keeps the note', () => {
    const picked = draft(
      { type: 'giveAwayCollaborator', collaboratorId: DJ },
      { type: 'giveAwayNote', note: 'Prova de so' },
      { type: 'giveAwayTo', to: 'customer' },
    );
    expect(picked).toEqual({ to: 'customer', note: 'Prova de so' });
    // Tapping the same chip again changes nothing.
    expect(giveAwayReducer(picked, { type: 'giveAwayTo', to: 'customer' })).toBe(picked);
  });

  it('adds a new collaborator with «Nou», or uses the one with that name already', () => {
    const adding = draft(
      { type: 'giveAwayTo', to: 'collaborator' },
      { type: 'giveAwayAdd' },
      { type: 'giveAwayAddName', name: '  Els Catarres ' },
      { type: 'giveAwayAddKind', kind: 'band' },
    );
    expect(giveAwayChoice(adding, LIST)).toEqual({
      giveAway: { reason: 'collaborator' },
      newCollaborator: { name: 'Els Catarres', kind: 'band' },
    });
    const known = giveAwayReducer(adding, { type: 'giveAwayAddName', name: 'muntatge' });
    expect(giveAwayChoice(known, LIST)).toEqual({ giveAway: { reason: 'collaborator', collaboratorId: CREW } });
    expect(giveAwayChoice(giveAwayReducer(adding, { type: 'giveAwayAddName', name: ' ' }), LIST)).toBeUndefined();
    // Picking one from the list closes «Nou».
    expect(giveAwayReducer(adding, { type: 'giveAwayCollaborator', collaboratorId: DJ })).not.toHaveProperty('adding');
  });

  it('says who it went to for «Fet!»', () => {
    expect(givenToLabel({ giveAway: { reason: 'collaborator', collaboratorId: DJ } }, { collaborator: 'DJ Pau' })).toBe(
      'DJ Pau',
    );
    expect(
      givenToLabel(
        { giveAway: { reason: 'collaborator' }, newCollaborator: { name: 'Els Catarres', kind: 'band' } },
        {},
      ),
    ).toBe('Els Catarres');
    expect(givenToLabel({ giveAway: { reason: 'member', recipientMemberId: LAIA } }, { member: 'Laia' })).toBe(
      'Membre: Laia',
    );
    expect(givenToLabel({ giveAway: { reason: 'customer' } }, {})).toBe('Client');
    expect(givenToLabel({ giveAway: { reason: 'other', note: 'Aniversari' } }, {})).toBe('Aniversari');
  });
});

describe('allowances on screen', () => {
  it('shows what’s left, or that it’s used up or gone past', () => {
    expect(allowanceLine(collaborator({ used: 2 }))).toEqual({ text: 'Queden 4', tone: 'secondary' });
    expect(allowanceLine(collaborator({ used: 6 }))).toEqual({ text: 'Esgotades', tone: 'warn' });
    expect(allowanceLine(collaborator({ used: 8 }))).toEqual({ text: '2 de més', tone: 'warn' });
    const { allowance: _allowance, ...noLimit } = collaborator();
    expect(allowanceLine(noLimit)).toEqual({ text: 'Sense límit', tone: 'secondary' });
  });

  it('warns, without stopping, when this give-away goes past the allowance', () => {
    expect(allowanceWarning(collaborator({ used: 2 }), 4)).toBeUndefined();
    expect(allowanceWarning(collaborator({ used: 5 }), 3)).toBe(
      'Amb aquesta, DJ Pau en té 2 de més. Pots invitar igualment.',
    );
    expect(allowanceWarning(collaborator({ used: 6 }), 1)).toBe('DJ Pau ja ha gastat les 6. Pots invitar igualment.');
    expect(allowanceWarning(undefined, 3)).toBeUndefined();
  });
});

describe('the give-away sent', () => {
  it('names the collaborator in every line of a sale given away', () => {
    const menu = fakeMenu();
    const entry = menu.entries.find((candidate) => candidate.name === 'Aigua');
    if (entry === undefined) throw new Error('Aigua');
    const picked = quickPick(entry, DEFAULT_VAT_RATE);
    if (!picked.ok) throw new Error(picked.message);
    const sale = newSale({
      eventId: new FakeRoom().eventId,
      lines: [picked.line, picked.line],
      handover: { kind: 'onTheSpot' },
      totalCents: cents(300),
      newKey: () => 'key-0000000000000001',
    });
    const gift = giveAwaySaleOrder(sale, { reason: 'collaborator', collaboratorId: DJ });
    expect(gift.body.lines).toMatchObject([
      { giveAway: { reason: 'collaborator', collaboratorId: DJ } },
      { giveAway: { reason: 'collaborator', collaboratorId: DJ } },
    ]);
  });

  it('marks an order’s lines with who they went to, at once', () => {
    const order = buildFakeOrder({ totalCents: cents(300) });
    const given = applyGiveAway(order, {
      reason: 'collaborator',
      collaboratorId: DJ,
      collaboratorName: 'DJ Pau',
      memberId: ME,
      at: '2026-12-27T21:00:00.000Z',
    });
    expect(given.lines.every((line) => line.giveAway?.collaboratorName === 'DJ Pau')).toBe(true);
    expect(given.money.balanceCents).toBe(0);
  });

  it('counts what the fake’s collaborators were given from its orders, as the API does', () => {
    const room = new FakeRoom();
    const before = room.collaborators.find((candidate) => candidate.name === 'DJ Pau');
    expect(before).toMatchObject({ used: 0, allowance: 6 });
    const reply = room.createOrder({
      lines: [
        {
          kind: 'customAmount',
          description: 'Got',
          amountCents: cents(100),
          giveAway: { reason: 'collaborator', collaboratorId: DJ },
        },
      ],
      handover: { kind: 'onTheSpot' },
    });
    expect(reply.status).toBe(201);
    expect(room.collaborators.find((candidate) => candidate.id === DJ)).toMatchObject({ used: 1 });
    expect(() => room.createCollaborator({ name: 'dj pau', kind: 'dj' })).toThrow('conflict');
  });
});
