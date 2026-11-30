/** «Tancar l'esdeveniment»: the closing wizard's texts (CloseEvent.dc.html). Re-exported as `m.close`. */
import { formatEur, type Cents } from '@comandes/domain';

function plural(n: number, one: string, many: string): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

export const closeStrings = {
  title: 'Tancament',
  closedTitle: 'Tancat',
  report: "L'informe",
  reopenAsk: (name: string) => `Tornar a obrir ${name}?`,
  reopenDetail: "Serveix per corregir un error. Queda registrat qui l'ha tornat a obrir.",
  reopenYes: 'Sí, obrir',
  reopen: 'Tornar-lo a obrir',
  reopened: 'Esdeveniment obert de nou',

  steps: { orders: 'Comandes', boxes: 'Caixes', report: 'Informe' },
  stepsLabel: "Passos per tancar l'esdeveniment",
  stepDone: 'fet',
  stepNow: 'ara',
  continue: 'Continuar',

  notOpen: "L'esdeveniment encara no està obert",
  notOpenDetail: 'Només es pot tancar un esdeveniment obert.',
  toManage: 'Tornar a les eines',

  // Step 1
  leftovers: (n: number) =>
    n === 0
      ? 'Cap comanda oberta'
      : `${plural(n, 'comanda encara oberta', 'comandes encara obertes')}: es tancaran com a lliurades`,
  noLeftovers: 'Totes les comandes estan lliurades o cancel·lades.',
  orderTitle: (number: number | undefined, amount: Cents, unpaid: boolean) =>
    `${number === undefined ? 'Comanda' : `Comanda ${String(number)}`} · ${unpaid ? `per cobrar ${formatEur(amount)}` : formatEur(amount)}`,
  paid: 'Pagada',
  chargeFirst: 'Cobrar-la abans de tancar',
  chargeHint: 'Si no, es tancarà sense cobrar.',
  awaitingNote: 'Les comandes que esperen el pagament al mòbil del client caduquen.',
  pickup: 'Recollida',
  onTheSpot: 'Ara',
  table: (label: string) => `Taula ${label}`,

  // Step 2
  countEach: 'Compta cada caixa',
  countedOf: (counted: number, total: number) => `${String(counted)} de ${String(total)} comptades`,
  noActivity: 'Sense moviments: no cal comptar-la',
  toReport: "Continuar a l'informe",
  missing: (n: number) => (n === 1 ? 'Falta 1 caixa per comptar' : `Falten ${String(n)} caixes per comptar`),

  // Step 3
  backToBoxes: 'Caixes',
  backToOrders: 'Comandes',
  reportReady: 'Informe llest',
  closedOrders: 'Comandes tancades com a lliurades',
  boxesCounted: 'Caixes comptades',
  ofTotal: (counted: number, total: number) => `${String(counted)} de ${String(total)}`,
  cashExpected: 'Efectiu esperat',
  cashCounted: 'Efectiu comptat',
  cashDifference: 'Diferència de caixa',
  whenClosing: 'En tancar-lo:',
  consequences: [
    'Els dispositius compartits caduquen.',
    "S'acaben les invitacions només per a aquest esdeveniment.",
    'Ja no es poden fer comandes. Un responsable el pot tornar a obrir per corregir un error.',
  ],
  close: "Tancar l'esdeveniment",
  closeAsk: (name: string) => `Tancar ${name}?`,
  closeDetail:
    "Ja no es podran fer comandes ni cobrar. Els dispositius compartits caduquen i s'acaben les invitacions només per a aquest esdeveniment.",
  closeYes: 'Sí, tancar',

  // Closed
  closed: 'Esdeveniment tancat',
  closedLine: (name: string, time: string | undefined) =>
    time === undefined ? `${name} · tancat` : `${name} · tancat a les ${time}`,
} as const;
