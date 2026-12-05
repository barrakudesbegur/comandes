import { beforeEach, describe, expect, it } from 'vitest';

import type { Category, Menu, PublicStreamEvent } from '../src/lib/api/index.ts';
import { withCategory } from '../src/lib/menu.ts';
import { MockServer } from '../src/mocks/server.ts';
import { id } from './fixtures.ts';

const begudes: Category = {
  id: id('category', 1),
  name: 'Begudes',
  sortOrder: 1,
  tone: 'drink',
  icon: { url: 'https://comandes.barrakudesbegur.org/v1/illustrations/icon-refresc.svg', mediaType: 'image/svg+xml' },
};
const menjar: Category = { id: id('category', 2), name: 'Menjar', sortOrder: 2, tone: 'food' };
const menu: Menu = { categories: [begudes, menjar], entries: [] };

describe('a category changed live (`menu.category_updated`)', () => {
  it('replaces the menu’s copy by id, so its new icon and name show at once', () => {
    const redrawn: Category = {
      ...begudes,
      name: 'Refrescs',
      icon: { url: 'https://comandes.barrakudesbegur.org/v1/illustrations/icon-aigua.svg', mediaType: 'image/svg+xml' },
    };
    expect(withCategory(menu, redrawn)).toEqual({ categories: [redrawn, menjar], entries: [] });
  });

  it('ignores a category the menu doesn’t hold', () => {
    const other: Category = { id: id('category', 3), name: 'Cartrons', sortOrder: 3 };
    expect(withCategory(menu, other)).toEqual(menu);
  });
});

describe('the mock’s categories', () => {
  beforeEach(() => {
    sessionStorage.clear();
    sessionStorage.setItem('comandes-mock-manual', '1');
  });

  it('sends a new icon on the public stream, as the API does', () => {
    const server = new MockServer();
    const streamed: PublicStreamEvent[] = [];
    server.onPublic((event) => streamed.push(event));
    expect(server.editCategory('begudes', { icon: 'icon-aigua' })).toBe(true);
    const sent = streamed.at(-1);
    if (sent?.type !== 'menu.category_updated') throw new Error('No category sent');
    expect(sent.category.name).toBe('Begudes');
    expect(sent.category.icon?.url).toContain('icon-aigua');
    expect(server.menu().categories).toContainEqual(sent.category);
    expect(server.editCategory('Postres', { name: 'Dolços' })).toBe(false);
  });
});
