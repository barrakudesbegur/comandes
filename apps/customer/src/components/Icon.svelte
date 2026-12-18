<script lang="ts" module>
  /** Stroke icons from the mockups, drawn in `currentColor`. */
  const PATHS = {
    back: ['M19 12H6M11 6l-6 6 6 6'],
    forward: ['M5 12h13M13 6.5l5.5 5.5-5.5 5.5'],
    close: ['M6 6l12 12M18 6L6 18'],
    plus: ['M12 5.5v13M5.5 12h13'],
    minus: ['M5.5 12h13'],
    check: ['M5 12.5l4.5 4.5L19 7.5'],
    pause: ['M9 6v12M15 6v12'],
    table: ['M3 9h18M6 9v10M18 9v10M9 9V6h6v3'],
    sound: ['M4 9v6h4l5 4V5L8 9H4z', 'M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12'],
    bell: ['M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z', 'M10 20.5a2 2 0 0 0 4 0'],
    ring: [
      'M12 4a5 5 0 0 0-5 5v3.5L5.5 15h13L17 12.5V9a5 5 0 0 0-5-5z',
      'M10 18a2 2 0 0 0 4 0',
      'M12 2v2',
      'M2.5 8.5a9 9 0 0 1 2-4',
      'M21.5 8.5a9 9 0 0 0-2-4',
    ],
    card: ['M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 'M3 10h18M7 15h4'],
    lock: [
      'M6.5 11h11a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 18.5v-6A1.5 1.5 0 0 1 6.5 11z',
      'M8.5 11V8a3.5 3.5 0 0 1 7 0v3',
    ],
    mug: ['M6 3h11l-1.5 18h-8L6 3z', 'M6.4 8h10.2', 'M17 10h1.5a2.5 2.5 0 0 1 0 5H16.6'],
    offline: ['M2 8.5a15 15 0 0 1 20 0', 'M5.5 12a10 10 0 0 1 13 0', 'M9 15.5a5 5 0 0 1 6 0', 'M3 3l18 18'],
    share: ['M12 15V3M7.5 7.5 12 3l4.5 4.5', 'M5 11v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8'],
    food: ['M4.5 6.5C9.5 4 14.5 4 19.5 6.5L12 21z', 'M6.4 9.8c3.7-1.5 7.5-1.5 11.2 0'],
    grid: [
      'M7.5 4h9A3.5 3.5 0 0 1 20 7.5v9a3.5 3.5 0 0 1-3.5 3.5h-9A3.5 3.5 0 0 1 4 16.5v-9A3.5 3.5 0 0 1 7.5 4z',
      'M9.4 4v16M14.6 4v16M4 9.4h16M4 14.6h16',
    ],
    expand: ['M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'],
    /** A banknote: «Efectiu». */
    banknote: [
      'M3.5 7h17A1.5 1.5 0 0 1 22 8.5v8a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 16.5v-8A1.5 1.5 0 0 1 3.5 7z',
      'M12 15a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
      'M5.5 10v5M18.5 10v5',
    ],
    /**
     * A card terminal, its screen and one row of keys: «Datàfon». Drawn for the pay cards' 2.2 stroke, with two units of
     * clear space between its parts (the user, 18 Dec: the one before was crammed).
     */
    terminal: [
      'M7.2 2h9.6A3.2 3.2 0 0 1 20 5.2v13.6a3.2 3.2 0 0 1-3.2 3.2H7.2A3.2 3.2 0 0 1 4 18.8V5.2A3.2 3.2 0 0 1 7.2 2z',
      'M9.1 5.9h5.8a1.2 1.2 0 0 1 1.2 1.2v3.3a1.2 1.2 0 0 1-1.2 1.2H9.1a1.2 1.2 0 0 1-1.2-1.2V7.1a1.2 1.2 0 0 1 1.2-1.2z',
      'M8 16.8h.01M12 16.8h.01M16 16.8h.01',
    ],
    phone: [
      'M8.5 3h7A1.5 1.5 0 0 1 17 4.5v15a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 7 19.5v-15A1.5 1.5 0 0 1 8.5 3z',
      'M11 18h2',
    ],
  } as const;

  export type IconName = keyof typeof PATHS;
</script>

<script lang="ts">
  interface Props {
    name: IconName;
    size?: number;
    stroke?: number;
  }

  const { name, size = 20, stroke = 2.6 }: Props = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width={stroke}
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  {#each PATHS[name] as d (d)}
    <path {d} />
  {/each}
</svg>
