import { z } from 'zod';

/**
 * A hotfix reaches every open page by itself, with no reload by hand (the user, 5 Dec 2026: "ALL phones must get the
 * update as soon as possible, even if the players dont refresh the screen"). Each build has an id, a hash of its
 * index.html, which names every first-load file by its content hash (vite.config.ts › buildVersion). A page has its
 * own in `<meta name="comandes-build">` and asks `/version.json` for the deployed one: a different id means a newer
 * deploy (or a rollback), and the page reloads at its next safe moment (lib/updater.ts). These are the rules, pure, so
 * they're tested.
 */

/** `/version.json`: the deployed build, and the files a page needs to open it, fetched before it reloads. */
const Deployed = z.object({
  build: z.string().regex(/^[\w-]{1,64}$/u),
  files: z.array(z.string().regex(/^\/assets\/[\w.-]+$/u)).max(20),
});
export type Deployed = z.output<typeof Deployed>;

/** The deployed build when it isn't the page's own. Never without a build of its own: `vite` in development. */
export function buildToLoad(own: string | undefined, body: unknown): Deployed | undefined {
  if (own === undefined) return undefined;
  const deployed = Deployed.safeParse(body);
  return deployed.success && deployed.data.build !== own ? deployed.data : undefined;
}

/**
 * One update reload a minute at most. A page that reloads into the old build (an edge still on it, while a deploy
 * spreads) doesn't loop: it waits for its next check, and the next reload for this gap.
 */
export const RELOAD_GAP_MS = 60_000;

export function mayReload(lastReloadAt: number | undefined, nowMs: number): boolean {
  // A clock set back counts as long ago.
  return lastReloadAt === undefined || nowMs - lastReloadAt >= RELOAD_GAP_MS || nowMs < lastReloadAt;
}

/** How the page is doing, the moment a reload in place is considered. */
export interface Moment {
  /** A page says not now (`holdUpdatesWhile`): a payment going on, «Confirmant el pagament…». */
  readonly held: boolean;
  /** Changes on their way to the API: an order, a cancel. A reload would lose their answer. */
  readonly mutations: number;
  /** Open sheets: a pick not in the cart yet, or a table being chosen. */
  readonly sheets: number;
  /** A text field (or Stripe's card form, in its frame) has the focus. */
  readonly typing: boolean;
  /** Since the last tap, key or scroll. */
  readonly idleMs: number;
  /** Offline, the reload would open the copy the service worker kept: the old build. */
  readonly online: boolean;
}

/** A tap starts something (a link, a button): a reload never takes its place. */
export const IDLE_MS = 3_000;

/** A reload in place (the page stays, with its URL): nothing in flight, nothing half typed or picked. */
export function safeToReload(moment: Moment): boolean {
  const { held, mutations, sheets, typing, idleMs, online } = moment;
  return !held && mutations === 0 && sheets === 0 && !typing && idleMs >= IDLE_MS && online;
}

/** The element with the focus takes typing: a text field, a select, an editable, or a frame (Stripe's card form). */
export function typingIn(element: Element | null): boolean {
  return (
    element?.matches(
      'input:not([type=button],[type=checkbox],[type=radio],[type=submit],[type=reset],[type=range],[type=color],[type=file],[type=image]),textarea,select,iframe',
    ) === true ||
    (element instanceof HTMLElement && element.isContentEditable)
  );
}

/** A page that's shown checks every 5 minutes. */
export const CHECK_EVERY_MS = 5 * 60_000;

/**
 * Up to 30 s more, at random: a deploy drops every stream at once, and hundreds of phones mustn't ask in the same
 * second. 1 s in `vite --mode mock`, so its tests don't wait.
 */
export const JITTER_MS = import.meta.env.MODE === 'mock' ? 1_000 : 30_000;

export function jittered(baseMs: number, random = Math.random()): number {
  return baseMs + Math.round(random * JITTER_MS);
}

/** What a page keeps in sessionStorage across its update reload. */
const Reload = z.object({
  at: z.number(),
  /** The build it reloaded for: arriving on it says «Actualitzat». */
  build: z.string().exactOptional(),
  /** The scroll to give the page back. */
  y: z.number().exactOptional(),
  /** What the page asked to keep (`keepForUpdate`), by name: the cart's form. Not `z.record`, a bundle of its own. */
  kept: z.looseObject({}).exactOptional(),
});
export type Reload = z.output<typeof Reload>;

export function readReload(text: string | null): Reload | undefined {
  if (text === null) return undefined;
  try {
    const parsed = Reload.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
