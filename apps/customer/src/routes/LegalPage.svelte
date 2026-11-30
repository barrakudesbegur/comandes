<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import CookiePolicy from '../components/legal/CookiePolicy.svelte';
  import OrganizationFacts from '../components/legal/OrganizationFacts.svelte';
  import PrivacyPolicy from '../components/legal/PrivacyPolicy.svelte';
  import { session } from '../lib/event.svelte.ts';
  import { type LegalPage, paths } from '../lib/routes.ts';

  /**
   * An event's legal pages: who sells, privacy and cookies. Privacy and cookies are the same texts as the app-wide
   * pages (`/privadesa`, `/galetes`); only «Qui ven» is the event's own. The legal identity (name, NIF, address,
   * contact) always comes from the API's event data, never from this file, so the public repo holds none of it and one
   * change in the API updates every page.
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
    <article class="card legal-text">
      <h2 class="h">Qui ven</h2>
      {#if seller !== undefined}
        <OrganizationFacts organization={seller} />
      {:else}
        <p class="note">Les dades de l'associació encara no hi són. Torna-hi aviat.</p>
      {/if}
      <p>Venem a l'esdeveniment {event.name} productes per consumir-hi. Els preus inclouen l'IVA.</p>
      <p>{event.notices.noWithdrawal} {event.notices.ageRestriction}</p>
      <p>
        Pots pagar amb el mòbil (ho gestiona Stripe) o, quan es pot, en rebre la comanda. Si cancel·les una comanda
        pagada abans que estigui llesta, et tornem els diners pel mateix mitjà.
      </p>
      <p>{event.notices.notAnInvoice} Si necessites un justificant, demana'l a la barra.</p>
      <p>
        <a href={paths.site('avis-legal')}>Avís legal</a>{#if seller?.legalUrl !== undefined}
          · <a href={seller.legalUrl} rel="external noopener">Avís legal complet de l'associació</a>{/if}
      </p>
    </article>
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
