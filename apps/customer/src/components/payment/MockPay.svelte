<script lang="ts">
  import { haptics } from '../../lib/feedback.ts';
  import { eur } from '../../lib/format.ts';

  /**
   * The mock's stand-in for Stripe (`vite --mode mock`, publishable key `pk_test_mock`): the same props and `pay()`
   * as StripePay, two pretend wallet buttons and a pretend card form. Confirming tells the mock API the payment
   * succeeded, as Stripe's webhook would. Never in a real build.
   */
  interface Props {
    publishableKey: string;
    captureMethod: string;
    paymentMethodConfiguration: string;
    amountCents: number;
    sellerName: string;
    disabled: boolean;
    createIntent: () => Promise<string | undefined>;
    onPaid: () => void;
    onError: (message: string) => void;
    onBusy: (busy: boolean) => void;
  }

  const {
    publishableKey,
    captureMethod,
    paymentMethodConfiguration,
    amountCents,
    sellerName,
    disabled,
    createIntent,
    onPaid,
    onError,
    onBusy,
  }: Props = $props();
  let number = $state('4242 4242 4242 4242');
  const declined = $derived(number.replaceAll(' ', '') === '4000000000000002');

  async function confirm(): Promise<void> {
    if (disabled) return;
    onBusy(true);
    try {
      const secret = await createIntent();
      if (secret === undefined) return;
      if (declined) {
        haptics.error();
        onError("La targeta s'ha rebutjat. Prova'n una altra.");
        return;
      }
      const response = await fetch('/__mock/stripe/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientSecret: secret }),
      });
      if (response.ok) onPaid();
      else onError('El pagament no ha anat bé.');
    } finally {
      onBusy(false);
    }
  }

  export async function pay(): Promise<void> {
    await confirm();
  }
</script>

<div class="pay">
  <button type="button" class="btn wallet" aria-disabled={disabled} onclick={() => void confirm()}>
    Apple Pay · {eur(amountCents)} · simulat
  </button>
  <button type="button" class="btn wallet" aria-disabled={disabled} onclick={() => void confirm()}>
    Google Pay · {eur(amountCents)} · simulat
  </button>
  <div class="or" aria-hidden="true"><span></span>o amb targeta<span></span></div>
  <div class="card form">
    <label class="lbl">
      Número de la targeta
      <input class="field" inputmode="numeric" autocomplete="cc-number" bind:value={number} />
    </label>
    <div class="two">
      <label class="lbl">
        Caducitat<input class="field" inputmode="numeric" autocomplete="cc-exp" value="12/30" />
      </label>
      <label class="lbl">CVC<input class="field" inputmode="numeric" autocomplete="cc-csc" value="123" /></label>
    </div>
    <span class="sub tiny">
      Pagament simulat a {sellerName} ({publishableKey}, {captureMethod}, {paymentMethodConfiguration}). La 4000 0000
      0000 0002 es rebutja.
    </span>
  </div>
</div>

<style>
  .pay {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .wallet {
    background: var(--text);
    color: var(--on-primary);
  }

  .or {
    display: flex;
    align-items: center;
    gap: 10px;
    color: var(--text-2);
    font-size: 0.8125rem;
    font-weight: 800;
  }

  .or span {
    flex: 1;
    height: 2px;
    background: var(--line);
  }

  .form {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px;
  }

  .field {
    background: var(--surface-2);
  }

  .two {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  .tiny {
    font-size: 0.75rem;
  }
</style>
