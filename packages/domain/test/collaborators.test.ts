import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  adjustedAllowance,
  allowanceState,
  applyOrderCommand,
  checkAllowance,
  collaboratorsTouched,
  collaboratorUsage,
  GIVE_AWAY_REASONS,
  GIVE_AWAY_RECIPIENTS,
  giveAwayIssue,
  MAX_ALLOWANCE,
  type Order,
  type OrderActor,
  priceOrder,
  sameCollaboratorName,
  vatRate,
} from '../src/index.ts';
import { beer, id, line, LATER, MEMBER, menuOf, NOW, OTHER_MEMBER, placeOrder } from './fixtures.ts';

const DJ = id('collaborator');
const BAND = id('collaborator');
const member = { channel: 'member', defaultVatRate: vatRate(10) } as const;
const memberActor: OrderActor = { kind: 'member', memberId: MEMBER, managerAuthority: false };

function withStatus(order: Order, status: Order['status']): Order {
  return { ...order, status };
}

describe('give-away reasons and recipients', () => {
  it('offers «A qui?» in the charge sheet’s order, each one a reason', () => {
    expect(GIVE_AWAY_RECIPIENTS).toEqual(['collaborator', 'member', 'customer', 'other']);
    for (const recipient of GIVE_AWAY_RECIPIENTS) expect(GIVE_AWAY_REASONS).toContain(recipient);
    // The earlier reasons stay accepted, so older apps keep working.
    expect(GIVE_AWAY_REASONS).toEqual(expect.arrayContaining(['prize', 'invitation']));
  });

  it('needs a collaborator for `collaborator`, and one the event has', () => {
    expect(giveAwayIssue({ reason: 'collaborator' })).toBe('giveAwayCollaboratorRequired');
    expect(giveAwayIssue({ reason: 'collaborator', collaboratorId: DJ })).toBeUndefined();
    expect(
      giveAwayIssue({ reason: 'collaborator', collaboratorId: DJ }, (candidate) => candidate === DJ),
    ).toBeUndefined();
    expect(giveAwayIssue({ reason: 'collaborator', collaboratorId: BAND }, (candidate) => candidate === DJ)).toBe(
      'giveAwayCollaboratorUnknown',
    );
  });

  it('keeps a collaborator to `collaborator` and a recipient member to `member`', () => {
    expect(giveAwayIssue({ reason: 'customer', collaboratorId: DJ })).toBe('giveAwayRecipientMismatch');
    expect(giveAwayIssue({ reason: 'collaborator', collaboratorId: DJ, recipientMemberId: MEMBER })).toBe(
      'giveAwayRecipientMismatch',
    );
    expect(giveAwayIssue({ reason: 'member', recipientMemberId: OTHER_MEMBER })).toBeUndefined();
    expect(giveAwayIssue({ reason: 'member' })).toBeUndefined();
  });

  it('needs a note only for `other`, as before', () => {
    expect(giveAwayIssue({ reason: 'other' })).toBe('giveAwayNoteRequired');
    expect(giveAwayIssue({ reason: 'other', note: '  ' })).toBe('giveAwayNoteRequired');
    expect(giveAwayIssue({ reason: 'other', note: 'Aniversari' })).toBeUndefined();
    expect(giveAwayIssue({ reason: 'customer' })).toBeUndefined();
    expect(giveAwayIssue({ reason: 'customer', note: 'Ha esperat molt' })).toBeUndefined();
    expect(giveAwayIssue({ reason: 'prize' })).toBeUndefined();
    expect(giveAwayIssue({ reason: 'invitation' })).toBeUndefined();
  });

  it('checks the recipient when an order is priced, with the event’s collaborators', () => {
    const cervesa = beer();
    const exists = (candidate: typeof DJ) => candidate === DJ;
    expect(
      priceOrder(menuOf(cervesa), [line(cervesa, 1, { giveAway: { reason: 'collaborator' } })], member),
    ).toMatchObject({ ok: false, error: { code: 'invalidSelection', issue: 'giveAwayCollaboratorRequired' } });
    expect(
      priceOrder(
        menuOf(cervesa),
        [line(cervesa), line(cervesa, 1, { giveAway: { reason: 'collaborator', collaboratorId: BAND } })],
        { ...member, collaboratorExists: exists },
      ),
    ).toMatchObject({
      ok: false,
      error: { code: 'invalidSelection', issue: 'giveAwayCollaboratorUnknown', lineIndex: 1 },
    });
    const priced = priceOrder(
      menuOf(cervesa),
      [line(cervesa, 2, { giveAway: { reason: 'collaborator', collaboratorId: DJ } })],
      { ...member, collaboratorExists: exists },
    );
    expect(priced.ok && [priced.value.itemsCents, priced.value.totalCents]).toEqual([600, 0]);
  });

  it('marks a line given away to a collaborator, keeping their name, and checks it the same way', () => {
    const cervesa = beer();
    const order = placeOrder([cervesa], [line(cervesa)]);
    const first = order.lines[0];
    if (first === undefined) throw new Error('line');
    const context = { now: LATER, payments: [], refunds: [], actor: memberActor };
    expect(
      applyOrderCommand(order, { kind: 'giveAwayLine', lineId: first.id, reason: 'collaborator' }, context),
    ).toMatchObject({
      ok: false,
      error: { code: 'validation', issues: [{ path: ['collaboratorId'] }] },
    });
    expect(
      applyOrderCommand(
        order,
        { kind: 'giveAwayLine', lineId: first.id, reason: 'customer', recipientMemberId: OTHER_MEMBER },
        context,
      ),
    ).toMatchObject({ ok: false, error: { code: 'validation', issues: [{ path: ['reason'] }] } });
    const given = applyOrderCommand(
      order,
      {
        kind: 'giveAwayLine',
        lineId: first.id,
        reason: 'collaborator',
        collaboratorId: DJ,
        collaboratorName: 'DJ Pau',
      },
      context,
    );
    expect(given.ok && given.value.order.lines[0]?.giveAway).toEqual({
      reason: 'collaborator',
      collaboratorId: DJ,
      collaboratorName: 'DJ Pau',
      memberId: MEMBER,
      at: LATER,
    });
    const mine = applyOrderCommand(
      order,
      { kind: 'giveAwayLine', lineId: first.id, reason: 'member', recipientMemberId: OTHER_MEMBER },
      context,
    );
    expect(mine.ok && mine.value.order.lines[0]?.giveAway).toMatchObject({ recipientMemberId: OTHER_MEMBER });
  });
});

describe('what each collaborator was given', () => {
  const cervesa = beer();
  const toDj = { giveAway: { reason: 'collaborator', collaboratorId: DJ } } as const;
  const toBand = { giveAway: { reason: 'collaborator', collaboratorId: BAND } } as const;

  it('counts the units and their value per collaborator, from the give-away lines', () => {
    const orders = [
      placeOrder([cervesa], [line(cervesa, 2, toDj), line(cervesa, 1)]),
      placeOrder([cervesa], [line(cervesa, 1, toDj), line(cervesa, 3, toBand)]),
      placeOrder([cervesa], [line(cervesa, 1, { giveAway: { reason: 'member' } })]),
    ];
    expect(collaboratorUsage(orders)).toEqual(
      new Map([
        [DJ, { units: 3, valueCents: 900 }],
        [BAND, { units: 3, valueCents: 900 }],
      ]),
    );
  });

  it('counts placed, ready and handed-over orders, never cancelled or expired ones, nor removed lines', () => {
    const order = placeOrder([cervesa], [line(cervesa, 2, toDj)]);
    for (const status of ['placed', 'ready', 'handedOver'] as const) {
      expect(collaboratorUsage([withStatus(order, status)]).get(DJ)?.units).toBe(2);
    }
    for (const status of ['cancelled', 'expired', 'awaitingPayment'] as const) {
      expect(collaboratorUsage([withStatus(order, status)]).size).toBe(0);
    }
    const removed: Order = {
      ...order,
      lines: order.lines.map((candidate) => ({
        ...candidate,
        removed: { reason: 'cancelled', memberId: MEMBER, at: NOW },
      })),
    };
    expect(collaboratorUsage([removed]).size).toBe(0);
  });

  it('says whose usage an order’s change moved', () => {
    const order = placeOrder([cervesa], [line(cervesa, 2, toDj), line(cervesa, 1, toBand)]);
    expect(collaboratorsTouched(undefined, order).sort()).toEqual([DJ, BAND].sort());
    expect(collaboratorsTouched(order, withStatus(order, 'ready'))).toEqual([]);
    expect(collaboratorsTouched(order, withStatus(order, 'cancelled')).sort()).toEqual([DJ, BAND].sort());
    const plain = placeOrder([cervesa], [line(cervesa)]);
    expect(collaboratorsTouched(undefined, plain)).toEqual([]);
  });

  it('adds up the same, however the orders are split (property)', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.integer({ min: 1, max: 9 }), fc.boolean()), { maxLength: 12 }), (lines) => {
        const orders = lines.map(([quantity, dj]) =>
          placeOrder([cervesa], [line(cervesa, quantity, dj ? toDj : toBand)]),
        );
        const usage = collaboratorUsage(orders);
        const total = [...usage.values()].reduce((sum, row) => sum + row.units, 0);
        expect(total).toBe(lines.reduce((sum, [quantity]) => sum + quantity, 0));
        for (const row of usage.values()) expect(row.valueCents).toBe(row.units * 300);
      }),
    );
  });
});

describe('allowances', () => {
  it('says what’s left, and when it’s used up or gone past', () => {
    expect(allowanceState(undefined, 7)).toEqual({ over: 0, usedUp: false });
    expect(allowanceState(10, 0)).toEqual({ left: 10, over: 0, usedUp: false });
    expect(allowanceState(10, 9)).toEqual({ left: 1, over: 0, usedUp: false });
    expect(allowanceState(10, 10)).toEqual({ left: 0, over: 0, usedUp: true });
    expect(allowanceState(10, 13)).toEqual({ left: 0, over: 3, usedUp: true });
    expect(allowanceState(0, 0)).toEqual({ left: 0, over: 0, usedUp: true });
  });

  it('warns, never refuses, when a give-away goes past the allowance', () => {
    expect(checkAllowance(undefined, 40, 3)).toEqual({ kind: 'unlimited' });
    expect(checkAllowance(10, 6, 4)).toEqual({ kind: 'within', leftAfter: 0 });
    expect(checkAllowance(10, 9, 3)).toEqual({ kind: 'over', overBy: 2 });
    expect(checkAllowance(10, 12, 1)).toEqual({ kind: 'over', overBy: 1 });
  });

  it('keeps a ± between 0 and the maximum', () => {
    expect(adjustedAllowance(4, 1)).toBe(5);
    expect(adjustedAllowance(0, -1)).toBe(0);
    expect(adjustedAllowance(MAX_ALLOWANCE, 5)).toBe(MAX_ALLOWANCE);
    fc.assert(
      fc.property(fc.integer({ min: 0, max: MAX_ALLOWANCE }), fc.integer({ min: -2000, max: 2000 }), (start, delta) => {
        const next = adjustedAllowance(start, delta);
        expect(next).toBeGreaterThanOrEqual(0);
        expect(next).toBeLessThanOrEqual(MAX_ALLOWANCE);
      }),
    );
  });

  it('matches names with case and accents aside', () => {
    expect(sameCollaboratorName('DJ Pau', ' dj pau ')).toBe(true);
    expect(sameCollaboratorName('Ajuntament', 'ajuntamènt')).toBe(true);
    expect(sameCollaboratorName('Muntatge', 'Els Catarres')).toBe(false);
  });
});
