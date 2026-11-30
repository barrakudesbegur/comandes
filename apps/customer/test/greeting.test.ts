import { expect, it } from 'vitest';

import { greeting } from '../src/greeting.ts';

it('greets in Catalan', () => {
  expect(greeting()).toContain('demanar');
});
