/**
 * The «Estoc» screen's texts and the menu editor's stock links, in short, informal Catalan. A stock item is shown by
 * its name (the Nestea): what's counted is the thing, whichever product sells it. Names go after a colon or a
 * preposition, never with an article (docs/plan.md › a11y).
 */
import { remaining } from '@/strings';

function plural(n: number, one: string, many: string): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

export const stockStrings = {
  title: 'Estoc',
  hubHint: (n: number) => (n === 0 ? 'Què queda de cada cosa' : plural(n, 'cosa comptada', 'coses comptades')),
  intro: 'Cada cosa té un sol compte, la venguis com la venguis.',
  of: (n: number) => `de ${String(n)}`,
  left: remaining,
  notCounted: 'Sense comptar',
  soldOut: 'Esgotat',
  countIt: 'Comptar',
  usedBy: 'Es ven com',
  unused: 'Encara no es ven enlloc.',
  perUnit: (n: number) => `×${String(n)}`,
  changeUses: 'Canviar',
  pickUses: 'Triar',
  usesAria: (name: string) => `On es ven: ${name}`,
  usesTitle: (name: string) => `On es ven: ${name}`,
  add: 'Afegir',
  addTitle: "Afegir a l'estoc",
  // «Afegir» starts by picking what to count from the menu
  pickTitle: 'Què vols comptar?',
  pickHint: "Pots triar-ne més d'un, com el Nestea del Refresc i el del Combinat.",
  search: 'Cercar al Menú',
  noMatch: 'Res amb aquest nom',
  next: 'Continuar',
  picked: (n: number) => plural(n, 'triat', 'triats'),
  moveAsk: (what: string) => `Canviar l'estoc de ${what}?`,
  moveDetail: (from: string) => `Ara es descompta de l'estoc: ${from}.`,
  noMenu: 'Primer afegeix productes al Menú',
  noMenuDetail: "Aquí triaràs què vols comptar d'entre el que es ven.",
  toMenu: 'Anar al Menú',
  name: 'Nom',
  namePlaceholder: 'Nestea',
  nameHint: 'El pots canviar.',
  nameMissing: 'Posa-hi un nom',
  nameTaken: "Ja n'hi ha una amb aquest nom",
  startCount: "Quantes n'hi ha?",
  startCountHint: '0 per marcar-ho esgotat. En blanc per comptar-ho després.',
  added: (name: string) => `Afegit a l'estoc: ${name}`,
  countTitle: 'Quantes en queden?',
  countHint: 'El que has comptat ara mateix.',
  countInvalid: 'Un número de 0 a 100.000',
  save: 'Desar',
  saved: (name: string, n: number) => `${name}: ${String(n)}`,
  stopCounting: 'Deixar de comptar',
  stopAsk: (name: string) => `Deixar de comptar: ${name}?`,
  stopDetail: 'Es podrà vendre sense límit.',
  stopYes: 'Sí, deixar-ho',
  stopped: (name: string) => `Sense comptar: ${name}`,
  conflict: "Algú l'ha canviat. Torna-ho a comptar.",
  oneLess: (name: string) => `Un menys: ${name}`,
  oneMore: (name: string) => `Un més: ${name}`,
  countAria: (name: string, n: number, initial: number | undefined) =>
    initial === undefined ? `${name}: ${remaining(n)}` : `${name}: ${remaining(n)} de ${String(initial)}`,
  setCountAria: (name: string) => `Posar el compte: ${name}`,
  nothing: 'No hi ha estoc per comptar',
  askManager: 'Demana a un responsable que prepari l’estoc.',
  empty: 'Encara no comptes res',
  emptyDetail: 'Tria del Menú què vols comptar, com el Nestea del Refresc i el del Combinat.',
  /** «Refresc · Nestea i Combinat · Nestea», «A, B i C». */
  list: (names: readonly string[]) =>
    names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} i ${names.at(-1) ?? ''}`,

  // The menu editor's links
  link: {
    section: 'Estoc',
    sectionAside: "d'on es descompta",
    tag: (name: string) => `Estoc: ${name}`,
    none: 'Cap',
    noItems: "Encara no hi ha res a l'estoc.",
    toStock: "Anar a l'estoc",
    pickTitle: (what: string) => `Estoc: ${what}`,
    pickHint: 'Cada un que es vengui en descomptarà.',
    quantity: 'Per unitat',
    quantityHint: 'Quantes en gasta cada un',
    change: 'Canviar',
    changeAria: (what: string) => `Canviar l'estoc de ${what}`,
    linkAsk: (what: string, item: string) => `Descomptar ${what} de l'estoc: ${item}?`,
    linkDetail: "Quan se n'acabi, sortirà esgotat a tot arreu.",
    unlinkAsk: (what: string) => `Deixar de descomptar ${what}?`,
    unlinkDetail: 'Es podrà vendre sense límit.',
    yes: 'Sí, canviar',
    linked: (item: string) => `Lligat a l'estoc: ${item}`,
    unlinked: "Deslligat de l'estoc",
    stockOut: "Esgotat per l'estoc",
  },
} as const;
