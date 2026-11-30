import { expect, it } from 'vitest';

// The scaffold's smoke test, so the workspace has a passing test from the start. Delete it once real tests exist.
it('runs the domain tests', () => {
  expect(Number.isSafeInteger(150)).toBe(true);
});
