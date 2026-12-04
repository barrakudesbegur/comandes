import { expect, it } from 'vitest';

import { themeCss } from '../src/css.ts';
import { dark, light } from '../src/index.ts';

it('writes both themes, following the device unless data-theme overrides it', () => {
  const css = themeCss();
  expect(css).toContain(`--surface-2: ${light.colors.surface2};`);
  expect(css).toContain(`--surface-2: ${dark.colors.surface2};`);
  expect(css).toContain(`--age-sign: ${light.colors.ageSign};`);
  expect(css).toContain('@media (prefers-color-scheme: dark)');
  expect(css).toContain('[data-theme="dark"] {');
  expect(css).toContain("--font-display: 'Bricolage Grotesque Variable', 'Bricolage Grotesque', 'Nunito Variable'");
});
