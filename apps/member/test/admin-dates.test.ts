import { describe, expect, it } from 'vitest';

import { dateTimeInput, longDate, parseDateTime, shortDateTime } from '../src/features/admin/format.ts';

describe("admin's dates are Begur's, whatever the device's time zone", () => {
  it('reads and shows winter and summer times', () => {
    expect(parseDateTime('27/12/2026 18:00')).toBe('2026-12-27T17:00:00.000Z');
    expect(dateTimeInput('2026-12-27T17:00:00.000Z')).toBe('27/12/2026 18:00');
    expect(parseDateTime('23/6/2027 21:30')).toBe('2027-06-23T19:30:00.000Z');
    expect(dateTimeInput('2027-06-23T19:30:00.000Z')).toBe('23/06/2027 21:30');
  });

  it('takes a day alone as its midnight, and shows the day it is in Begur', () => {
    expect(parseDateTime('27/12/2026')).toBe('2026-12-26T23:00:00.000Z');
    expect(longDate('2026-12-26T23:30:00.000Z')).toBe('27/12/2026');
    expect(shortDateTime('2026-12-26T23:30:00.000Z')).toBe('27/12 00:30');
  });

  it('gets the hours next to a clock change right, and refuses the one that is skipped', () => {
    expect(parseDateTime('28/3/2027 01:30')).toBe('2027-03-28T00:30:00.000Z');
    expect(parseDateTime('28/3/2027 02:30')).toBeUndefined();
    expect(parseDateTime('28/3/2027 03:30')).toBe('2027-03-28T01:30:00.000Z');
  });

  it("refuses what isn't a date, and takes an empty field as none", () => {
    for (const text of ['31/02/2027 18:00', '27/13/2026', '27/12/2026 24:00', '27/12/2026 18:60', 'demà']) {
      expect(parseDateTime(text)).toBeUndefined();
    }
    expect(parseDateTime('  ')).toBeNull();
    expect(dateTimeInput(undefined)).toBe('');
  });
});
