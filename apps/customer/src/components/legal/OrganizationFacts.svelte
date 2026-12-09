<script lang="ts">
  import type { Organization } from '../../lib/api/index.ts';

  /** The association's identity, exactly as `GET /v1/organization` has it: never typed into the app. */
  interface Props {
    organization: Organization;
  }

  const { organization }: Props = $props();
</script>

<dl class="facts">
  <dt>Nom</dt>
  <dd>{organization.name}</dd>
  <dt>NIF</dt>
  <dd>{organization.taxId}</dd>
  <dt>Adreça</dt>
  <dd>{organization.address}</dd>
  <dt>Contacte</dt>
  <dd>
    <a href="mailto:{organization.email}">{organization.email}</a>{#if organization.phone !== undefined}&nbsp;· <a
        href="tel:{organization.phone.replaceAll(/[^\d+]/gu, '')}"
      >
        {organization.phone}
      </a>{/if}
  </dd>
</dl>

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
