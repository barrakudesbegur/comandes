<script lang="ts">
  // Placeholder from the scaffold: a themed page, until the customer app workstream builds the real one.
  import { greeting } from './greeting.ts';

  const title = 'comandes';
</script>

<main>
  <section class="card">
    <h1>{title}</h1>
    <p>{greeting()}</p>
  </section>
</main>

<style>
  main {
    display: grid;
    min-height: 100dvh;
    place-items: center;
    padding: 24px;
  }

  .card {
    max-width: 22rem;
    padding: 32px 28px;
    border-radius: var(--radius-card);
    background: var(--cat-mix);
    box-shadow: var(--shadow);
    text-align: center;
  }

  h1 {
    margin: 0 0 8px;
    color: var(--primary);
    font-family: var(--font-display);
    font-size: 2.5rem;
    font-weight: 800;
  }

  p {
    margin: 0;
    color: var(--text-2);
  }
</style>
