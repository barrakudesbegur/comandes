import { onMount } from 'svelte';

import { inFlight } from './api/http.ts';
import { layers, toast } from './toasts.svelte.ts';
import {
  buildToLoad,
  CHECK_EVERY_MS,
  jittered,
  mayReload,
  type Reload,
  readReload,
  safeToReload,
  typingIn,
} from './version.ts';

/**
 * Reloads an open page into a newer deploy by itself, with no prompt (lib/version.ts says why, and has the rules).
 *
 * When it asks `/version.json`: when a stream comes back after a drop (a deploy restarts the Durable Objects, so every
 * stream drops at once), when a lazy chunk fails to load (the old build's files are gone), when the page is shown
 * again, and every 5 minutes while it's shown. Jitter spreads the first and the last over 30 s; the others come at each
 * phone's own moment.
 *
 * When it reloads, once the new build's files have loaded (an edge still on the old version would answer 404, and the
 * reload would open a blank page):
 * - on the next page change (a link, Back): the router reloads into the new page instead. Only API changes on their
 *   way hold it, or being offline (the reload would open the service worker's copy of the old build);
 * - in place, as soon as nothing is going on: online, nothing on its way to the API, no sheet open, no text field with
 *   the focus, no tap in the last 3 s, and no page holding it (`holdUpdatesWhile`: a payment going on, «Confirmant el
 *   pagament…»). It keeps the URL, the scroll, and what the page asked to keep (`keepForUpdate`: the cart's form). The
 *   cart, the customer token and the checkout are on the phone already (storage.ts, checkout.ts).
 * After it, a short «Actualitzat».
 */

const STORE = 'comandes:update';
/** A shown page asks at most once in this long. */
const MIN_CHECK_GAP_MS = 10_000;
/** A check that failed (offline, or the new files not everywhere yet) tries again in about this long. */
const RETRY_MS = 30_000;

/** The page's own build: `undefined` in `vite` (development), which never reloads. */
let own: string | undefined;
/** A newer deployed build whose files have loaded: the page reloads into it at its next safe moment. */
let target: string | undefined;
let lastReloadAt: number | undefined;
let lastCheckAt = 0;
let lastInputAt = 0;
let reloading = false;
let checkTimer: ReturnType<typeof setTimeout> | undefined;
let checkDue = 0;
let waitTimer: ReturnType<typeof setTimeout> | undefined;
const holds = new Set<() => boolean>();
const keepers = new Map<string, () => unknown>();
const kept = new Map<string, unknown>();

/** While the component is on screen, `holding()` returning true keeps the page from reloading in place. */
export function holdUpdatesWhile(holding: () => boolean): void {
  onMount(() => {
    holds.add(holding);
    return () => holds.delete(holding);
  });
}

/** While the component is on screen, a reload in place keeps `value()` for it, as `takeKept(name)`. */
export function keepForUpdate(name: string, value: () => unknown): void {
  onMount(() => {
    keepers.set(name, value);
    return () => keepers.delete(name);
  });
}

/** What the page kept under `name` before its update reload, once. Unchecked: parse it. */
export function takeKept(name: string): unknown {
  const value = kept.get(name);
  kept.delete(name);
  return value;
}

/** A stream came back after a drop. */
export function streamReconnected(): void {
  schedule(jittered(0));
}

/**
 * A page change (a link, Back), already in history: `true` when it reloads into the new page instead, at `y` (Back's
 * scroll).
 */
export function reloadOnPageChange(y: number): boolean {
  if (target === undefined || inFlight.mutations > 0 || !navigator.onLine || !mayReload(lastReloadAt, Date.now())) {
    return false;
  }
  reload(target, y, false);
  return true;
}

function schedule(delayMs: number): void {
  if (own === undefined || reloading) return;
  const due = Date.now() + delayMs;
  if (checkTimer !== undefined && checkDue <= due) return;
  clearTimeout(checkTimer);
  checkDue = due;
  checkTimer = setTimeout(() => {
    checkTimer = undefined;
    void check();
  }, delayMs);
}

async function check(): Promise<void> {
  if (document.visibilityState === 'visible') schedule(jittered(CHECK_EVERY_MS));
  if (Date.now() - lastCheckAt < MIN_CHECK_GAP_MS) return;
  lastCheckAt = Date.now();
  try {
    const response = await fetch('/version.json', { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    // Anything but the file (a deploy from before it, an error page) reads as no news, until the next check.
    const body: unknown = response.ok ? await response.json().catch(() => undefined) : undefined;
    const deployed = buildToLoad(own, body);
    // A rollback to the page's own build, or another one since: the one waiting is off.
    if (deployed?.build !== target) target = undefined;
    if (deployed === undefined || deployed.build === target) return;
    const loaded = await Promise.all(deployed.files.map(async (file) => (await fetch(file)).ok));
    if (loaded.includes(false)) throw new Error('Not there yet');
    target = deployed.build;
    reloadWhenSafe();
  } catch {
    schedule(jittered(RETRY_MS));
  }
}

function reloadWhenSafe(): void {
  clearTimeout(waitTimer);
  if (target === undefined || reloading) return;
  const now = Date.now();
  const safe = safeToReload({
    held: [...holds].some((holding) => holding()),
    mutations: inFlight.mutations,
    sheets: layers.sheets,
    typing: typingIn(document.activeElement),
    idleMs: now - lastInputAt,
    online: navigator.onLine,
  });
  if (safe && mayReload(lastReloadAt, now)) reload(target, window.scrollY, true);
  else waitTimer = setTimeout(reloadWhenSafe, 1_000);
}

function reload(build: string, y: number, keep: boolean): void {
  reloading = true;
  const pages = keep ? { kept: Object.fromEntries([...keepers].map(([name, value]) => [name, value()])) } : {};
  store({ at: Date.now(), build, y, ...pages });
  location.reload();
}

function store(record: object): void {
  try {
    sessionStorage.setItem(STORE, JSON.stringify(record));
  } catch {
    // No sessionStorage: no «Actualitzat», and no minute's wait before another update reload (which needs a check).
  }
}

/** Before the app mounts: its pages read what was kept as they start. The scroll and «Actualitzat» come after. */
export function startUpdates(): void {
  own = document.querySelector<HTMLMetaElement>('meta[name="comandes-build"]')?.content;
  let record: Reload | undefined;
  try {
    record = readReload(sessionStorage.getItem(STORE));
  } catch {
    // No sessionStorage: nothing was kept.
  }
  if (record !== undefined) {
    const { at, build, y = 0 } = record;
    lastReloadAt = at;
    for (const [name, value] of Object.entries(record.kept ?? {})) kept.set(name, value);
    store({ at });
    requestAnimationFrame(() => {
      if (y > 0) window.scrollTo({ top: y, behavior: 'instant' });
      if (build !== undefined && build === own) toast('Actualitzat');
    });
  }
  if (own === undefined) return;

  for (const type of ['pointerdown', 'keydown', 'scroll']) {
    window.addEventListener(
      type,
      () => {
        lastInputAt = Date.now();
      },
      { capture: true, passive: true },
    );
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') schedule(0);
    else {
      clearTimeout(checkTimer);
      checkTimer = undefined;
    }
  });
  window.addEventListener('vite:preloadError', () => {
    schedule(0);
  });
  schedule(jittered(CHECK_EVERY_MS));
}
