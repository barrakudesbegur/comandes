<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import { haptics } from '../lib/feedback.ts';
  import { eur } from '../lib/format.ts';
  import type { MockServer } from './server.ts';

  /**
   * The mock's pretend bank page (`vite --mode mock`, `/__mock/paycomet/pagar/{ref}`), PAYCOMET's or Redsys's: the
   * amount, and «Pagar» or «Fallar». Either comes back as the API's return route does (`?payment=ok|ko&orderId=…`).
   * Never in a real build.
   */
  interface Props {
    server: MockServer;
    reference: string;
  }

  const { server, reference }: Props = $props();
  const attempt = $derived(server.paycometAttempt(reference));
  let leaving = $state(false);

  function finish(outcome: 'ok' | 'ko'): void {
    if (leaving) return;
    const back = server.paycometFinish(reference, outcome);
    if (back === undefined) return;
    leaving = true;
    if (outcome === 'ok') haptics.success();
    else haptics.error();
    location.assign(back);
  }
</script>

<main class="page bank">
  <header class="topbar">
    <span class="spacer"></span>
    <h1 class="topbar-title">{attempt?.provider === 'redsys' ? 'Redsys' : 'PAYCOMET'}</h1>
    <span class="spacer"></span>
  </header>
  {#if attempt === undefined}
    <section class="card center">
      <h2 class="disp">Aquest pagament no existeix</h2>
      <a class="btn" href="/">Tornar</a>
    </section>
  {:else}
    <section class="card center">
      <span class="eyebrow">Banc Sabadell · simulat</span>
      <span class="amount disp">{eur(attempt.amountCents)}</span>
      <span class="sub">Ref. {attempt.ref}</span>
      {#if attempt.outcome === 'superseded'}
        <span class="sub bad">Aquest intent ja no és l'últim: pagar-lo encara compta.</span>
      {/if}
    </section>
    <div class="two">
      <button
        type="button"
        class="btn btn-danger"
        aria-disabled={leaving}
        onclick={() => {
          finish('ko');
        }}
      >
        <Icon name="close" size={20} /> Fallar
      </button>
      <button
        type="button"
        class="btn btn-primary"
        aria-disabled={leaving}
        onclick={() => {
          finish('ok');
        }}
      >
        <Icon name="check" size={20} /> Pagar
      </button>
    </div>
    <p class="sub tiny">
      Pagament simulat: «Pagar» avisa l'API en un moment (amb ?mock=manual, quan cridis __mock.paycometNotify()).
    </p>
  {/if}
</main>

<style>
  .spacer {
    width: 44px;
  }

  .center {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    padding: 24px 18px;
    text-align: center;
  }

  .amount {
    font-size: 3.25rem;
    font-weight: 800;
    line-height: 1;
  }

  .bad {
    color: var(--bad-text);
  }

  .two {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  .tiny {
    margin: 0;
    font-size: 0.75rem;
  }
</style>
