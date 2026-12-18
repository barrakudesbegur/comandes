<script lang="ts">
  import { type Component, untrack } from 'svelte';

  import LoadFailed from './components/LoadFailed.svelte';
  import OfflineBanner from './components/OfflineBanner.svelte';
  import PageShown from './components/PageShown.svelte';
  import Toasts from './components/Toasts.svelte';
  import { cart } from './lib/cart.svelte.ts';
  import { checkoutOutcome, readCheckout, writeCheckout } from './lib/checkout.ts';
  import { customer } from './lib/customer.svelte.ts';
  import { session } from './lib/event.svelte.ts';
  import { router } from './lib/router.svelte.ts';
  import { SITE_PAGE_TITLES } from './lib/routes.ts';
  import { announce } from './lib/toasts.svelte.ts';
  import EventGate from './routes/EventGate.svelte';
  import Home from './routes/Home.svelte';
  import MenuPage from './routes/MenuPage.svelte';
  import NotFound from './routes/NotFound.svelte';
  import Root from './routes/Root.svelte';

  /**
   * The cart and the order page load apart, to keep the first load small (scripts/size.ts), but they're on the order
   * path: they're fetched as soon as the first page has settled, so they're there before anyone orders, and then show
   * at once.
   */
  const ORDER_PAGE_AFTER_MS = 600;
  let orderPage: Component<{ orderId: string }> | undefined = $state.raw();
  async function loadOrderPage(): Promise<Component<{ orderId: string }>> {
    orderPage ??= (await import('./routes/OrderPage.svelte')).default;
    return orderPage;
  }
  let cartPage: Component | undefined = $state.raw();
  async function loadCartPage(): Promise<Component> {
    cartPage ??= (await import('./routes/CartPage.svelte')).default;
    return cartPage;
  }

  const route = $derived(router.route);
  const slug = $derived('slug' in route ? route.slug : undefined);

  // Opening reads and writes the stores' own state: only the slug and the event's id may re-run these.
  $effect(() => {
    if (slug === undefined) return;
    untrack(() => {
      session.open(slug);
      cart.load(slug);
    });
  });

  $effect(() => {
    if (slug === undefined || session.status !== 'ready') return;
    const timer = setTimeout(() => {
      // Offline: the page itself asks again, and says so if it can't.
      loadCartPage().catch(() => undefined);
      loadOrderPage().catch(() => undefined);
      // The card this phone kept here, read before the cart opens: «Com pagues?» starts on its line, with no jump.
      const event = session.event;
      if (event?.redsys?.savedCards === true) {
        import('./lib/saved-card.svelte.ts')
          .then(async ({ savedCards }) => savedCards.refresh(event.id, customer.token))
          .catch(() => undefined);
      }
    }, ORDER_PAGE_AFTER_MS);
    return () => {
      clearTimeout(timer);
    };
  });

  const eventId = $derived(session.event?.slug === slug ? session.event?.id : undefined);
  $effect(() => {
    if (eventId === undefined || slug === undefined) return;
    untrack(() => {
      customer.open(eventId, slug);
    });
  });

  // The cart's order paid on the bank's page (ADR 0015, 0017): once it's paid, wherever that shows (the order page, a later
  // visit), the cart it came from is emptied. Expired or cancelled, the cart stays, to order again.
  // Read from the orders as the API has them, not as a change on its way shows them: it may come back.
  $effect(() => {
    const { byId } = customer.orders;
    untrack(() => {
      if (slug === undefined) return;
      const pending = readCheckout(slug);
      if (pending?.orderId === undefined) return;
      const outcome = checkoutOutcome(byId[pending.orderId]);
      if (outcome === 'paid') cart.clear();
      if (outcome === 'paid' || outcome === 'closed') writeCheckout(slug, undefined);
    });
  });

  // Each page has its own title (WCAG 2.4.2), read first by screen readers and shown in the tab.
  const pageTitle = $derived.by(() => {
    const eventName = session.event?.name;
    const page = ((): string | undefined => {
      switch (route.name) {
        case 'menu':
          return 'Menú';
        case 'cart':
          return 'La cistella';
        case 'order': {
          const number = customer.order(route.orderId)?.number;
          return number === undefined ? 'La teva comanda' : `Comanda ${String(number)}`;
        }
        case 'pay':
          return 'Pagar';
        case 'board':
          return 'Llestes per recollir';
        case 'legal':
          return { 'qui-ven': 'Qui ven', privadesa: 'Privadesa', galetes: 'Galetes' }[route.page];
        case 'site':
          return SITE_PAGE_TITLES[route.page];
        case 'notFound':
          return 'No existeix';
        default:
          return undefined;
      }
    })();
    return [page, eventName ?? 'Comandes'].filter((part) => part !== undefined).join(' · ');
  });

  // The bar pausing or reopening customer orders shows as a banner; screen readers hear it as it happens.
  const paused = $derived(session.event?.status === 'open' ? session.event.customerOrdering.paused : undefined);
  let wasPaused: boolean | undefined;
  $effect(() => {
    const now = paused;
    const message = session.event?.customerOrdering.message;
    untrack(() => {
      if (now !== undefined && wasPaused !== undefined && now !== wasPaused) {
        announce(
          now ? (message ?? 'La barra està plena, torna-ho a provar en uns minuts') : 'Ja es pot tornar a demanar',
        );
      }
      wasPaused = now;
    });
  });

  const reconnecting = $derived(
    route.name !== 'board' && session.status === 'ready' && session.connection === 'retrying',
  );
</script>

<svelte:head>
  <title>{pageTitle}</title>
</svelte:head>

{#if route.name !== 'board'}
  <OfflineBanner {reconnecting} />
{/if}

<!--
  Pages off the order path load on demand, to keep the first load small (scripts/size.ts). `PageShown` moves the focus
  to their heading once they're there; one that can't load says so, with a reload.
-->
{#snippet failed()}
  <LoadFailed />
  <PageShown />
{/snippet}

{#if route.name === 'root'}
  <Root />
{:else if route.name === 'site'}
  {#await import('./routes/SitePage.svelte') then module}
    <module.default page={route.page} />
    <PageShown />
  {:catch}
    {@render failed()}
  {/await}
{:else if route.name === 'notFound'}
  <NotFound />
{:else if route.name === 'board'}
  {#await import('./routes/ReadyBoard.svelte') then module}
    <module.default />
    <PageShown />
  {:catch}
    {@render failed()}
  {/await}
{:else if route.name === 'pay'}
  <!-- EventGate's own `PageShown` moves the focus once the event and the page are both there. -->
  {#await import('./routes/PayPage.svelte') then module}
    <EventGate>
      <module.default payToken={route.payToken} />
    </EventGate>
  {:catch}
    {@render failed()}
  {/await}
{:else if route.name !== 'table'}
  <EventGate>
    {#if route.name === 'home'}
      <Home />
    {:else if route.name === 'menu'}
      <MenuPage />
    {:else if route.name === 'cart'}
      {#await cartPage ?? loadCartPage() then CartPage}
        <CartPage />
        <PageShown />
      {:catch}
        {@render failed()}
      {/await}
    {:else if route.name === 'order'}
      {#await orderPage ?? loadOrderPage() then OrderPage}
        <OrderPage orderId={route.orderId} />
        <PageShown />
      {:catch}
        {@render failed()}
      {/await}
    {:else}
      {#await import('./routes/LegalPage.svelte') then module}
        <module.default page={route.page} />
        <PageShown />
      {:catch}
        {@render failed()}
      {/await}
    {/if}
  </EventGate>
{/if}

<Toasts />
