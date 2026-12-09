import { isTableId, isToken, type PayToken, SITE_PAGE_SLUGS, type SitePageSlug, type TableId } from '@comandes/domain';

/**
 * The app's URLs. `/:event` is the event's slug, so the table QRs (`/quina-2026/t/k7m2q`) and the pay QRs work
 * without anything else in the link. Pure, so the matching is tested.
 */

export const LEGAL_PAGES = ['qui-ven', 'privadesa', 'galetes'] as const;
export type LegalPage = (typeof LEGAL_PAGES)[number];

/**
 * The legal pages that belong to no event (`/privadesa`): the sale terms for every event (`/condicions`, linked from
 * the front page), and the privacy policy the app stores link to, for members and customers alike. The domain keeps
 * the list, and the API refuses these names as event slugs (`RESERVED_EVENT_SLUGS`).
 */
export const SITE_PAGES = SITE_PAGE_SLUGS;
export type SitePage = SitePageSlug;

export const SITE_PAGE_TITLES: Readonly<Record<SitePage, string>> = {
  condicions: 'Condicions de venda',
  privadesa: 'Privadesa',
  'avis-legal': 'Avís legal',
  galetes: 'Galetes',
};

export type Route =
  | { readonly name: 'root' }
  | { readonly name: 'table'; readonly slug: string; readonly tableId: TableId }
  | { readonly name: 'home'; readonly slug: string }
  | { readonly name: 'menu'; readonly slug: string }
  | { readonly name: 'cart'; readonly slug: string }
  | { readonly name: 'order'; readonly slug: string; readonly orderId: string }
  | { readonly name: 'pay'; readonly slug: string; readonly payToken: PayToken }
  | { readonly name: 'board'; readonly slug: string }
  | { readonly name: 'legal'; readonly slug: string; readonly page: LegalPage }
  | { readonly name: 'site'; readonly page: SitePage }
  | { readonly name: 'notFound' };

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

function isLegalPage(value: string): value is LegalPage {
  return (LEGAL_PAGES as readonly string[]).includes(value);
}

function isSitePage(value: string): value is SitePage {
  return (SITE_PAGES as readonly string[]).includes(value);
}

export function matchRoute(pathname: string): Route {
  const parts = pathname
    .split('/')
    .filter((part) => part !== '')
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });
  const [slug, section, arg, ...rest] = parts;
  if (slug === undefined) return { name: 'root' };
  if (section === undefined && isSitePage(slug)) return { name: 'site', page: slug };
  if (!SLUG.test(slug) || rest.length > 0) return { name: 'notFound' };
  if (section === undefined) return { name: 'home', slug };
  if (arg === undefined) {
    if (section === 'menu') return { name: 'menu', slug };
    if (section === 'cistella') return { name: 'cart', slug };
    if (section === 'llestes') return { name: 'board', slug };
    if (isLegalPage(section)) return { name: 'legal', slug, page: section };
    return { name: 'notFound' };
  }
  if (section === 't') {
    const tableId = arg.toLowerCase();
    return isTableId(tableId) ? { name: 'table', slug, tableId } : { name: 'notFound' };
  }
  if (section === 'comanda' && /^ord_[0-9a-z]+$/u.test(arg)) return { name: 'order', slug, orderId: arg };
  if (section === 'pagar' && isToken('pay', arg)) return { name: 'pay', slug, payToken: arg };
  return { name: 'notFound' };
}

export const paths = {
  home: (slug: string) => `/${slug}`,
  menu: (slug: string) => `/${slug}/menu`,
  cart: (slug: string) => `/${slug}/cistella`,
  order: (slug: string, orderId: string) => `/${slug}/comanda/${orderId}`,
  board: (slug: string) => `/${slug}/llestes`,
  legal: (slug: string, page: LegalPage) => `/${slug}/${page}`,
  site: (page: SitePage) => `/${page}`,
};
