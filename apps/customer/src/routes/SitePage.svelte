<script lang="ts">
  import { DEFAULT_EVENT_NOTICES, saleTerms } from '@comandes/domain';

  import Icon from '../components/Icon.svelte';
  import CookiePolicy from '../components/legal/CookiePolicy.svelte';
  import LegalDocument from '../components/legal/LegalDocument.svelte';
  import LegalNotice from '../components/legal/LegalNotice.svelte';
  import PrivacyPolicy from '../components/legal/PrivacyPolicy.svelte';
  import { api, ApiProblem, type Organization } from '../lib/api/index.ts';
  import { paths, SITE_PAGE_TITLES as titles, SITE_PAGES, type SitePage } from '../lib/routes.ts';

  /**
   * The legal pages that belong to no event (`/condicions`, `/privadesa`, `/avis-legal`, `/galetes`): the URLs the app
   * stores, the front page and everything outside an event link to. They work before any event exists. Who's
   * responsible is read from `GET /v1/organization`; until an admin fills it in, the pages say so and show the rest.
   * `/condicions` is `saleTerms` without an event: the same text as each event's «Qui ven», with the default notices.
   */
  interface Props {
    page: SitePage;
  }

  const { page }: Props = $props();

  type Loaded =
    | { readonly status: 'loading' }
    | { readonly status: 'error' }
    | { readonly status: 'ready'; readonly organization: Organization | undefined };

  let loaded = $state<Loaded>({ status: 'loading' });

  function load(): void {
    loaded = { status: 'loading' };
    api.organization().then(
      (organization) => {
        loaded = { status: 'ready', organization };
      },
      (error: unknown) => {
        // `notFound` is an answer: the association isn't filled in yet. Anything else may work on a retry.
        loaded =
          error instanceof ApiProblem && error.code === 'notFound'
            ? { status: 'ready', organization: undefined }
            : { status: 'error' };
      },
    );
  }

  load();

  const organization = $derived(loaded.status === 'ready' ? loaded.organization : undefined);
</script>

{#snippet missing()}
  {#if loaded.status === 'loading'}
    <p class="sub" role="status">Carregant les dades de l'associació…</p>
  {:else if loaded.status === 'error'}
    <div class="note retry" role="alert">
      <p>No s'han pogut carregar les dades de l'associació.</p>
      <button type="button" class="chip chip-soft" onclick={load}>Tornar-ho a provar</button>
    </div>
  {:else}
    <p class="note">Les dades de l'associació encara no hi són. Torna-hi aviat.</p>
  {/if}
{/snippet}

<main class="page">
  <header class="topbar">
    <a class="chip back" href="/" data-direction="back">
      <Icon name="back" size={18} />
      Inici
    </a>
    <h1 class="topbar-title">{titles[page]}</h1>
    <span class="spacer"></span>
  </header>

  {#if page === 'condicions'}
    <LegalDocument document={saleTerms({ seller: organization, notices: DEFAULT_EVENT_NOTICES })} {missing} />
  {:else if page === 'privadesa'}
    <PrivacyPolicy {organization} {missing} />
  {:else if page === 'avis-legal'}
    <LegalNotice {organization} {missing} />
  {:else}
    <CookiePolicy />
  {/if}

  <nav class="legal-nav" aria-label="Informació legal">
    {#each SITE_PAGES as target (target)}
      <a href={paths.site(target)} aria-current={page === target ? 'page' : undefined}>{titles[target]}</a>
    {/each}
  </nav>
</main>

<style>
  .back {
    padding: 0 16px 0 12px;
  }

  .spacer {
    width: 44px;
  }

  .retry {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }
</style>
