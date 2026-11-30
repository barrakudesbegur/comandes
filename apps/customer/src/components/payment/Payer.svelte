<script lang="ts">
  import Icon from '../Icon.svelte';

  /**
   * Picks the payer: Stripe, loaded only now (it's not in the first load), or the mock's pretend one in
   * `vite --mode mock`. `pay()` is the order button's action.
   */
  interface Props {
    publishableKey: string;
    captureMethod: 'automatic' | 'automatic_async' | 'manual';
    paymentMethodConfiguration: string;
    amountCents: number;
    disabled: boolean;
    createIntent: () => Promise<string | undefined>;
    returnUrl: () => string;
    onPaid: () => void;
    onError: (message: string) => void;
    onBusy: (busy: boolean) => void;
    sellerName: string;
  }

  const props: Props = $props();
  let impl: { pay: () => Promise<void> } | undefined = $state();

  // Only `vite --mode mock` can load the pretend payer: in any other build this is `undefined` and its code is gone.
  const loadMock = import.meta.env.MODE === 'mock' ? () => import('./MockPay.svelte') : undefined;
  const loading = $derived(
    loadMock !== undefined && props.publishableKey === 'pk_test_mock' ? loadMock() : import('./StripePay.svelte'),
  );

  export async function pay(): Promise<void> {
    await impl?.pay();
  }
</script>

{#await loading}
  <div class="card loading"><Icon name="card" size={22} stroke={2} /> Carregant el pagament…</div>
{:then module}
  <module.default bind:this={impl} {...props} />
{:catch}
  <div class="card loading bad">No s'ha pogut carregar el pagament. Revisa la connexió.</div>
{/await}

<style>
  .loading {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 18px 16px;
    color: var(--text-2);
    font-weight: 800;
  }

  .bad {
    color: var(--bad-text);
  }
</style>
