import { describe, expect, it, vi } from 'vitest';

import { exampleId } from '@comandes/contract';

import { actorNow, createQuestion, ensureActor, sharedOf, withActorTurn } from '../src/features/bar/acting-gate.ts';

/**
 * Who does a change on this device (screens.md › Bar view): nobody picked on a shared device is a normal state, and a
 * change asks «Qui ets?» first, then goes on with the same tap. A closed picker sends nothing.
 */
const laia = { memberId: exampleId('member', 1), shortName: 'Laia' };
const pau = { memberId: exampleId('member', 3), shortName: 'Pau' };

describe('who does a change', () => {
  it('names nobody on a personal device, and never asks', async () => {
    const ask = vi.fn(() => Promise.resolve(pau));
    expect(actorNow(false, undefined)).toEqual({ actor: {} });
    // A pick left over from when the device was shared doesn't count.
    expect(actorNow(false, laia)).toEqual({ actor: {} });
    expect(await ensureActor({ shared: false, current: undefined, ask })).toEqual({ actor: {} });
    expect(ask).not.toHaveBeenCalled();
  });

  it('names the acting member on a shared device, without asking', async () => {
    const ask = vi.fn(() => Promise.resolve(pau));
    expect(await ensureActor({ shared: true, current: laia, ask })).toEqual({
      acting: laia,
      actor: { actingMember: laia.memberId },
    });
    expect(ask).not.toHaveBeenCalled();
  });

  it('asks «Qui ets?» on a shared device with nobody picked, and goes on in that name', async () => {
    const ask = vi.fn(() => Promise.resolve(pau));
    expect(actorNow(true, undefined)).toBe('ask');
    expect(await ensureActor({ shared: true, current: undefined, ask })).toEqual({
      acting: pau,
      actor: { actingMember: pau.memberId },
    });
    expect(ask).toHaveBeenCalledOnce();
  });

  it('treats a device not known yet (`GET /me` still loading) as shared, never as personal', async () => {
    expect(sharedOf(undefined)).toBeUndefined();
    expect(sharedOf('shared')).toBe(true);
    expect(sharedOf('personal')).toBe(false);
    // A cold start on «Ningú»: «Llest» asks «Qui ets?» instead of going out with no member (a 403, then a rollback).
    expect(actorNow(undefined, undefined)).toBe('ask');
    const ask = vi.fn(() => Promise.resolve(pau));
    expect(await ensureActor({ shared: sharedOf(undefined), current: undefined, ask })).toEqual({
      acting: pau,
      actor: { actingMember: pau.memberId },
    });
    expect(ask).toHaveBeenCalledOnce();
    // With someone picked, it goes in their name at once.
    const runs: unknown[] = [];
    withActorTurn({ shared: undefined, current: laia, ask }, (turn) => runs.push(turn.actor));
    expect(runs).toEqual([{ actingMember: laia.memberId }]);
    expect(ask).toHaveBeenCalledOnce();
  });

  it('drops the change when the picker is closed', async () => {
    expect(await ensureActor({ shared: true, current: undefined, ask: () => Promise.resolve(undefined) })).toBe(
      undefined,
    );
  });

  it('runs a known turn at once, and an asked one only once answered', async () => {
    const runs: unknown[] = [];
    withActorTurn({ shared: true, current: laia, ask: () => Promise.resolve(pau) }, (turn) => runs.push(turn.actor));
    // Synchronously: the tap's own haptics and toasts aren't delayed.
    expect(runs).toEqual([{ actingMember: laia.memberId }]);

    let answer: (picked: typeof pau | undefined) => void = () => undefined;
    const asked = new Promise<typeof pau | undefined>((resolve) => {
      answer = resolve;
    });
    withActorTurn({ shared: true, current: undefined, ask: () => asked }, (turn) => runs.push(turn.actor));
    expect(runs).toHaveLength(1);
    answer(pau);
    await asked;
    await Promise.resolve();
    expect(runs).toEqual([{ actingMember: laia.memberId }, { actingMember: pau.memberId }]);

    const dismissed = Promise.resolve(undefined);
    withActorTurn({ shared: true, current: undefined, ask: () => dismissed }, (turn) => runs.push(turn.actor));
    await dismissed;
    await Promise.resolve();
    expect(runs).toHaveLength(2);
  });
});

describe('one question at a time', () => {
  it('opens a question, shows it, and resolves it with the answer', async () => {
    const question = createQuestion<{ readonly eventId: string }, typeof pau>();
    const seen: unknown[] = [];
    const unsubscribe = question.subscribe(() => seen.push(question.current()?.question));
    expect(question.current()).toBeNull();
    const answer = question.ask({ eventId: 'evt' });
    expect(question.current()).toMatchObject({ question: { eventId: 'evt' } });
    question.settle(pau);
    expect(await answer).toBe(pau);
    expect(question.current()).toBeNull();
    expect(seen).toEqual([{ eventId: 'evt' }, undefined]);
    unsubscribe();
  });

  it('dismisses the open question when a new one is asked', async () => {
    const question = createQuestion<string, typeof pau>();
    const first = question.ask('Llest');
    const firstId = question.current()?.id;
    const second = question.ask('Venda');
    expect(await first).toBeUndefined();
    expect(question.current()).toMatchObject({ question: 'Venda' });
    expect(question.current()?.id).not.toBe(firstId);
    question.settle(undefined);
    expect(await second).toBeUndefined();
  });
});
