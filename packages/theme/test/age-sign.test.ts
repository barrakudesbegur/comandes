import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { ageSignShape, light } from '../src/index.ts';

// The reference drawing. The apps draw the sign from ageSignShape; this test keeps the two in step.
const svg = readFileSync(new URL('../../../design/icons/sign-18.svg', import.meta.url), 'utf8');

it('draws the same sign as design/icons/sign-18.svg, in the light theme colours', () => {
  const { size, disc, ring, digits, stroke } = ageSignShape;
  const { tagBg, ageSign, text } = light.colors;
  expect(svg).toContain(`viewBox="0 0 ${String(size)} ${String(size)}"`);
  expect(svg).toContain(
    `<circle cx="${String(disc.cx)}" cy="${String(disc.cy)}" r="${String(disc.r)}" fill="${tagBg}"/>`,
  );
  expect(svg).toContain(
    `<circle cx="${String(ring.cx)}" cy="${String(ring.cy)}" r="${String(ring.r)}" fill="none" stroke="${ageSign}" stroke-width="${String(ring.width)}"/>`,
  );
  expect(svg).toContain(`<path d="${digits}" fill="${text}"/>`);
  expect(svg).toContain(
    `<path d="M${String(stroke.x1)} ${String(stroke.y1)}L${String(stroke.x2)} ${String(stroke.y2)}" stroke="${ageSign}" stroke-width="${String(stroke.width)}"/>`,
  );
});

it('runs the stroke upper left to lower right, through the centre, ending inside the ring', () => {
  const { disc, ring, stroke } = ageSignShape;
  expect(stroke.x1).toBeLessThan(stroke.x2);
  expect(stroke.y1).toBeLessThan(stroke.y2);
  expect((stroke.x1 + stroke.x2) / 2).toBeCloseTo(disc.cx);
  expect((stroke.y1 + stroke.y2) / 2).toBeCloseTo(disc.cy);
  const reach = Math.hypot(stroke.x1 - disc.cx, stroke.y1 - disc.cy);
  expect(reach).toBeGreaterThan(ring.r - ring.width / 2);
  expect(reach).toBeLessThan(ring.r + ring.width / 2);
});
