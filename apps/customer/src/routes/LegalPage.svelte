<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import { session } from '../lib/event.svelte.ts';
  import { type LegalPage, paths } from '../lib/routes.ts';

  /**
   * Who sells, privacy and cookies. The legal identity (name, NIF, address, contact) always comes from the API's
   * event data, never from this file, so the public repo holds none of it and one change in the API updates every
   * page.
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

  {#if seller !== undefined && event !== undefined}
    <article class="card legal">
      {#if page === 'qui-ven'}
        <h2 class="h">Qui ven</h2>
        <dl>
          <dt>Nom</dt>
          <dd>{seller.name}</dd>
          <dt>NIF</dt>
          <dd>{seller.taxId}</dd>
          <dt>Adreça</dt>
          <dd>{seller.address}</dd>
          <dt>Contacte</dt>
          <dd>
            <a href="mailto:{seller.email}">{seller.email}</a>{#if seller.phone !== undefined}
              · <a href="tel:{seller.phone}">{seller.phone}</a>{/if}
          </dd>
        </dl>
        <p>Venem a l'esdeveniment {event.name} productes per consumir-hi. Els preus inclouen l'IVA.</p>
        <p>{event.notices.noWithdrawal} {event.notices.ageRestriction}</p>
        <p>
          Pots pagar amb el mòbil (ho gestiona Stripe) o, quan es pot, en rebre la comanda. Si cancel·les una comanda
          pagada abans que estigui llesta, et tornem els diners pel mateix mitjà.
        </p>
        <p>{event.notices.notAnInvoice} Si necessites un justificant, demana'l a la barra.</p>
        {#if seller.legalUrl !== undefined}<p><a href={seller.legalUrl}>Avís legal complet</a></p>{/if}
      {:else if page === 'privadesa'}
        <h2 class="h">Què guardem i per què</h2>
        <p>
          Responsable: {seller.name} (NIF {seller.taxId}), {seller.address}. Contacte:
          <a href="mailto:{seller.email}">{seller.email}</a>.
        </p>
        <ul>
          <li>
            <strong>Les teves comandes</strong>: què demanes, la taula o el lloc on t'ho portem, i el nom per cridar-te
            si en dones un. Ho fem servir per preparar-te-la i lliurar-te-la.
          </li>
          <li>
            <strong>Un identificador anònim d'aquest mòbil</strong>, perquè vegis les teves comandes. No et demanem ni
            nom, ni correu, ni telèfon.
          </li>
          <li><strong>El pagament</strong>: el fa Stripe. Nosaltres no veiem ni guardem la targeta.</li>
          <li>
            <strong>Els avisos</strong>, si els actives: l'adreça d'avís del navegador. L'esborrem quan es tanca la
            comanda, o com a molt 24 hores després de l'esdeveniment.
          </li>
        </ul>
        <p>
          La base és l'execució de la compra que fas. Les comandes es guarden el temps que demana la llei comptable i
          fiscal. No venem ni cedim les dades a ningú més que als proveïdors que ens ajuden a fer-ho funcionar
          (Cloudflare, Stripe), dins de la Unió Europea o amb garanties.
        </p>
        <p>
          Pots demanar veure-les, corregir-les o esborrar-les escrivint a {seller.email}, i reclamar a l'Autoritat
          Catalana de Protecció de Dades.
        </p>
        {#if seller.privacyUrl !== undefined}<p><a href={seller.privacyUrl}>Política de privadesa completa</a></p>{/if}
      {:else}
        <h2 class="h">Només les imprescindibles</h2>
        <p>No fem servir galetes d'analítica ni de publicitat, i no hi ha cap rastrejador.</p>
        <p>Aquest mòbil guarda, només per fer funcionar la web:</p>
        <ul>
          <li>
            l'identificador anònim que et deixa veure les teves comandes (al navegador i en una galeta, <code>
              comandes_ct
            </code>);
          </li>
          <li>la taula del QR, la cistella i el nom per cridar-te, si en dones un;</li>
          <li>una còpia del menú, perquè s'obri de seguida.</li>
        </ul>
        <p>
          Com que són estrictament necessàries, no et demanem permís. Les pots esborrar quan vulguis des dels ajustos
          del navegador.
        </p>
      {/if}
    </article>
  {/if}

  <nav class="legal-nav" aria-label="Informació legal">
    <a href={paths.legal(slug, 'qui-ven')} aria-current={page === 'qui-ven' ? 'page' : undefined}>Qui ven</a>
    <a href={paths.legal(slug, 'privadesa')} aria-current={page === 'privadesa' ? 'page' : undefined}>Privadesa</a>
    <a href={paths.legal(slug, 'galetes')} aria-current={page === 'galetes' ? 'page' : undefined}>Galetes</a>
  </nav>
</main>

<style>
  .back {
    padding: 0 16px 0 12px;
  }

  .spacer {
    width: 44px;
  }

  .legal {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 18px 18px 20px;
    font-size: 0.9375rem;
    line-height: 1.5;
  }

  .legal p,
  .legal ul {
    margin: 0;
  }

  .legal ul {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-left: 20px;
  }

  dl {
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
    margin: 0;
    font-weight: 700;
  }

  code {
    font-size: 0.8125rem;
  }

  .legal-nav {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 4px;
    font-size: 0.8125rem;
  }

  .legal-nav a {
    display: flex;
    align-items: center;
    min-height: var(--touch-target);
    padding: 0 8px;
  }

  .legal-nav a[aria-current='page'] {
    color: var(--text);
    text-decoration: none;
  }
</style>
