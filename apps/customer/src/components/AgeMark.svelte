<script lang="ts">
  import { ageSignShape as sign } from '@comandes/theme';

  /**
   * The no-under-18 sign on what has alcohol: the menu card, the product sheet, the cart, the order, the menu's note
   * and the home. Only the sign: we don't ask for ID up front; a member asks if someone looks under age.
   *
   * A round sticker (design/icons/sign-18.svg) drawn from the theme: the light `--tag-bg` disc, an `--age-sign` ring
   * and stroke, and «18» in the stickers' ink, which turns to the dark ground's in dark, as `.stk` does. It's sized in
   * rem or em, so it grows with the text. Screen readers hear words, not "eighteen".
   */
  interface Props {
    /**
     * `small` on a menu card; `big` on the product sheet's stage; `inline` after a line's name, in the cart and on the
     * order; `text` inside a sentence; `hero` on the home.
     */
    size?: 'small' | 'big' | 'inline' | 'text' | 'hero';
    /** What screen readers hear in its place. Empty when the words next to it already say it. */
    label?: string;
  }

  const { size = 'small', label = ", per a majors d'edat" }: Props = $props();
</script>

<span class="age-sign {size}">
  <svg viewBox="0 0 {sign.size} {sign.size}" aria-hidden="true" focusable="false">
    <circle class="disc" cx={sign.disc.cx} cy={sign.disc.cy} r={sign.disc.r} />
    <circle class="ring" cx={sign.ring.cx} cy={sign.ring.cy} r={sign.ring.r} stroke-width={sign.ring.width} />
    <path class="digits" d={sign.digits} />
    <line
      class="stroke"
      x1={sign.stroke.x1}
      y1={sign.stroke.y1}
      x2={sign.stroke.x2}
      y2={sign.stroke.y2}
      stroke-width={sign.stroke.width}
    />
  </svg>
  {#if label !== ''}<span class="visually-hidden">{label}</span>{/if}
</span>

<style>
  .age-sign {
    display: inline-block;
    flex: none;
    width: 1.625rem;
    height: 1.625rem;
    line-height: 0;
    transform: rotate(-4deg);
  }

  svg {
    display: block;
    width: 100%;
    height: 100%;
    border-radius: 50%;
    box-shadow: var(--shadow-sm);
  }

  .disc {
    fill: var(--tag-bg);
  }

  .ring {
    fill: none;
    stroke: var(--age-sign);
  }

  .stroke {
    stroke: var(--age-sign);
  }

  .digits {
    fill: var(--text);
  }

  /* The sign stays light in dark, like the stickers, so «18» takes the dark ground's ink. */
  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme='light'])) .digits {
      fill: var(--bg);
    }
  }

  :global([data-theme='dark']) .digits {
    fill: var(--bg);
  }

  .big {
    width: 2.25rem;
    height: 2.25rem;
  }

  .inline {
    width: 1.25em;
    height: 1.25em;
    margin-left: 6px;
    vertical-align: middle;
  }

  .text {
    width: 1.5em;
    height: 1.5em;
    margin: 0 0.1em;
    vertical-align: middle;
  }

  .hero {
    width: 3.5rem;
    height: 3.5rem;
    transform: rotate(-6deg);
  }
</style>
