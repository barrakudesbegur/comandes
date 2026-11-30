import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { boxShadow, cssVariable, dark, dropShadow, fonts, isColorName, light, type Theme } from '../src/index.ts';

// The designer's copy of the tokens. The TypeScript tokens are what the apps use; this test keeps the two in step.
const css = readFileSync(new URL('../../../design/theme/tokens.css', import.meta.url), 'utf8');

function variables(selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start === -1) throw new Error(`tokens.css has no ${selector} block`);
  const body = css.slice(start, css.indexOf('}', start));
  const found = new Map<string, string>();
  for (const [, name, value] of body.matchAll(/(--[\w-]+):\s*([^;]+);/gu)) {
    if (name !== undefined && value !== undefined) found.set(name, value.trim());
  }
  return found;
}

/** `0 6px 18px rgb(91 63 214 / .12)` and `0px 6px 18px rgba(91, 63, 214, 0.12)` both become `0,6,18,91,63,214,0.12`. */
function numbers(value: string | undefined): string {
  return (value?.match(/\d*\.?\d+/gu) ?? []).map(Number).join(',');
}

const cases: [string, string, Theme][] = [
  ['light', '.th', light],
  ['dark', '.th[data-theme="dark"]', dark],
];

describe.each(cases)('the %s theme', (_name, selector, theme) => {
  const designed = variables(selector);

  it('has every colour of tokens.css, with the same value', () => {
    const colours = [...designed].filter(([, value]) => value.startsWith('#'));
    const ported = new Map(
      Object.keys(theme.colors).flatMap((name) => (isColorName(name) ? [[cssVariable(name), theme.colors[name]]] : [])),
    );
    expect(Object.fromEntries(ported)).toEqual(Object.fromEntries(colours));
  });

  it('has the same shadows and icon filter', () => {
    expect(numbers(designed.get('--shadow'))).toBe(numbers(boxShadow(theme.shadows.card)));
    expect(numbers(designed.get('--shadow-sm'))).toBe(numbers(boxShadow(theme.shadows.small)));
    expect(numbers(designed.get('--sticker-shadow'))).toBe(numbers(dropShadow(theme.shadows.sticker)));
    expect(designed.get('--icon-filter')).toBe(theme.iconFilter);
  });
});

it('names the fonts tokens.css names', () => {
  const shared = variables('.th');
  expect(shared.get('--font-display')?.startsWith(`'${fonts.display.family}',`)).toBe(true);
  expect(shared.get('--font-body')?.startsWith(`${fonts.body.family},`)).toBe(true);
});
