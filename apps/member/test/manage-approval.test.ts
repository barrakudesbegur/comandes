import { describe, expect, it } from 'vitest';

import { ApprovalToken, exampleId } from '@comandes/contract';

import { createApprovalPrompt } from '../src/features/manage/approval.ts';

const add = { action: 'menu.edit', eventId: exampleId('event') } as const;
const count = { ...add, targetId: exampleId('stockItem') };
const token = ApprovalToken.parse(`apr_${'1'.repeat(32)}`);

describe('stock sheet PIN approval', () => {
  it('keeps the form’s PIN inside its own prompt and accepts its answer once', async () => {
    const form = createApprovalPrompt();
    const outside = createApprovalPrompt();
    const result = form.ask(count);
    const request = form.current();
    if (request === null) throw new Error('Expected the PIN step');
    expect(request.question).toEqual(count);
    expect(outside.current()).toBeNull();
    expect(form.answer(request.id, token)).toBe(true);
    expect(form.answer(request.id, token)).toBe(false);
    expect(await result).toBe(token);
    expect(form.current()).toBeNull();
  });

  it('ignores a late response and a late dismissal after cancelling and trying again', async () => {
    const form = createApprovalPrompt();
    const first = form.ask(add);
    const old = form.current();
    if (old === null) throw new Error('Expected the PIN step');
    form.answer(old.id);
    expect(await first).toBeUndefined();
    const second = form.ask(add);
    expect(form.answer(old.id, token)).toBe(false);
    expect(form.answer(old.id)).toBe(false);
    expect(form.current()?.question).toEqual(add);
    form.cancel();
    expect(await second).toBeUndefined();
  });
});
