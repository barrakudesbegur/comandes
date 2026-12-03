<script lang="ts">
  /**
   * The «+18» sticker on what has alcohol: the menu card, the product sheet, the cart and the order. Only the mark: we
   * don't ask for ID up front; a member asks if someone looks under age. Screen readers hear words, not "plus eighteen".
   */
  interface Props {
    /** `big` on the product sheet's stage; `inline` after a line's name, in the cart and on the order. */
    size?: 'small' | 'big' | 'inline';
  }

  const { size = 'small' }: Props = $props();
</script>

<span class="stk stk-bad" class:big={size === 'big'} class:inline={size === 'inline'}>
  <span aria-hidden="true">+18</span><span class="visually-hidden">, per a majors d'edat</span>
</span>

<style>
  .big {
    padding: 5px 11px;
    font-size: 0.8125rem;
    line-height: 1rem;
  }

  .inline {
    flex: none;
    margin-left: 6px;
    padding: 3px 7px;
    vertical-align: 0.1em;
  }
</style>
