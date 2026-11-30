<script lang="ts">
  import { session } from '../lib/event.svelte.ts';
  import { haptics } from '../lib/feedback.ts';
  import { toast } from '../lib/toasts.svelte.ts';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';

  /** "Canviar taula": every table of the event, with a search once there are many. */
  interface Props {
    onclose: () => void;
  }

  const { onclose }: Props = $props();
  let query = $state('');
  const title = session.tableId === undefined ? 'Triar taula' : 'Canviar taula';
  const tables = $derived(session.tables?.tables ?? []);
  const shown = $derived(
    query.trim() === ''
      ? tables
      : tables.filter((table) => table.label.toLowerCase().includes(query.trim().toLowerCase())),
  );
</script>

<Sheet label={title} {onclose}>
  <div class="head">
    <h2 class="disp">{title}</h2>
    <button type="button" class="chip chip-soft chip-icon" aria-label="Tancar" onclick={onclose}>
      <Icon name="close" size={18} />
    </button>
  </div>
  <p class="sub">Tria la taula on seus. L'etiqueta és al QR de la taula.</p>
  {#if tables.length > 36}
    <input class="field" type="search" placeholder="Busca la taula" aria-label="Busca la taula" bind:value={query} />
  {/if}
  <div class="grid">
    {#each shown as table (table.id)}
      <button
        type="button"
        class="chip chip-soft"
        aria-label="Taula {table.label}"
        aria-pressed={table.id === session.tableId}
        onclick={() => {
          haptics.tick();
          session.chooseTable(table.id);
          toast(`Taula ${table.label} desada en aquest mòbil`);
          onclose();
        }}
      >
        {table.label}
      </button>
    {/each}
  </div>
  {#if session.tableId !== undefined}
    <button
      type="button"
      class="btn"
      onclick={() => {
        session.chooseTable(undefined);
        onclose();
      }}
    >
      No soc a cap taula
    </button>
  {/if}
</Sheet>

<style>
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  h2 {
    font-size: 1.875rem;
    font-weight: 800;
    line-height: 1.05;
  }

  p {
    margin: 0;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(48px, 1fr));
    gap: 8px;
  }

  .grid .chip {
    min-width: 0;
    min-height: 48px;
    padding: 0;
    font-size: 1.0625rem;
  }
</style>
