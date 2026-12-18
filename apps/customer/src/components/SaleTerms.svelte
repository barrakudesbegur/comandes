<script lang="ts">
  import type { PublicEvent } from '../lib/api/index.ts';
  import { eur } from '../lib/format.ts';
  import { paths } from '../lib/routes.ts';

  /**
   * What consumer law asks to show before paying: who sells (from the API, never written here: name, NIF, address and
   * phone, as Redsys asks a merchant's site to show during payment), the total with VAT, that there's no right of
   * withdrawal, and the privacy notice.
   *
   * The total leads, the rest is small print under it (the user, 18 Dec: the old box took a lot of room for little): one
   * line with the total and its VAT, two short lines of small print, and the two links.
   *
   * The cart leaves the total out (the user, 18 Dec, on quina's cart: «the total can stay on top»): it's under the order
   * lines already, and the button says it again, so only the small print stays here, the last thing before the button.
   */
  interface Props {
    event: PublicEvent;
    /** The total line; left out where the page shows it already. */
    total?: { cents: number; vatCents: number };
  }

  const { event, total }: Props = $props();
  const seller = $derived(event.seller);
</script>

<section class="terms" class:ruled={total !== undefined} aria-label="Abans de pagar">
  {#if total !== undefined}
    <p class="total">
      <span class="label">
        Total <span class="vat">{total.vatCents > 0 ? `IVA inclòs, ${eur(total.vatCents)}` : 'IVA inclòs'}</span>
      </span>
      <span class="amount disp">{eur(total.cents)}</span>
    </p>
  {/if}
  <p class="small">
    {event.notices.noWithdrawal}
    {#if seller !== undefined}
      <span class="seller">
        Ven: {seller.name} · NIF {seller.taxId} · {seller.address}{seller.phone === undefined
          ? ''
          : ` · ${seller.phone}`}
      </span>
    {/if}
  </p>
  <p class="links">
    <a href={seller?.privacyUrl ?? paths.legal(event.slug, 'privadesa')}>Política de privadesa</a>
    <a href={paths.legal(event.slug, 'qui-ven')}>Qui ven</a>
  </p>
</section>

<style>
  .terms {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .ruled {
    padding-top: 12px;
    border-top: 1px solid var(--line);
  }

  .terms p {
    margin: 0;
  }

  .total {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
  }

  .label {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 8px;
    font-size: 1.0625rem;
    font-weight: 800;
  }

  .vat {
    color: var(--text-2);
    font-size: 0.8125rem;
    font-weight: 700;
  }

  .amount {
    font-size: 1.5rem;
    font-weight: 800;
    white-space: nowrap;
  }

  /* The small print: one block, quiet, but still 13 px and 4.5:1. */
  .small {
    color: var(--text-2);
    font-size: 0.8125rem;
    line-height: 1.4;
    text-wrap: pretty;
  }

  .seller {
    display: block;
    margin-top: 2px;
  }

  .links {
    display: flex;
    flex-wrap: wrap;
    gap: 0 16px;
    margin-top: -4px;
  }

  .links a {
    display: flex;
    align-items: center;
    min-height: var(--touch-target);
    font-size: 0.8125rem;
    font-weight: 700;
  }
</style>
