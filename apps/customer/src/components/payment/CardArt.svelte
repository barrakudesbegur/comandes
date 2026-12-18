<script lang="ts" module>
  import { siAmericanexpress, siDinersclub, siJcb, siVisa, type SimpleIcon } from 'simple-icons';

  import type { CardBrand } from '@comandes/domain';

  /**
   * The brands' own marks (Simple Icons, CC0), in their own colours: a payment brand's mark keeps them, and Visa's rules
   * for kept cards ask for its mark or its name next to the last digits. Mastercard's is its two circles, drawn below.
   * UnionPay has none there: its card shows the plain face.
   */
  const MARKS: Readonly<Partial<Record<CardBrand, SimpleIcon>>> = {
    visa: siVisa,
    amex: siAmericanexpress,
    diners: siDinersclub,
    jcb: siJcb,
  };
</script>

<script lang="ts">
  /**
   * A kept card's little picture (the user, 18 Dec: «maybe we can get the card image?»). The bank sends no picture of
   * the card itself, only its brand, so it's a card face with the brand's mark: the light `--card-face` in both themes,
   * so the brand's colours read. Decorative: the line it's on says the brand and the digits.
   */
  interface Props {
    brand: CardBrand | undefined;
  }

  const { brand }: Props = $props();
  const mark = $derived(brand === undefined ? undefined : MARKS[brand]);
</script>

<span class="art" aria-hidden="true">
  {#if brand === 'mastercard'}
    <svg viewBox="0 0 32 20" width="30" height="19" focusable="false">
      <circle cx="12" cy="10" r="7" fill="#eb001b" />
      <circle cx="20" cy="10" r="7" fill="#f79e1b" />
      <path d="M16 4.255a7 7 0 0 1 0 11.49a7 7 0 0 1 0-11.49z" fill="#ff5f00" />
    </svg>
  {:else if mark !== undefined}
    <svg viewBox="0 0 24 24" width="30" height="30" focusable="false"><path d={mark.path} fill="#{mark.hex}" /></svg>
  {:else}
    <span class="stripe"></span>
  {/if}
</span>

<style>
  .art {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 46px;
    height: 30px;
    overflow: hidden;
    border-radius: 5px;
    background: var(--card-face);
    box-shadow:
      inset 0 0 0 1px var(--line),
      var(--shadow-sm);
  }

  /* No mark: a plain card, its stripe. */
  .stripe {
    align-self: flex-start;
    width: 100%;
    height: 6px;
    margin-top: 6px;
    background: var(--text-3);
  }
</style>
