<script lang="ts">
  import type { Snippet } from 'svelte';

  import { PAYMENT_CONNECTION_NOTICE } from '@comandes/domain';

  import type { Organization } from '../../lib/api/index.ts';
  import { paths } from '../../lib/routes.ts';
  import OrganizationFacts from './OrganizationFacts.svelte';

  /**
   * The legal notice (LSSI-CE art. 10): who's behind the site and the app. Only what `GET /v1/organization` holds is
   * stated about the association, so nothing here can go out of date in git.
   */
  interface Props {
    organization: Organization | undefined;
    /** Shown instead of the association's details while there are none (loading, not filled in yet, or failed). */
    missing?: Snippet;
  }

  const { organization, missing }: Props = $props();
</script>

<article class="card legal-text">
  <h2 class="h">Qui som</h2>
  {#if organization !== undefined}
    <OrganizationFacts {organization} />
  {:else if missing !== undefined}
    {@render missing()}
  {:else}
    <p class="note">Les dades de l'associació encara no hi són. Torna-hi aviat.</p>
  {/if}

  <h2 class="h">Què és Comandes</h2>
  <p>
    El servei amb què l'associació pren i cobra les comandes als seus esdeveniments. Els clients hi demanen i paguen des
    del mòbil, i els membres les preparen, les serveixen i les cobren amb l'app Comandes.
  </p>
  <p>
    Les <a href={paths.site('condicions')}>condicions de venda</a> diuen qui ven, que els preus inclouen l'IVA, que no fem
    enviaments i com es cancel·la i es retorna. Cada esdeveniment les mostra a «Qui ven» i abans de pagar.
  </p>

  <h2 class="h">Pagaments</h2>
  <p>{PAYMENT_CONNECTION_NOTICE}</p>

  <h2 class="h">Les teves dades</h2>
  <p>
    Mira la <a href={paths.site('privadesa')}>política de privadesa</a> i la de
    <a href={paths.site('galetes')}>galetes</a>.
  </p>
  {#if organization?.legalUrl !== undefined}
    <p><a href={organization.legalUrl} rel="external noopener">Avís legal complet de l'associació</a></p>
  {/if}
</article>
