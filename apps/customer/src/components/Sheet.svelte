<script lang="ts">
  import { type Snippet, untrack } from 'svelte';
  import { backOut, cubicIn } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade, fly } from 'svelte/transition';

  import { layers } from '../lib/toasts.svelte.ts';
  import Toasts from './Toasts.svelte';

  /**
   * A bottom sheet on a modal <dialog>: the browser traps focus, makes the page behind inert and closes it on Esc.
   * The dialog itself is the scrim (no ::backdrop), so it fades with the sheet. Focus goes back to what opened it,
   * and toasts show inside it while it's open (the page behind is inert and under the top layer).
   */
  interface Props {
    label: string;
    onclose: () => void;
    children: Snippet;
  }

  const { label, onclose, children }: Props = $props();
  let dialog: HTMLDialogElement | undefined = $state();
  const reduced = $derived(prefersReducedMotion.current);

  $effect(() => {
    if (dialog === undefined) return;
    const opened = dialog;
    // Untracked: the count is read and written here, and that mustn't re-run (and so close and reopen) the sheet.
    const opener = untrack(() => {
      const focused = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
      opened.showModal();
      layers.sheets += 1;
      return focused;
    });
    return () => {
      untrack(() => {
        layers.sheets -= 1;
      });
      if (opened.open) opened.close();
      if (opener?.isConnected === true) opener.focus({ preventScroll: true });
    };
  });
</script>

<dialog
  bind:this={dialog}
  aria-label={label}
  oncancel={(event) => {
    event.preventDefault();
    onclose();
  }}
  onclick={(event) => {
    if (event.target === dialog) onclose();
  }}
  transition:fade|global={{ duration: reduced ? 0 : 180 }}
>
  <div
    class="sheet"
    in:fly|global={{ y: 480, duration: reduced ? 0 : 300, easing: backOut }}
    out:fly|global={{ y: 480, duration: reduced ? 0 : 180, easing: cubicIn }}
  >
    <span class="grab" aria-hidden="true"></span>
    {@render children()}
  </div>
  <Toasts layer="sheet" />
</dialog>

<style>
  dialog {
    position: fixed;
    inset: 0;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    width: 100%;
    max-width: none;
    height: 100%;
    max-height: none;
    margin: 0;
    padding: 0;
    border: 0;
    background: color-mix(in srgb, var(--text) 42%, transparent);
    overscroll-behavior: contain;
  }

  dialog::backdrop {
    background: transparent;
  }

  @media (prefers-color-scheme: dark) {
    dialog {
      background: color-mix(in srgb, var(--bg) 72%, transparent);
    }
  }

  .sheet {
    display: flex;
    flex-direction: column;
    gap: 16px;
    width: 100%;
    max-width: var(--page-max);
    max-height: calc(100dvh - 40px - env(safe-area-inset-top));
    padding: 10px var(--gutter) calc(24px + env(safe-area-inset-bottom));
    overflow-y: auto;
    border-radius: var(--radius-sheet) var(--radius-sheet) 0 0;
    background: var(--surface);
    box-shadow: var(--shadow);
    overscroll-behavior: contain;
  }

  .grab {
    display: block;
    flex: none;
    align-self: center;
    width: 44px;
    height: 5px;
    border-radius: 3px;
    background: var(--line);
  }
</style>
