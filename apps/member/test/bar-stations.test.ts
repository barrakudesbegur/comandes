import { describe, expect, it } from 'vitest';

import { onlyPreparingStation, preparingStations } from '../src/features/bar/stations.ts';

/** The Quina: «Barra» prepares; «Cartrons» hands its cards out as they are, so the bar view never offers it. */
const barra = { id: 'barra', prepares: true };
const cuina = { id: 'cuina', prepares: true };
const cartrons = { id: 'cartrons', prepares: false };

describe('the stations the bar view offers', () => {
  it('lists only the ones that prepare, in their order', () => {
    expect(preparingStations([barra, cartrons, cuina])).toEqual([barra, cuina]);
    expect(preparingStations([cartrons])).toEqual([]);
  });

  it('goes straight to the one station that prepares, whatever else there is', () => {
    expect(onlyPreparingStation([cartrons, barra])).toBe(barra);
    expect(onlyPreparingStation([barra, cuina, cartrons])).toBeUndefined();
    expect(onlyPreparingStation([cartrons])).toBeUndefined();
    expect(onlyPreparingStation(undefined)).toBeUndefined();
  });
});
