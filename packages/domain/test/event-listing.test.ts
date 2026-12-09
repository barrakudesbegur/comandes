import { describe, expect, it } from 'vitest';

import {
  DEMO_EVENT_SLUG,
  isReservedEventSlug,
  isUpcoming,
  RESERVED_EVENT_SLUGS,
  SITE_PAGE_SLUGS,
} from '../src/index.ts';

/** The customer app's front page: which events it lists, and the slugs no event may take. */

describe('isUpcoming', () => {
  const now = new Date('2026-12-09T12:00:00Z');
  const quina = { slug: 'quina-2026' } as const;

  it('keeps an undated draft and every closed event out', () => {
    expect(isUpcoming({ ...quina, status: 'draft' }, now)).toBe(false);
    expect(isUpcoming({ ...quina, status: 'draft', startsAt: undefined }, now)).toBe(false);
    expect(isUpcoming({ ...quina, status: 'closed', startsAt: '2026-12-27T19:00:00.000Z' }, now)).toBe(false);
  });

  it('lists a draft until 12 hours after it starts, or until its end', () => {
    expect(isUpcoming({ ...quina, status: 'draft', startsAt: '2026-12-27T19:00:00.000Z' }, now)).toBe(true);
    expect(isUpcoming({ ...quina, status: 'draft', startsAt: '2026-12-09T00:01:00.000Z' }, now)).toBe(true);
    expect(isUpcoming({ ...quina, status: 'draft', startsAt: '2026-12-09T00:00:00.000Z' }, now)).toBe(false);
    expect(
      isUpcoming(
        { ...quina, status: 'draft', startsAt: '2026-12-01T10:00:00.000Z', endsAt: '2026-12-09T12:00:01.000Z' },
        now,
      ),
    ).toBe(true);
    expect(
      isUpcoming(
        { ...quina, status: 'draft', startsAt: '2026-12-09T11:00:00.000Z', endsAt: '2026-12-09T12:00:00.000Z' },
        now,
      ),
    ).toBe(false);
  });

  it('lists every open event, dated or not, but the demo one', () => {
    expect(isUpcoming({ ...quina, status: 'open' }, now)).toBe(true);
    expect(isUpcoming({ ...quina, status: 'open', startsAt: '2026-01-01T10:00:00.000Z' }, now)).toBe(true);
    expect(isUpcoming({ slug: DEMO_EVENT_SLUG, status: 'open' }, now)).toBe(false);
  });
});

describe('reserved slugs', () => {
  it('keeps the site pages and the Worker’s own paths from events', () => {
    for (const slug of [...SITE_PAGE_SLUGS, 'v1', 'assets']) expect(isReservedEventSlug(slug)).toBe(true);
    expect(RESERVED_EVENT_SLUGS).toHaveLength(SITE_PAGE_SLUGS.length + 2);
    for (const slug of ['quina-2026', 'condicions-2026', 'qui-ven', 'menu']) {
      expect(isReservedEventSlug(slug)).toBe(false);
    }
  });
});
