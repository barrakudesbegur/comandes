<script lang="ts">
  import type { Snippet } from 'svelte';

  import type { LegalDocument, LegalSpan } from '@comandes/domain';

  /**
   * A legal text from `@comandes/domain` (`saleTerms`, `privacyPolicy`): the same blocks the API serves to quina at
   * `GET /events/{eventId}/legal`, so the customer app and quina never show different texts.
   */
  interface Props {
    document: LegalDocument;
    /** Shown instead of the seller's missing details (loading, not filled in yet, or failed). */
    missing?: Snippet | undefined;
  }

  const { document, missing }: Props = $props();

  const updated = new Intl.DateTimeFormat('ca-ES', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const updatedOn = $derived(updated.format(new Date(`${document.updatedOn}T00:00:00Z`)));

  /** Links out of the app (Stripe, the AEPD, the association's site) say so; email and phone links don't. */
  const external = (href: string) => (href.startsWith('http') ? 'external noopener' : undefined);
</script>

{#snippet spans(list: readonly LegalSpan[])}
  {#each list as span, index (index)}{#if span.href !== undefined}<a href={span.href} rel={external(span.href)}>
        {#if span.strong === true}<strong>{span.text}</strong>{:else}{span.text}{/if}
      </a>{:else if span.strong === true}<strong>{span.text}</strong>{:else}{span.text}{/if}{/each}
{/snippet}

<article class="card legal-text">
  {#each document.blocks as block, index (index)}
    {#if block.type === 'heading'}
      <h2 class="h">{block.text}</h2>
    {:else if block.type === 'paragraph'}
      {#if block.note === true && missing !== undefined}
        {@render missing()}
      {:else}
        <p class:note={block.note === true}>{@render spans(block.spans)}</p>
      {/if}
    {:else if block.type === 'list'}
      <ul>
        {#each block.items as item, itemIndex (itemIndex)}
          <li>{@render spans(item)}</li>
        {/each}
      </ul>
    {:else}
      <dl class="facts">
        {#each block.items as fact (fact.label)}
          <dt>{fact.label}</dt>
          <dd>{@render spans(fact.spans)}</dd>
        {/each}
      </dl>
    {/if}
  {/each}
  <p class="sub">Actualitzada el {updatedOn}.</p>
</article>

<style>
  .facts {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 6px 14px;
    margin: 0;
  }

  dt {
    color: var(--text-2);
    font-weight: 800;
  }

  dd {
    min-width: 0;
    margin: 0;
    overflow-wrap: anywhere;
    font-weight: 700;
  }
</style>
