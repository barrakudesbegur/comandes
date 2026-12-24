import { type Cents, formatEur } from '@comandes/domain';
import { themeCss } from '@comandes/theme/css';

import { getOrganization } from '../../db/organization.ts';
import { config } from '../../env.ts';
import { redsysGateway } from '../../features/payments/gateway.ts';
import { queryRoom } from '../../room/stub.ts';
import type { FormInput } from './form.ts';
import { findRedsysRef, markCheckOpened, markOpened, type RedsysRef } from './refs.ts';

/**
 * `GET /v1/redsys/pay/{ref}`: comandes' page that opens Redsys's (ADR 0017). Redsys's page opens only from a form POST
 * (a GET is refused, `SIS0114`), while every client follows `PaymentRedirect.url`: this page signs the try's form and
 * posts it at once. For that instant the customer sees what the cart's busy state showed: the lock, «Obrint la pàgina
 * del banc…» and the amount, with «Continuar al banc» appearing after 2.5 s in case the post stalls.
 *
 * Under the amount it names who sells (`GET /organization`: name, NIF, address, phone), as Redsys asks a merchant's site
 * to show during payment. Without the organization, the page goes on without the line.
 *
 * It posts a try's form once, while the try is still current. Opened again (Back from Redsys's page, a reload), after
 * the try expired or was superseded by a newer one, or with Redsys off, it sends the customer to the return
 * (`…/return/{ref}/back`), which asks Redsys and lands on the order: Redsys refuses an order number twice (`SIS0051`),
 * so a second post could only fail on Redsys's own page.
 */

/** The page's one script: post the form; back from the back/forward cache, go to the order instead. */
const SCRIPT =
  "const f=document.getElementById('pay');const back=f.dataset.back;" +
  "const nav=performance.getEntriesByType('navigation')[0];" +
  "if(nav&&nav.type==='back_forward'){location.replace(back)}else{f.submit()}" +
  "addEventListener('pageshow',(e)=>{if(e.persisted)location.replace(back)});";

const STYLE = `${themeCss({ displayFamily: 'system-ui', bodyFamily: 'system-ui' })}
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px;
  background: var(--bg); color: var(--text); font-family: var(--font-body); text-align: center; }
main { display: flex; flex-direction: column; align-items: center; gap: 14px; max-width: 24rem; }
.icon { display: flex; align-items: center; justify-content: center; width: 104px; height: 104px; border-radius: 50%;
  background: var(--surface); box-shadow: var(--shadow); color: var(--primary); }
h1 { margin: 0; font-family: var(--font-display); font-size: 1.875rem; font-weight: 800; line-height: 1.1; }
p { margin: 0; color: var(--text-2); font-size: 1.125rem; }
.seller { font-size: 0.875rem; font-weight: 600; overflow-wrap: anywhere; }
button { min-height: var(--primary-button); min-width: 12rem; margin-top: 12px; padding: 0 22px; border: 0;
  border-radius: var(--radius-pill); background: var(--primary); box-shadow: var(--shadow); color: var(--on-primary);
  font: inherit; font-weight: 700; font-size: 1.0625rem; opacity: 0; animation: appear 200ms ease-out 2.5s forwards; }
button:focus-visible { outline: 3px solid var(--focus); outline-offset: 3px; }
@keyframes appear { to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { button { animation-duration: 0s; } }`;

async function sha256Base64(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  let binary = '';
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * The page's policy: nothing loads, the one script runs by its hash.
 * - No `form-action`, on purpose: Chrome applies it to the redirects after the POST too, and Redsys's page may hand
 *   over to Bizum's or a wallet's. The page carries nothing but its own server-made form.
 */
export async function payPageCsp(): Promise<string> {
  return (
    `default-src 'none'; script-src 'sha256-${await sha256Base64(SCRIPT)}'; style-src 'unsafe-inline'; ` +
    "img-src data:; frame-ancestors 'none'; base-uri 'none'"
  );
}

function attribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** Who sells, as the organization has it. */
export interface PayPageSeller {
  readonly name: string;
  readonly taxId: string;
  readonly address: string;
  readonly phone?: string | undefined;
}

/** «Ven: name · NIF … · address · phone», escaped. */
function sellerLine(seller: PayPageSeller): string {
  const parts = [
    seller.name,
    `NIF ${seller.taxId}`,
    seller.address,
    ...(seller.phone === undefined ? [] : [seller.phone]),
  ];
  return `<p class="seller">Ven: ${parts.map(attribute).join(' · ')}</p>`;
}

/** A form the page posts at once: Redsys's, or a customer's bank's for its check. */
export interface PostedForm {
  readonly action: string;
  readonly fields: Readonly<Record<string, string>>;
}

/** The page's HTML, for a form, the amount and who sells. */
export function payPageHtml(
  form: PostedForm,
  amountCents: Cents,
  backUrl: string,
  seller: PayPageSeller | undefined,
  heading = 'Obrint la pàgina del banc…',
): string {
  const amount = formatEur(amountCents);
  const fields = Object.entries(form.fields)
    .map(([name, value]) => `<input type="hidden" name="${name}" value="${attribute(value)}" />`)
    .join('');
  return `<!doctype html>
<html lang="ca">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <title>Banc Sabadell</title>
    <style>${STYLE}</style>
    <noscript><style>button { opacity: 1; animation: none; }</style></noscript>
  </head>
  <body>
    <main>
      <span class="icon" aria-hidden="true">
        <svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M6.5 11h11a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 18.5v-6A1.5 1.5 0 0 1 6.5 11z" />
          <path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
        </svg>
      </span>
      <h1>${attribute(heading)}</h1>
      <p>${amount}</p>
      ${seller === undefined ? '' : sellerLine(seller)}
      <form id="pay" method="post" action="${attribute(form.action)}" data-back="${attribute(backUrl)}">
        ${fields}
        <button type="submit">Continuar al banc</button>
      </form>
    </main>
    <script>${SCRIPT}</script>
  </body>
</html>`;
}

function redirect(location: string): Response {
  return new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store' } });
}

/** Where the page sends the customer instead of posting again: the return, which asks Redsys. */
export function backUrl(publicOrigin: string, ref: string): string {
  return `${publicOrigin}/v1/redsys/return/${ref}/back`;
}

/**
 * Whether the try is still the one to pay (`payments.redsysTryCurrent`): a page left open in an old tab mustn't post a
 * try a newer one superseded. A challenge needs the same saved card. Ordinary payments can proceed on a lookup
 * error because a superseded try paid still counts, and anything beyond what's owed is refunded (`overpaid`).
 */
async function currentAttempt(env: Env, found: RedsysRef) {
  try {
    return await queryRoom(
      env,
      found.eventId,
      'payments.redsysTryCurrent',
      {
        orderId: found.orderId,
        paymentId: found.paymentId,
        redsysOrder: found.redsysOrder,
        ...(found.card?.kind === 'use' ? { savedAt: found.card.savedAt } : {}),
      },
      { kind: 'system' },
    );
  } catch (error) {
    console.warn('Couldn’t ask the room whether a Redsys try is current', { ref: found.ref, error });
    return { current: true, card: undefined };
  }
}

/** A Bizum try's part of the form: Redsys's page straight on Bizum, with the mobile, or the backup's id. */
function bizumForm(found: RedsysRef): Pick<FormInput, 'bizum'> {
  if (found.bizum === 'page') return { bizum: found.bizumPhone === undefined ? {} : { phone: found.bizumPhone } };
  if (found.bizum === 'request') return { bizum: found.bizumIdOper === undefined ? {} : { idOper: found.bizumIdOper } };
  return {};
}

export async function redsysPayPageRoute(env: Env, ref: string): Promise<Response> {
  const cfg = config(env);
  const found = await findRedsysRef(env.DB, cfg.sessionPepper, ref);
  if (found === undefined) return redirect(cfg.publicOrigin);
  const back = backUrl(cfg.publicOrigin, ref);
  const gateway = redsysGateway(env, cfg);
  const now = new Date();
  if (gateway === undefined || Date.parse(found.expiresAt) <= now.getTime()) return redirect(back);
  // A request to pay posts nothing, unless Bizum asked to back it up: then its page confirms it, same order number.
  if (found.bizum === 'request' && found.bizumIdOper === undefined) return redirect(back);
  if (found.check !== undefined) return checkPage(env, found, back, now);
  if (found.openedAt !== undefined) return redirect(back);
  const attempt = await currentAttempt(env, found);
  if (!attempt.current || (found.card?.kind === 'use' && attempt.card === undefined)) return redirect(back);
  const card = found.card?.kind === 'save' ? found.card : attempt.card;
  // Who sells, for the line under the amount: the page goes on without it if it can't be read.
  const seller = await getOrganization(env.DB).catch((error: unknown) => {
    console.warn('Couldn’t read the organization for Redsys’s page', { ref: found.ref, error });
    return undefined;
  });
  // Signed first: a failure here mustn't use up the try's one open.
  const form = await gateway.form({
    order: found.redsysOrder,
    amountCents: found.amountCents,
    description: found.description,
    merchantData: found.paymentId,
    urlOk: `${cfg.publicOrigin}/v1/redsys/return/${ref}/ok`,
    urlKo: `${cfg.publicOrigin}/v1/redsys/return/${ref}/ko`,
    merchantUrl: `${cfg.publicOrigin}/v1/redsys/notifications`,
    ...bizumForm(found),
    ...(card === undefined ? {} : { card }),
  });
  if (!(await markOpened(env.DB, ref, now.toISOString()))) return redirect(back);
  const heading = found.bizum === undefined ? undefined : 'Obrint Bizum…';
  return page(payPageHtml(form, found.amountCents, back, seller, heading));
}

async function page(html: string): Promise<Response> {
  return new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': await payPageCsp(),
      // Redsys sees comandes' origin, the website on the contract; nothing more.
      'referrer-policy': 'strict-origin',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
    },
  });
}

/**
 * The customer's bank's check of a card typed in our own form (ADR 0021): the page posts them to their bank's screen
 * (`creq`), once. The bank posts its answer to `/v1/redsys/check/{ref}`. Opened again, or for a payment that's no longer
 * the order's, it goes back to the order: nothing has been charged.
 */
async function checkPage(env: Env, found: RedsysRef, back: string, now: Date): Promise<Response> {
  const { check } = found;
  if (check === undefined || found.checkOpenedAt !== undefined) return redirect(back);
  const attempt = await currentAttempt(env, found);
  if (!attempt.current) return redirect(back);
  if (!(await markCheckOpened(env.DB, found.ref, now.toISOString()))) return redirect(back);
  const form = { action: check.acsUrl, fields: { creq: check.creq } };
  return page(payPageHtml(form, found.amountCents, back, undefined, 'Obrint el teu banc…'));
}
