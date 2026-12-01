import { describe, expect, it } from 'vitest';

import { LANDMARK_ICONS } from '@comandes/domain';

import {
  LANDMARK_ICON_OPACITY,
  LANDMARK_PATHS,
  labelWidth,
  landmarkLayout,
  scaleMetrics,
  type LandmarkMetrics,
} from '../src/ui/landmark.ts';

const METRICS: LandmarkMetrics = { fontSize: 15, height: 44, iconSize: 20, gap: 6, padding: 12 };

describe('a landmark on the map', () => {
  it('is a band of its size, centred on its point, with its icon at both ends and the label alone between', () => {
    const stage = { label: 'Escenari', x: 268, y: 28, width: 168, height: 40, icon: 'stage' };
    const layout = landmarkLayout(stage, METRICS);
    expect(layout.kind).toBe('band');
    expect(layout.box).toEqual({ x: 184, y: 8, width: 168, height: 40 });
    expect(layout.radius).toBe(20);
    expect(layout.icon).toBe('stage');
    expect(layout.label).toEqual({ x: 268, y: 28 });
    // Icons fit inside the band's height: 60 % of 40.
    expect(layout.iconSize).toBe(20);
    expect(layout.icons).toEqual([
      { x: 184 + 12, y: 18 },
      { x: 184 + 168 - 12 - 20, y: 18 },
    ]);
  });

  it('keeps a thin band’s icons inside it, and drops them when the label needs the room', () => {
    const thin = landmarkLayout({ label: 'Barra', x: 180, y: 360, width: 344, height: 20, icon: 'bar' }, METRICS);
    expect(thin.iconSize).toBe(12);
    expect(thin.radius).toBe(10);
    const narrow = landmarkLayout({ label: 'Escenari', x: 50, y: 20, width: 90, height: 40, icon: 'stage' }, METRICS);
    expect(narrow.icons).toEqual([]);
    expect(narrow.box.width).toBe(90);
  });

  it('is a pill around its label at its point without a size, an icon on each side', () => {
    const layout = landmarkLayout({ label: 'Lavabos', x: 300, y: 200, icon: 'lavabos' }, METRICS);
    const width = 2 * (12 + 20 + 6) + labelWidth('Lavabos', 15);
    expect(layout.kind).toBe('label');
    expect(layout.box).toEqual({ x: 300 - width / 2, y: 178, width, height: 44 });
    expect(layout.radius).toBe(22);
    expect(layout.icon).toBe('wc');
    const [left, right] = layout.icons;
    expect(left?.x).toBeCloseTo(300 - width / 2 + 12);
    expect(right?.x).toBeCloseTo(300 + width / 2 - 12 - 20);
    expect(layout.icons.map((corner) => corner.y)).toEqual([190, 190]);
  });

  it('shows the prizes as a gift and a pin for anything else', () => {
    expect(landmarkLayout({ label: 'Premis', x: 92, y: 28, icon: 'premis' }, METRICS).icon).toBe('prizes');
    expect(landmarkLayout({ label: 'Guarda-roba', x: 0, y: 0 }, METRICS).icon).toBe('pin');
  });

  it('draws every icon quieter than the words, the stage as music notes', () => {
    for (const icon of LANDMARK_ICONS) expect(LANDMARK_PATHS[icon]).toMatch(/^M/u);
    expect(LANDMARK_PATHS.stage).toContain('M9 18V5l11-2v13');
    expect(LANDMARK_ICON_OPACITY).toBe(0.45);
  });

  it('scales its sizes for a map fitted to the screen', () => {
    expect(scaleMetrics(METRICS, 2)).toEqual({ fontSize: 30, height: 88, iconSize: 40, gap: 12, padding: 24 });
  });
});
