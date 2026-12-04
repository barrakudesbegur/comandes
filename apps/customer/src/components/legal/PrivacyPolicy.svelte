<script lang="ts">
  import type { Snippet } from 'svelte';

  import { privacyPolicy } from '@comandes/domain';

  import type { Organization } from '../../lib/api/index.ts';
  import LegalDocument from './LegalDocument.svelte';

  /**
   * The privacy policy, for customers and members alike: the one the app stores link to (`/privadesa`) and the one each
   * event's page shows. Its text is `privacyPolicy` in `@comandes/domain`, which the API also serves to quina; only
   * the association's details come from `organization` (`GET /v1/organization`).
   */
  interface Props {
    organization: Organization | undefined;
    /** Shown instead of the association's details while there are none (loading, not filled in yet, or failed). */
    missing?: Snippet;
  }

  const { organization, missing }: Props = $props();
  const document = $derived(privacyPolicy(organization));
</script>

<LegalDocument {document} {missing} />
