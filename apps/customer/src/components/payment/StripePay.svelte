<script lang="ts">
  import type {
    Appearance,
    Stripe,
    StripeElements,
    StripeElementsOptionsMode,
    StripeExpressCheckoutElement,
    StripePaymentElement,
  } from '@stripe/stripe-js';
  import { loadStripe } from '@stripe/stripe-js/pure';
  import { onDestroy, onMount } from 'svelte';
  import { slide } from 'svelte/transition';

  import { logFailure, stripeErrorMessage } from '../../lib/errors.ts';
  import { bodyFontUrl } from '../../lib/fonts.ts';
  import { holdUpdatesWhile } from '../../lib/updater.ts';

  /**
   * Paying on the phone with Stripe.js, in the deferred-intent flow (api.md › Paying from the customer's phone):
   * the Express Checkout Element (Apple Pay, Google Pay) on top, then the Payment Element (a card form), both mounted
   * with the amount shown before any PaymentIntent exists. The order is placed only when the customer confirms, then
   * `confirmPayment` runs with its client secret, on this page (no redirect for cards and wallets).
   *
   * The two use separate Elements groups, so a wallet payment never waits on an empty card form's validation.
   * Stripe.js loads only here: the first visit downloads it when the checkout opens.
   */
  interface Props {
    publishableKey: string;
    /** The PaymentIntents' capture method (`PublicEvent.stripe`): Elements must match it, or confirming fails. */
    captureMethod: 'automatic' | 'automatic_async' | 'manual';
    /**
     * The PaymentIntents' Payment Method Configuration (`PublicEvent.stripe`): card, Apple Pay and Google Pay only.
     * Elements must use the same one, or confirming fails.
     */
    paymentMethodConfiguration: string;
    amountCents: number;
    /** Ordering isn't possible now (paused, a problem in the cart): the buttons do nothing. */
    disabled: boolean;
    /** Places the order (or reuses the pending one) and returns its client secret, or `undefined` if it failed. */
    createIntent: () => Promise<string | undefined>;
    /** Where a redirect-based method comes back to (the order page). Cards and wallets never leave the page. */
    returnUrl: () => string;
    onPaid: () => void;
    onError: (message: string) => void;
    onBusy: (busy: boolean) => void;
    sellerName: string;
  }

  const {
    publishableKey,
    captureMethod,
    paymentMethodConfiguration,
    amountCents,
    disabled,
    createIntent,
    returnUrl,
    onPaid,
    onError,
    onBusy,
    sellerName,
  }: Props = $props();

  let expressTarget: HTMLDivElement | undefined = $state();
  let cardTarget: HTMLDivElement | undefined = $state();
  let walletsShown = $state(false);
  let loaded = $state(false);
  let failed = $state(false);

  let stripe: Stripe | null = null;
  let expressElements: StripeElements | undefined = $state.raw();
  let cardElements: StripeElements | undefined = $state.raw();
  let express: StripeExpressCheckoutElement | undefined;
  let card: StripePaymentElement | undefined;
  /** Apple Pay's or Google Pay's sheet is open over the page: no update reload in place (lib/updater.ts). */
  let walletOpen = false;
  holdUpdatesWhile(() => walletOpen);
  const darkQuery = matchMedia('(prefers-color-scheme: dark)');

  /** `#rrggbb` colours mixed in sRGB, `weight` of the first (CSS `color-mix`, which Stripe's frames don't take). */
  function mix(first: string, second: string, weight: number): string {
    if (!/^#[\da-f]{6}$/iu.test(first) || !/^#[\da-f]{6}$/iu.test(second)) return first;
    const channels = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
    const a = channels(first);
    const b = channels(second);
    return `#${a
      .map((value, i) =>
        Math.round(value * weight + (b[i] ?? 0) * (1 - weight))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')}`;
  }

  /** Stripe's frames can't read our CSS, so the theme's tokens are read off the page and handed over. */
  function appearance(): Appearance {
    const css = getComputedStyle(document.documentElement);
    const token = (name: string) => css.getPropertyValue(name).trim();
    // The same 3:1 edge as our own fields (app.css › .field).
    const fieldBorder = mix(token('--text-3'), token('--line'), 0.75);
    const cardRadius = Number.parseFloat(token('--radius-card'));
    return {
      theme: darkQuery.matches ? 'night' : 'stripe',
      variables: {
        colorPrimary: token('--primary'),
        colorBackground: token('--surface-2'),
        colorText: token('--text'),
        colorTextSecondary: token('--text-2'),
        colorTextPlaceholder: token('--text-3'),
        colorDanger: token('--bad-text'),
        fontFamily: 'Nunito, system-ui, sans-serif',
        fontSizeBase: '16px',
        fontWeightNormal: '600',
        // The fields' radius (--radius-field): the card radius less 10, as a plain length.
        borderRadius: `${String(Number.isNaN(cardRadius) ? 16 : Math.max(0, cardRadius - 10))}px`,
        spacingUnit: '4px',
      },
      rules: {
        '.Input': { border: `2px solid ${fieldBorder}`, boxShadow: 'none' },
        '.Input:focus': { borderColor: token('--focus'), boxShadow: 'none' },
        '.Label': { fontWeight: '800' },
        '.Tab': { border: `2px solid ${fieldBorder}`, boxShadow: 'none' },
      },
    };
  }

  function options(): StripeElementsOptionsMode {
    return {
      mode: 'payment',
      amount: amountCents,
      currency: 'eur',
      captureMethod,
      paymentMethodConfiguration,
      appearance: appearance(),
      fonts: [{ family: 'Nunito', src: `url(${bodyFontUrl()})`, weight: '600 800' }],
    };
  }

  async function confirm(elements: StripeElements): Promise<boolean> {
    if (stripe === null) return false;
    const secret = await createIntent();
    if (secret === undefined) return false;
    const { error } = await stripe.confirmPayment({
      elements,
      clientSecret: secret,
      confirmParams: { return_url: returnUrl() },
      redirect: 'if_required',
    });
    if (error !== undefined) {
      // Stripe's `message` is English (or Spanish): it goes to the console, and the page says it in Catalan by code.
      logFailure('Stripe', `${error.type} ${error.code ?? ''} ${error.decline_code ?? ''}: ${error.message ?? ''}`);
      onError(stripeErrorMessage(error));
      return false;
    }
    onPaid();
    return true;
  }

  /** The order button: checks the card form, places the order and confirms the card. */
  export async function pay(): Promise<void> {
    if (disabled || cardElements === undefined) return;
    const elements = cardElements;
    const { error } = await elements.submit();
    // The card form shows what's missing itself.
    if (error !== undefined) return;
    onBusy(true);
    try {
      await confirm(elements);
    } finally {
      onBusy(false);
    }
  }

  onMount(() => {
    // An object, so the async loader sees the cleanup's write (a plain `let` reads as always false to the linter).
    const mounted = { cancelled: false };
    void (async () => {
      try {
        stripe = await loadStripe(publishableKey, { locale: 'auto' });
      } catch {
        stripe = null;
      }
      if (mounted.cancelled) return;
      if (stripe === null || expressTarget === undefined || cardTarget === undefined) {
        failed = true;
        return;
      }
      expressElements = stripe.elements(options());
      cardElements = stripe.elements(options());

      express = expressElements.create('expressCheckout', {
        buttonHeight: 55,
        buttonType: { applePay: 'order', googlePay: 'order' },
        buttonTheme: {
          applePay: darkQuery.matches ? 'white' : 'black',
          googlePay: darkQuery.matches ? 'white' : 'black',
        },
        // `always`, not `auto`: with `auto` Stripe shows a wallet only when the browser says a card is ready, and
        // Chrome often says no (its «Allow sites to check if you have payment methods saved» setting, cards kept in
        // Google Wallet but not in Chrome), so Google Pay hid for the user on 4 Dec although Stripe offers it here.
        // With `always` the button shows wherever the wallet works, and its own sheet picks or adds the card.
        paymentMethods: {
          applePay: 'always',
          googlePay: 'always',
          link: 'never',
          paypal: 'never',
          amazonPay: 'never',
          klarna: 'never',
        },
        // Stacked, one wallet per row. Not with `overflow: 'never'`: together with `maxRows` the element never got
        // ready and showed no button at all (found on 4 Dec, Stripe.js v3); two rows hold both wallets anyway.
        layout: { maxColumns: 1, maxRows: 2 },
        business: { name: sellerName },
      });
      express.on('ready', ({ availablePaymentMethods }) => {
        walletsShown = availablePaymentMethods !== undefined && Object.values(availablePaymentMethods).some(Boolean);
        loaded = true;
      });
      express.on('click', (event) => {
        if (disabled) {
          event.reject();
          return;
        }
        walletOpen = true;
        event.resolve();
      });
      express.on('cancel', () => {
        walletOpen = false;
      });
      express.on('confirm', (event) => {
        const elements = expressElements;
        if (elements === undefined) return;
        void (async () => {
          const { error } = await elements.submit();
          if (error !== undefined) {
            event.paymentFailed({ reason: 'fail' });
            return;
          }
          onBusy(true);
          try {
            if (!(await confirm(elements))) event.paymentFailed({ reason: 'fail' });
          } finally {
            walletOpen = false;
            onBusy(false);
          }
        })();
      });
      express.mount(expressTarget);

      card = cardElements.create('payment', {
        layout: { type: 'tabs' },
        wallets: { applePay: 'never', googlePay: 'never' },
        business: { name: sellerName },
      });
      card.on('ready', () => {
        loaded = true;
      });
      card.mount(cardTarget);
    })();

    const onTheme = () => {
      void expressElements?.update({ appearance: appearance() });
      void cardElements?.update({ appearance: appearance() });
    };
    darkQuery.addEventListener('change', onTheme);
    return () => {
      mounted.cancelled = true;
      darkQuery.removeEventListener('change', onTheme);
    };
  });

  // The amount follows the cart, so the wallet sheet shows the right total.
  $effect(() => {
    const amount = amountCents;
    if (amount <= 0) return;
    void expressElements?.update({ amount });
    void cardElements?.update({ amount });
  });

  onDestroy(() => {
    express?.destroy();
    card?.destroy();
  });
</script>

<!-- Stripe titles its frames in English: the groups give each one a Catalan name. -->
<div class="pay" role="group" aria-label="Pagament" aria-busy={!loaded}>
  <div bind:this={expressTarget} class="express" role="group" aria-label="Apple Pay o Google Pay"></div>
  {#if walletsShown}
    <div class="or" aria-hidden="true" transition:slide><span></span>o amb targeta<span></span></div>
  {/if}
  <div class="card form">
    <div bind:this={cardTarget} role="group" aria-label="Targeta"></div>
    {#if !loaded && !failed}<span class="sub">Carregant el formulari de pagament…</span>{/if}
    {#if failed}<span class="sub bad">
        No s'ha pogut carregar el pagament. Revisa la connexió i torna-ho a provar.
      </span>{/if}
    <span class="sub tiny">El pagament el fa Stripe. No guardem la targeta.</span>
  </div>
</div>

<style>
  .pay {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .express:empty {
    display: none;
  }

  .or {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 2px 0;
    color: var(--text-2);
    font-size: 0.8125rem;
    font-weight: 800;
  }

  .or span {
    flex: 1;
    height: 2px;
    border-radius: 1px;
    background: var(--line);
  }

  .form {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px;
  }

  .tiny {
    font-size: 0.75rem;
  }

  .bad {
    color: var(--bad-text);
  }
</style>
