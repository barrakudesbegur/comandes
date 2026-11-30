<script lang="ts">
  import type { Snippet } from 'svelte';

  import type { Organization } from '../../lib/api/index.ts';
  import OrganizationFacts from './OrganizationFacts.svelte';

  /**
   * The privacy policy, for customers and members alike: the one the app stores link to (`/privadesa`) and the one each
   * event's page shows. Everything about the association comes from `organization` (`GET /v1/organization`); the rest
   * describes what comandes itself does (docs/spec/domain.md), so it holds no legal fact about the association.
   */
  interface Props {
    organization: Organization | undefined;
    /** Shown instead of the association's details while there are none (loading, not filled in yet, or failed). */
    missing?: Snippet;
  }

  const { organization, missing }: Props = $props();
</script>

<article class="card legal-text">
  <p>
    Com tracta les dades Comandes, tant si hi demanes com a client des del mòbil com si hi treballes com a membre amb
    l'app Comandes.
  </p>
  <p class="sub">Actualitzada el 30 de novembre de 2026.</p>

  <h2 class="h">Responsable del tractament</h2>
  {#if organization !== undefined}
    <OrganizationFacts {organization} />
  {:else if missing !== undefined}
    {@render missing()}
  {:else}
    <p class="note">Les dades de l'associació encara no hi són. Torna-hi aviat.</p>
  {/if}

  <h2 class="h">Si demanes com a client</h2>
  <ul>
    <li>
      <strong>La comanda</strong>: què demanes, l'import, la taula o el lloc on te la portem i, si el dones, un nom per
      cridar-te.
    </li>
    <li>
      <strong>Un identificador anònim</strong>, guardat al mòbil, perquè hi vegis les teves comandes. No et demanem
      compte, ni correu, ni telèfon.
    </li>
    <li>
      <strong>El pagament</strong>: el fa Stripe. No veiem ni guardem la targeta: només l'import, l'estat i la
      referència del pagament.
    </li>
    <li><strong>Els avisos</strong>, si els actives: l'adreça d'avisos del navegador.</li>
  </ul>

  <h2 class="h">Si ets membre</h2>
  <ul>
    <li>
      <strong>Qui ets</strong>: el correu, el nom, el nom curt i els permisos que tens. Si entres amb Google, l'enllaç a
      la foto del teu compte, que veuen els altres membres; la foto es queda a Google, que la serveix al mòbil que la
      mostra.
    </li>
    <li>
      <strong>Com entres</strong>: amb el compte de Google de l'associació o amb un codi pel correu. Guardem la sessió i
      els dispositius on l'has oberta. Si ets responsable d'un esdeveniment, també el PIN, xifrat.
    </li>
    <li>
      <strong>Què fas</strong>: cada canvi (comandes, cobraments, retorns, caixes) queda registrat amb qui l'ha fet,
      quan i des de quin dispositiu.
    </li>
    <li><strong>Els avisos</strong>: l'identificador d'avisos del mòbil.</li>
    <li>
      <strong>Cobrar amb targeta</strong>: Stripe llegeix la targeta i fa servir la ubicació del mòbil. Comandes no les
      guarda.
    </li>
    <li>
      <strong>Els informes</strong>: el full de cada esdeveniment mostra les comandes i els cobraments de cada membre.
    </li>
  </ul>

  <h2 class="h">Per a tothom</h2>
  <p>Les dades tècniques de cada connexió, com l'adreça IP, per protegir el servei d'abusos. Es guarden pocs dies.</p>

  <h2 class="h">Per què, i amb quina base</h2>
  <ul>
    <li>Preparar, servir i cobrar les comandes: el contracte de compra (RGPD, art. 6.1.b).</li>
    <li>Conservar comandes i pagaments per als comptes: l'obligació legal, comptable i fiscal (art. 6.1.c).</li>
    <li>Els avisos al navegador: el teu consentiment, que retires desactivant-los (art. 6.1.a).</li>
    <li>
      L'entrada dels membres, el registre de canvis, els informes i la seguretat: el nostre interès legítim d'organitzar
      l'esdeveniment, quadrar la caixa i evitar abusos (art. 6.1.f).
    </li>
  </ul>
  <p>No fem perfils, ni decisions automàtiques, ni publicitat, ni analítica.</p>

  <h2 class="h">Qui més les tracta</h2>
  <ul>
    <li>
      <strong>Stripe</strong>, que fa els pagaments com a responsable independent, amb la seva pròpia
      <a href="https://stripe.com/es/privacy" rel="external noopener">política de privadesa</a>.
    </li>
    <li><strong>Cloudflare</strong>: hi corre Comandes, en guarda les dades i fa entrar els membres.</li>
    <li>
      <strong>Google</strong>: l'entrada dels membres amb compte de Google, les seves fotos i els fulls d'informes.
    </li>
    <li><strong>Expo</strong>: fa arribar els avisos a l'app Comandes.</li>
    <li><strong>El servei d'avisos del teu navegador</strong> (Google, Apple o Mozilla), si actives els avisos.</li>
  </ul>
  <p>
    Cloudflare, Google i Expo ho fan per encàrrec nostre (encarregats del tractament). Fora d'ells, només les
    autoritats, quan la llei ho obliga. No venem ni cedim dades a ningú.
  </p>

  <h2 class="h">Fora de la Unió Europea</h2>
  <p>
    Guardem les dades a la Unió Europea. Aquests proveïdors, o empreses del seu grup, són als Estats Units i hi poden
    tractar dades. Ho fan amb les garanties del RGPD: el Marc de privacitat de dades UE-EUA, si hi estan adherits, o les
    clàusules contractuals tipus de la Comissió Europea.
  </p>

  <h2 class="h">Quant de temps</h2>
  <ul>
    <li>Comandes i pagaments: el temps que demanen les lleis comptables i fiscals.</li>
    <li>
      L'adreça d'avisos del navegador: s'esborra quan es tanquen les teves comandes, o com a molt 24 hores després que
      tanqui l'esdeveniment.
    </li>
    <li>
      L'identificador anònim: al mòbil, fins que l'esborris (la galeta caduca als 30 dies); al servidor, xifrat, amb les
      comandes.
    </li>
    <li>
      Les dades dels membres: mentre tinguin accés. Les sessions caduquen si no s'obren en uns 30 dies, i les tauletes
      compartides quan tanca l'esdeveniment.
    </li>
    <li>
      El registre de canvis i els informes: amb els comptes de cada esdeveniment, el temps que calgui per
      justificar-los.
    </li>
  </ul>

  <h2 class="h">Els teus drets</h2>
  <p>
    Pots demanar veure les teves dades, corregir-les, esborrar-les, limitar-ne o oposar-te'n a l'ús, i endur-te-les. El
    consentiment el pots retirar quan vulguis. Escriu a
    {#if organization !== undefined}
      <a href="mailto:{organization.email}">{organization.email}</a>.
    {:else}
      l'adreça de contacte de l'associació.
    {/if}
    Si ets client, digues-nos l'esdeveniment i el número de comanda, perquè no sabem qui ets.
  </p>
  <p>
    Les comandes i els pagaments els hem de conservar per llei, encara que en demanis l'esborrat. Si creus que no ho fem
    bé, pots reclamar a l'<a href="https://www.aepd.es" rel="external noopener">
      Agència Espanyola de Protecció de Dades
    </a>.
  </p>
  {#if organization?.privacyUrl !== undefined}
    <p><a href={organization.privacyUrl} rel="external noopener">Política de privadesa de l'associació</a></p>
  {/if}
</article>
