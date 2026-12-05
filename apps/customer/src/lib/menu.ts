import type { Category, Menu } from './api/index.ts';

/** The menu with a category as `menu.category_updated` sent it, by id: its icon and name change live. */
export function withCategory(menu: Menu, category: Category): Menu {
  return { ...menu, categories: menu.categories.map((held) => (held.id === category.id ? category : held)) };
}
