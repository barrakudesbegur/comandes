<script lang="ts">
  import { untrack } from 'svelte';

  import OfflineBanner from './components/OfflineBanner.svelte';
  import Toasts from './components/Toasts.svelte';
  import { cart } from './lib/cart.svelte.ts';
  import { customer } from './lib/customer.svelte.ts';
  import { session } from './lib/event.svelte.ts';
  import { router } from './lib/router.svelte.ts';
  import CartPage from './routes/CartPage.svelte';
  import EventGate from './routes/EventGate.svelte';
  import Home from './routes/Home.svelte';
  import LegalPage from './routes/LegalPage.svelte';
  import MenuPage from './routes/MenuPage.svelte';
  import NotFound from './routes/NotFound.svelte';
  import OrderPage from './routes/OrderPage.svelte';
  import Root from './routes/Root.svelte';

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

  const eventId = $derived(session.event?.slug === slug ? session.event?.id : undefined);
  $effect(() => {
    if (eventId === undefined || slug === undefined) return;
    untrack(() => {
      customer.open(eventId, slug);
    });
  });

  const reconnecting = $derived(
    route.name !== 'board' && session.status === 'ready' && session.connection === 'retrying',
  );
</script>

{#if route.name !== 'board'}
  <OfflineBanner {reconnecting} />
{/if}

{#if route.name === 'root'}
  <Root />
{:else if route.name === 'notFound'}
  <NotFound />
{:else if route.name === 'board'}
  {#await import('./routes/ReadyBoard.svelte') then module}
    <module.default />
  {/await}
{:else if route.name === 'pay'}
  {#await import('./routes/PayPage.svelte') then module}
    <EventGate>
      <module.default payToken={route.payToken} />
    </EventGate>
  {/await}
{:else if route.name !== 'table'}
  <EventGate>
    {#if route.name === 'home'}
      <Home />
    {:else if route.name === 'menu'}
      <MenuPage />
    {:else if route.name === 'cart'}
      <CartPage />
    {:else if route.name === 'order'}
      <OrderPage orderId={route.orderId} />
    {:else}
      <LegalPage page={route.page} />
    {/if}
  </EventGate>
{/if}

<Toasts />
