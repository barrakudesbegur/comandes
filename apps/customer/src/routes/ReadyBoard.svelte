<script lang="ts">
  import { untrack } from 'svelte';
  import { flip } from 'svelte/animate';
  import { backOut, cubicIn } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import { scale } from 'svelte/transition';

  import Icon from '../components/Icon.svelte';
  import { session } from '../lib/event.svelte.ts';
  import { audioUnlocked, chime, keepScreenOn, unlockAudio } from '../lib/feedback.ts';
  import { gridColumns, numberTone, otherNumbers } from '../lib/ready-board.ts';

  /**
   * The ready board: a TV by the bar, opened by link, no login. The newest ready pickup number is big and highlighted
   * with a chime; the others sit in a grid; collected ones leave; numbers still being prepared run along the bottom.
   * Sized in viewport units, so any screen from a laptop to a 4K TV shows the same layout as the mockup's 1920 × 1080.
   */
  const board = $derived(session.board);
  const others = $derived(otherNumbers(board));
  const columns = $derived(gridColumns(others.length));
  const rows = $derived(Math.max(1, Math.ceil(others.length / columns)));
  const reduced = $derived(prefersReducedMotion.current);
  let sound = $state(audioUnlocked());
  let idle = $state(false);

  // A chime for each new ready number. The ring animation restarts by keying on the count.
  let heard = 0;
  $effect(() => {
    const chimes = board.chimes;
    untrack(() => {
      if (chimes > heard && sound) chime(0.22);
      heard = chimes;
    });
  });

  async function start(): Promise<void> {
    sound = await unlockAudio();
    await keepScreenOn(true);
    try {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    } catch {
      // A TV browser without the Fullscreen API: the board still works in the window.
    }
  }

  // The cursor hides after a few seconds without moving, as on any TV screen.
  $effect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wake = () => {
      idle = false;
      clearTimeout(timer);
      timer = setTimeout(() => (idle = true), 3000);
    };
    wake();
    window.addEventListener('pointermove', wake);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', wake);
    };
  });
</script>

<div class="board" class:idle>
  <span
    class="bubble"
    aria-hidden="true"
    style="top:-11vw;right:-7.8vw;width:29vw;height:29vw;background:var(--primary-soft)"
  ></span>
  <span
    class="bubble"
    aria-hidden="true"
    style="bottom:-8.9vw;left:-6.8vw;width:17vw;height:17vw;background:var(--cat-card)"
  ></span>
  <span
    class="bubble"
    aria-hidden="true"
    style="top:2.3vw;left:60vw;width:1.6vw;height:1.6vw;background:var(--cat-drink)"
  ></span>

  <header>
    <div class="titles">
      <h1>Llestes per recollir</h1>
      <span class="event">{session.event?.name ?? ''}</span>
    </div>
    <div class="panel hint">
      <span class="hint-ico"><Icon name="mug" size={56} stroke={2} /></span>
      <span>Passa per la barra amb el teu número</span>
    </div>
  </header>

  <main aria-live="polite">
    {#if board.newest !== undefined}
      {#key board.chimes}
        <div
          class="newest"
          class:alone={others.length === 0}
          class:fresh={board.chimes > 0 && !reduced}
          in:scale={{ start: 0.85, duration: reduced ? 0 : 420, easing: backOut }}
        >
          <div class="newest-head">
            <span class="bell"><Icon name="ring" size={66} stroke={2.1} /></span>
            <span>Acaba de sortir</span>
          </div>
          <span class="newest-number">{board.newest}</span>
          <span class="newest-foot">Comanda {board.newest} · ja la pots recollir</span>
        </div>
      {/key}
      {#if others.length > 0}
        <div
          class="grid"
          style:grid-template-columns="repeat({columns}, minmax(0, 1fr))"
          style:grid-template-rows="repeat({rows}, minmax(0, 1fr))"
        >
          {#each others as number (number)}
            <div
              class="tile"
              style:background="var(--cat-{numberTone(number)})"
              animate:flip={{ duration: reduced ? 0 : 400 }}
              in:scale={{ start: 0.6, duration: reduced ? 0 : 380, easing: backOut }}
              out:scale={{ start: 0.6, duration: reduced ? 0 : 260, easing: cubicIn, opacity: 0 }}
            >
              <span>{number}</span>
            </div>
          {/each}
        </div>
      {/if}
    {:else}
      <div class="empty">
        <span class="empty-title">Ara no n'hi ha cap</span>
        <span class="empty-sub">Quan la teva estigui llesta, el número sortirà aquí.</span>
      </div>
    {/if}
  </main>

  <footer>
    <div class="panel prep">
      <span class="prep-label">En preparació:</span>
      <span class="prep-numbers">{board.preparing.length === 0 ? 'cap' : board.preparing.join(' · ')}</span>
    </div>
  </footer>

  {#if !sound}
    <button type="button" class="start" onclick={() => void start()}>
      <Icon name="sound" size={22} stroke={2.4} /> Activa el so i la pantalla completa
    </button>
  {/if}
  {#if session.connection === 'retrying' || session.status === 'error'}
    <span class="conn" role="status"><Icon name="offline" size={18} /> Reconnectant…</span>
  {/if}
</div>

<style>
  .board {
    position: fixed;
    inset: 0;
    isolation: isolate;
    display: flex;
    flex-direction: column;
    gap: 1.9vw;
    padding: 2.7vw 3.75vw;
    overflow: hidden;
    background: var(--bg);
    color: var(--text);
  }

  .idle {
    cursor: none;
  }

  header {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: 2.5vw;
  }

  .titles {
    display: flex;
    flex-direction: column;
    gap: 0.5vw;
    min-width: 0;
  }

  h1 {
    font-size: 5.83vw;
    font-weight: 800;
    letter-spacing: -0.02em;
    line-height: 0.95;
  }

  .event {
    color: var(--primary);
    font-size: 2.08vw;
    font-weight: 800;
    line-height: 1.3;
  }

  .panel {
    border-radius: 1.67vw;
    background: var(--surface);
    box-shadow: var(--shadow);
  }

  .hint {
    display: flex;
    flex: none;
    align-items: center;
    gap: 1.25vw;
    max-width: 32.3vw;
    padding: 1.15vw 1.77vw 1.15vw 1.15vw;
    font-size: 2.08vw;
    font-weight: 800;
    line-height: 1.15;
  }

  .hint-ico {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 4.8vw;
    height: 4.8vw;
    border-radius: 50%;
    background: var(--cat-beer);
    color: var(--text);
  }

  .hint-ico :global(svg) {
    width: 2.9vw;
    height: 2.9vw;
  }

  main {
    display: flex;
    flex: 1;
    gap: 1.9vw;
    min-height: 0;
  }

  .newest {
    display: flex;
    flex: none;
    flex-direction: column;
    align-items: center;
    justify-content: space-between;
    width: 32.3vw;
    padding: 1.9vw 1.67vw 1.77vw;
    border-radius: 2.08vw;
    background: var(--primary);
    box-shadow: var(--shadow);
    color: var(--on-primary);
    text-align: center;
  }

  .alone {
    flex: 1;
    width: auto;
  }

  .newest-head {
    display: flex;
    align-items: center;
    gap: 0.94vw;
    font-size: 2.08vw;
    font-weight: 800;
  }

  .bell {
    display: flex;
    transform-origin: 50% 14%;
  }

  .bell :global(svg) {
    width: 3.4vw;
    height: 3.4vw;
  }

  .newest-number {
    font-family: var(--font-display);
    font-size: min(19.8vw, 36vh);
    font-weight: 800;
    letter-spacing: -0.03em;
    line-height: 0.84;
  }

  .alone .newest-number {
    font-size: min(28vw, 42vh);
  }

  /* Nothing on the board is smaller than 2.08vw: 40 px on a 1080p TV, about 2.5 cm tall on a 55" screen, which
     reads from 5 m. */
  .newest-foot {
    font-size: 2.08vw;
    font-weight: 700;
  }

  .fresh {
    animation: ring 1.8s ease-out 3;
  }

  .fresh .bell {
    animation: bell 1.8s ease-in-out 3;
  }

  @keyframes ring {
    0% {
      box-shadow:
        var(--shadow),
        0 0 0 0 color-mix(in srgb, var(--primary) 55%, transparent);
    }

    100% {
      box-shadow:
        var(--shadow),
        0 0 0 2.5vw color-mix(in srgb, var(--primary) 0%, transparent);
    }
  }

  @keyframes bell {
    0%,
    100% {
      transform: rotate(0);
    }

    12% {
      transform: rotate(16deg);
    }

    26% {
      transform: rotate(-13deg);
    }

    40% {
      transform: rotate(9deg);
    }

    54% {
      transform: rotate(-6deg);
    }

    68% {
      transform: rotate(3deg);
    }
  }

  .grid {
    display: grid;
    flex: 1;
    gap: 1.25vw;
    min-width: 0;
  }

  .tile {
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 0;
    min-height: 0;
    border-radius: 1.67vw;
    box-shadow: var(--shadow);
    color: var(--text);
    container-type: size;
  }

  .tile span {
    font-family: var(--font-display);
    font-size: min(78cqh, 46cqw);
    font-weight: 800;
    letter-spacing: -0.02em;
    line-height: 1;
  }

  .empty {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.83vw;
    border: 4px dashed var(--text-3);
    border-radius: 2.08vw;
    text-align: center;
  }

  .empty-title {
    font-family: var(--font-display);
    font-size: 5vw;
    font-weight: 800;
    line-height: 1;
  }

  .empty-sub {
    color: var(--text-2);
    font-size: 2.08vw;
    font-weight: 700;
  }

  footer {
    display: flex;
    flex: none;
  }

  .prep {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 1.875vw;
    min-height: 5.8vw;
    padding: 0.83vw 1.875vw;
  }

  .prep-label {
    color: var(--text-2);
    font-size: 2.08vw;
    font-weight: 800;
    white-space: nowrap;
  }

  .prep-numbers {
    overflow: hidden;
    font-family: var(--font-display);
    font-size: 3.96vw;
    font-weight: 800;
    letter-spacing: 0.01em;
    line-height: 1;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .start {
    position: fixed;
    right: 1.5vw;
    bottom: 1.5vw;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 48px;
    padding: 0 18px;
    border: 2px dashed var(--text-3);
    border-radius: var(--radius-pill);
    background: var(--surface-2);
    color: var(--text);
    font-size: 1rem;
    font-weight: 800;
  }

  .conn {
    position: fixed;
    top: 1vw;
    right: 1vw;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border-radius: var(--radius-pill);
    background: var(--text);
    color: var(--bg);
    font-size: 0.875rem;
    font-weight: 800;
  }

  @media (prefers-reduced-motion: reduce) {
    .fresh,
    .fresh .bell {
      animation: none;
    }
  }
</style>
