<script lang="ts">
  import { saleTerms } from '@comandes/domain';

  import Icon from '../components/Icon.svelte';
  import CookiePolicy from '../components/legal/CookiePolicy.svelte';
  import LegalDocument from '../components/legal/LegalDocument.svelte';
  import PrivacyPolicy from '../components/legal/PrivacyPolicy.svelte';
  import { session } from '../lib/event.svelte.ts';
  import { type LegalPage, paths } from '../lib/routes.ts';

  /**
   * An event's legal pages: who sells, privacy and cookies. Privacy and cookies are the same texts as the app-wide
   * pages (`/privadesa`, `/galetes`); only «Qui ven» is the event's own. «Qui ven» and privacy are `saleTerms` and
   * `privacyPolicy` in `@comandes/domain`, which the API also serves to quina (`GET /events/{eventId}/legal`). The legal
   * identity (name, NIF, address, contact) always comes from the API's event data, never from this repo.
   */
  interface Props {
    page: LegalPage;
  }

  const { page }: Props = $props();
  const event = $derived(session.event);
  const seller = $derived(event?.seller);
  const slug = $derived(session.slug ?? '');
  const titles: Record<LegalPage, string> = { 'qui-ven': 'Qui ven', privadesa: 'Privadesa', galetes: 'Galetes' };
</script>

<main class="page">
  <header class="topbar">
    <a class="chip back" href={paths.home(slug)} data-direction="back">
      <Icon name="back" size={18} />
      Inici
    </a>
    <h1 class="topbar-title">{titles[page]}</h1>
    <span class="spacer"></span>
  </header>

  {#if page === 'privadesa'}
    <PrivacyPolicy organization={seller} />
  {:else if page === 'galetes'}
    <CookiePolicy />
  {:else if event !== undefined}
    <LegalDocument document={saleTerms({ eventName: event.name, seller, notices: event.notices })} />
  {/if}

  <nav class="legal-nav" aria-label="Informació legal">
    <a href={paths.legal(slug, 'qui-ven')} aria-current={page === 'qui-ven' ? 'page' : undefined}>Qui ven</a>
    <a href={paths.legal(slug, 'privadesa')} aria-current={page === 'privadesa' ? 'page' : undefined}>Privadesa</a>
    <a href={paths.legal(slug, 'galetes')} aria-current={page === 'galetes' ? 'page' : undefined}>Galetes</a>
    <a href={paths.site('avis-legal')}>Avís legal</a>
  </nav>
</main>

<style>
  .back {
    padding: 0 16px 0 12px;
  }

  .spacer {
    width: 44px;
  }
</style>
