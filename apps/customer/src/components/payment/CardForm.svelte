<script lang="ts" module>
  /** How long the frame may take to load, and then to answer, before the bank's page takes over. */
  export const LOAD_MS = 8_000;
  export const ANSWER_MS = 2_500;
  /** How long it may take to hand the card over: Redsys checks it on its side. */
  const CARD_MS = 15_000;
  /** Redsys's id for a card is good for 30 minutes; ours is let go before. */
  const TYPED_MS = 20 * 60_000;
</script>

<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade, slide } from 'svelte/transition';

  import { api, type CardForm } from '../../lib/api/index.ts';
  import { frameHere, type TypedCard } from '../../lib/card-form.svelte.ts';
  import { FRAME_HEADER_PX, FRAME_ROWS_PX, frameSrc, frameWord, type FrameWord } from '../../lib/card-form.ts';
  import { haptics } from '../../lib/feedback.ts';

  /**
   * The card, typed on our own page (lib/card-form.ts, ADR 0021): one box of ours around Redsys's frame with its three
   * fields. It says when it's `ready`, or `failed` (a site the bank doesn't list, a frame that doesn't load or answer),
   * and then the page goes back to the bank's page by itself. The pay button is the parent's: it asks for the card with
   * `typed()` and pays with it.
   */
  interface Props {
    eventId: string;
    /** `loading` until the frame answers. `failed`: the bank's page takes the card. */
    phase?: 'loading' | 'ready' | 'failed';
  }

  let { eventId, phase = $bindable('loading') }: Props = $props();
  const id = $props.id();
  const reduced = $derived(prefersReducedMotion.current);

  let host: HTMLElement | undefined = $state();
  let frame: HTMLIFrameElement | undefined = $state();
  let form: CardForm | undefined = $state.raw();
  let src: string | undefined = $state();
  let error: string | undefined = $state();
  /** The cursor is in the frame: the page can't see its fields, only that the frame is the active element. */
  let inside = $state(false);

  /** Who waits for the frame's next word. */
  let heard: ((word: FrameWord) => void) | undefined;
  /** The page agrees to the card being handed over: only while it asks for it, never for the first try-out. */
  let agrees = false;
  /** The card this form gave, while nobody has touched the frame since: its number gives it only once. */
  let given: { readonly card: TypedCard; readonly at: number } | undefined;
  let settle: (() => void) | undefined;
  let settled = new Promise<void>(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;

  function say(data: unknown): void {
    if (form !== undefined) frame?.contentWindow?.postMessage(data, new URL(form.frameUrl).origin);
  }

  function become(next: 'ready' | 'failed'): void {
    clearTimeout(timer);
    phase = next;
    settle?.();
  }

  /** A new form: a new number at Redsys, and an empty frame. */
  async function open(): Promise<void> {
    clearTimeout(timer);
    given = undefined;
    heard = undefined;
    settled = new Promise((resolve) => (settle = resolve));
    if (frameHere.refused) {
      become('failed');
      return;
    }
    phase = 'loading';
    timer = setTimeout(() => {
      frameHere.refused = true;
      become('failed');
    }, LOAD_MS);
    try {
      const next = await api.cardForm(eventId);
      if (host === undefined) return;
      const { backgroundColor, color } = getComputedStyle(host);
      form = next;
      src = frameSrc(next, { background: backgroundColor, ink: color });
    } catch {
      become('failed');
    }
  }

  /**
   * The frame has loaded, or the browser put its own page there because the bank doesn't list this site. Only an answer
   * tells: it's told which site this is and asked for the card, and a frame that works asks back if the page agrees.
   */
  function loaded(): void {
    clearTimeout(timer);
    timer = setTimeout(() => {
      frameHere.refused = true;
      become('failed');
    }, ANSWER_MS);
    heard = (word) => {
      if (word.kind === 'notHere') {
        frameHere.refused = true;
        become('failed');
      } else become('ready');
    };
    say('domain');
    say({ payFromModule: true });
  }

  onMount(() => {
    const listen = (event: MessageEvent) => {
      if (form === undefined || event.source !== frame?.contentWindow) return;
      if (event.origin !== new URL(form.frameUrl).origin) return;
      const word = frameWord(event.data);
      if (word === undefined) return;
      if (word.kind === 'asks' && agrees) say({ validation: 'OK' });
      else {
        const next = heard;
        heard = undefined;
        next?.(word);
      }
    };
    window.addEventListener('message', listen);
    // Moving from one field to another inside the frame, or into it, fires nothing here: the active element tells.
    const watch = setInterval(() => {
      const now = frame !== undefined && document.activeElement === frame;
      if (now && !inside) {
        given = undefined;
        error = undefined;
      }
      inside = now;
    }, 120);
    untrack(() => void open());
    return () => {
      window.removeEventListener('message', listen);
      clearInterval(watch);
      clearTimeout(timer);
    };
  });

  /**
   * The card typed, to pay with once. `undefined`: something's missing or wrong, and the box says what. `bank`: the frame
   * can't give it, so the bank's page takes the card.
   */
  export async function typed(): Promise<TypedCard | 'bank' | undefined> {
    if (phase === 'loading') await settled;
    if (phase === 'failed' || form === undefined) return 'bank';
    // Safari leaves the focus in the frame when a button is tapped: let it go, so touching the card again shows.
    if (frame !== undefined && document.activeElement === frame) frame.blur();
    inside = false;
    if (given !== undefined && Date.now() - given.at < TYPED_MS) return given.card;
    error = undefined;
    const { form: token } = form;
    const word = await new Promise<FrameWord | undefined>((resolve) => {
      const late = setTimeout(() => {
        resolve(undefined);
      }, CARD_MS);
      heard = (next) => {
        clearTimeout(late);
        resolve(next);
      };
      agrees = true;
      say({ payFromModule: true });
    });
    agrees = false;
    heard = undefined;
    switch (word?.kind) {
      case 'card':
        given = { card: { form: token, operationId: word.operationId }, at: Date.now() };
        return given.card;
      case 'error':
        error = word.text;
        haptics.error();
        return undefined;
      case 'used':
        // The card was given, and then the frame was touched again: which card it shows now can't be told.
        renew('Torna a escriure la targeta.');
        return undefined;
      default:
        become('failed');
        return 'bank';
    }
  }

  /** Another form, after one that paid nothing: the card has to be typed again. */
  export function renew(why?: string): void {
    void open();
    error = why;
  }

  /** The frame can't take cards here any more. */
  export function fail(): void {
    become('failed');
  }
</script>

{#if phase !== 'failed'}
  <div class="card-form" role="group" aria-labelledby="{id}-label" out:slide={{ duration: reduced ? 0 : 200 }}>
    <span class="label" id="{id}-label">Targeta</span>
    <div class="box" class:on={inside} class:bad={error !== undefined} aria-busy={phase === 'loading'} bind:this={host}>
      {#if src !== undefined}
        {#key src}
          <iframe
            {src}
            title="Dades de la targeta"
            class:shown={phase === 'ready'}
            style:margin-top="-{FRAME_HEADER_PX}px"
            style:height="{FRAME_ROWS_PX + FRAME_HEADER_PX}px"
            scrolling="no"
            sandbox="allow-same-origin allow-scripts allow-modals allow-popups"
            aria-describedby={error === undefined ? undefined : `${id}-error`}
            bind:this={frame}
            onload={loaded}
          ></iframe>
        {/key}
      {/if}
      {#if phase === 'loading'}
        <span class="waiting" aria-hidden="true" out:fade={{ duration: reduced ? 0 : 160 }}></span>
      {/if}
    </div>
    <!-- Always there, so a screen reader hears what comes into it. -->
    <div role="alert" id="{id}-error">
      {#if error !== undefined}
        <p class="error" transition:slide={{ duration: reduced ? 0 : 160 }}>{error}</p>
      {/if}
    </div>
  </div>
{/if}

<style>
  .card-form {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .label {
    font-size: 0.875rem;
    font-weight: 800;
  }

  /* As `.field`, around the frame: light in both themes, so the brand's mark reads on it. */
  .box {
    position: relative;
    height: 108px;
    overflow: hidden;
    border: 2px solid color-mix(in srgb, var(--text-3) 75%, var(--line));
    border-radius: var(--radius-field);
    background: var(--card-face);
    color: var(--on-card-face);
  }

  .box.on {
    border-color: var(--focus);
    outline: 3px solid var(--focus);
    outline-offset: 1px;
  }

  .box.bad:not(.on) {
    border-color: var(--bad-text);
  }

  iframe {
    display: block;
    width: 100%;
    border: 0;
    /* The frame is light in both themes: without this a dark page paints its background behind it. */
    color-scheme: light;
    opacity: 0;
    transition: opacity 0.18s ease;
  }

  iframe.shown {
    opacity: 1;
  }

  /* The frame's own outline: the box draws the ring. */
  iframe:focus,
  iframe:focus-visible {
    outline: none;
  }

  .waiting {
    position: absolute;
    inset: 0;
    background: linear-gradient(100deg, transparent 30%, var(--surface-2) 50%, transparent 70%) 0 0 / 220% 100%;
    opacity: 0.6;
    animation: sweep 1.2s linear infinite;
  }

  @keyframes sweep {
    from {
      background-position: 120% 0;
    }

    to {
      background-position: -120% 0;
    }
  }

  .error {
    margin: 0;
    color: var(--bad-text);
    font-size: 0.875rem;
    font-weight: 800;
  }

  @media (prefers-reduced-motion: reduce) {
    .waiting {
      animation: none;
    }

    iframe {
      transition: none;
    }
  }
</style>
