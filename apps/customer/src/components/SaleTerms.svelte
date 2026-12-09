<script lang="ts">
  import type { PublicEvent } from '../lib/api/index.ts';
  import { eur } from '../lib/format.ts';
  import { paths } from '../lib/routes.ts';

  /**
   * What consumer law asks to show before paying: who sells (from the API, never written here: name, NIF, address and
   * phone, as Redsys asks a merchant's site to show during payment), the total with VAT, that there's no right of
   * withdrawal, and the privacy notice.
   */
  interface Props {
    event: PublicEvent;
    totalCents: number;
    vatCents: number;
  }

  const { event, totalCents, vatCents }: Props = $props();
  const seller = $derived(event.seller);
</script>

<section class="terms" aria-label="Abans de pagar">
  <span class="total"><span>Total amb IVA</span><span class="disp">{eur(totalCents)}</span></span>
  {#if vatCents > 0}<span class="sub">Inclou {eur(vatCents)} d'IVA.</span>{/if}
  {#if seller !== undefined}
    <span class="sub">
      Ven: {seller.name} · NIF {seller.taxId} · {seller.address}{seller.phone === undefined ? '' : ` · ${seller.phone}`}
    </span>
  {/if}
  <span class="sub">{event.notices.noWithdrawal}</span>
  <span class="links">
    <a href={seller?.privacyUrl ?? paths.legal(event.slug, 'privadesa')}>Política de privadesa</a>
    <a href={paths.legal(event.slug, 'qui-ven')}>Qui ven</a>
  </span>
</section>

<style>
  .terms {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 14px 16px 4px;
    border: 2px dashed var(--line);
    border-radius: var(--radius-tile);
  }

  .total {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
    font-size: 1rem;
    font-weight: 800;
  }

  .total .disp {
    font-size: 1.125rem;
  }

  .links {
    display: flex;
    flex-wrap: wrap;
    gap: 0 16px;
  }

  .links a {
    display: flex;
    align-items: center;
    min-height: var(--touch-target);
    font-size: 0.875rem;
  }
</style>
