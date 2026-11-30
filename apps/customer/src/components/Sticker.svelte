<script lang="ts">
  /** A product sticker: the same file on light and dark, with the theme's drop shadow under its die-cut rim. */
  interface Props {
    src: string;
    size: number;
    /** Above the fold: load it now instead of lazily. */
    eager?: boolean;
    dim?: boolean;
    class?: string;
    style?: string;
  }

  const { src, size, eager = false, dim = false, class: className = '', style = '' }: Props = $props();
</script>

<img
  class="art {className}"
  class:dim
  {src}
  alt=""
  width={size}
  height={size}
  loading={eager ? 'eager' : 'lazy'}
  decoding="async"
  draggable="false"
  {style}
/>

<style>
  img {
    object-fit: contain;
    user-select: none;
  }

  .dim {
    opacity: 0.4;
    filter: grayscale(1);
  }
</style>
