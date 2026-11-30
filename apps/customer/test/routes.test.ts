import { describe, expect, it } from 'vitest';

import { matchRoute } from '../src/lib/routes.ts';

describe('the URLs', () => {
  it('reads every page of an event', () => {
    expect(matchRoute('/')).toEqual({ name: 'root' });
    expect(matchRoute('/quina-2026')).toEqual({ name: 'home', slug: 'quina-2026' });
    expect(matchRoute('/quina-2026/t/K7M2Q')).toEqual({ name: 'table', slug: 'quina-2026', tableId: 'k7m2q' });
    expect(matchRoute('/quina-2026/menu')).toEqual({ name: 'menu', slug: 'quina-2026' });
    expect(matchRoute('/quina-2026/cistella')).toEqual({ name: 'cart', slug: 'quina-2026' });
    expect(matchRoute('/quina-2026/llestes')).toEqual({ name: 'board', slug: 'quina-2026' });
    expect(matchRoute('/quina-2026/privadesa')).toEqual({ name: 'legal', slug: 'quina-2026', page: 'privadesa' });
    expect(matchRoute('/quina-2026/comanda/ord_01abc')).toEqual({
      name: 'order',
      slug: 'quina-2026',
      orderId: 'ord_01abc',
    });
    const token = `ptk_${'a'.repeat(32)}`;
    expect(matchRoute(`/quina-2026/pagar/${token}`)).toEqual({ name: 'pay', slug: 'quina-2026', payToken: token });
  });

  it("refuses what isn't one", () => {
    expect(matchRoute('/quina-2026/t/ilou0')).toEqual({ name: 'notFound' });
    expect(matchRoute('/Quina!')).toEqual({ name: 'notFound' });
    expect(matchRoute('/quina-2026/pagar/nope')).toEqual({ name: 'notFound' });
    expect(matchRoute('/quina-2026/menu/extra/more')).toEqual({ name: 'notFound' });
  });
});
