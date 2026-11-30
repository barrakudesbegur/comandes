import { expect, it } from 'vitest';

import { apiBaseUrl } from '../src/index.ts';

it('builds the API base URL', () => {
  expect(apiBaseUrl('https://comandes.barrakudesbegur.org')).toBe('https://comandes.barrakudesbegur.org/v1');
});
