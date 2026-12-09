/**
 * The metrics' texts (W9, Metrics.dc.html): short, informal Catalan. Plurals and amounts are functions. GLOSSARY.md's
 * words: «comanda», «membre», «client», «responsable», «caixa», «invitació» (a give-away).
 */
import type { GiveAwayReason, PaymentMethod, PaymentProvider, RefundReason } from '@comandes/domain';

import { remainingVerb } from '@/strings';

function plural(n: number, one: string, many: string): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

export const ms = {
  title: 'Xifres',
  live: (time: string) => `En directe · actualitzat a les ${time}`,
  stale: (time: string) => `Sense connexió · dades de les ${time}`,
  failed: 'No hem pogut carregar les xifres.',
  retry: 'Tornar-ho a provar',
  tabs: { live: 'En directe', report: 'Informe' },
  tabsLabel: 'Què vols veure',

  asMember: 'Veure com a membre',
  asMemberOn: 'Ara veus el que veu un membre: sense imports',
  asMemberOff: 'Amaga els imports, com ho veu qui no és responsable',

  income: 'Ingressos',
  managersOnly: 'Només responsables',
  byMethod: 'Per mètode',
  methods: {
    customerPhone: 'Mòbil del client',
    tapToPay: 'Tap to Pay',
    externalTerminal: 'Datàfon',
    cash: 'Efectiu',
  } satisfies Record<PaymentMethod, string>,
  /** Who took the payments on the customer's phone (ADR 0015): the report splits them, to check each one's panel. */
  providers: { stripe: 'Stripe', paycomet: 'Paycomet', redsys: 'Redsys' } satisfies Record<PaymentProvider, string>,
  noIncome: 'Encara no hi ha cap cobrament.',

  waiting: 'Comandes esperant',
  waitingHint: 'fetes, encara no llestes',
  averageTime: 'Temps mitjà',
  averageHint: 'de feta a llesta',
  noTime: 'Encara no',
  ready: 'Llestes',
  handedOver: 'Lliurades',
  cancelled: 'Cancel·lades',

  top: 'Més venuts',
  units: 'unitats',
  noSales: "Encara no s'ha venut res.",
  unitsAria: (name: string, units: number) => `${name}: ${plural(units, 'unitat', 'unitats')}`,

  recon: 'Com surt el total',
  collected: 'Cobrat',
  refunded: 'Retornat',
  total: 'Total',
  giveAways: 'Invitacions, que no sumen',
  giveAwaysTitle: 'Invitacions',
  giveAwaysToWhom: 'a qui',
  noGiveAways: 'Encara cap invitació.',
  byCollaborator: 'Per col·laborador',
  giveAwayUnits: (n: number) => plural(n, 'unitat', 'unitats'),

  stock: 'Estoc dels productes limitats',
  stockHint: 'Avís als responsables a 5',
  left: 'queden',
  noLimited: 'Cap producte limitat ara mateix.',
  leftAria: (name: string, n: number) => `${name}: en ${remainingVerb(n)} ${String(n)}`,

  channel: 'Qui fa les comandes',
  customers: 'Clients, des del seu mòbil',
  members: 'Membres',
  channelLine: (who: string, share: string | undefined, n: number) =>
    `${who}${share === undefined ? '' : ` · ${share}`} · ${plural(n, 'comanda', 'comandes')}`,
  noOrders: 'Encara cap comanda.',

  // Links
  sheet: 'Obrir el full de Google',
  sheetSync: 'Crear i obrir el full',
  sheetSyncAsk: 'Actualitzar el full de Google?',
  sheetSyncDetail: "S'hi escriuen les xifres d'ara. També s'actualitza sol cada 5 minuts.",
  sheetSyncYes: 'Sí, actualitzar',
  sheetOpening: "S'obre el full de Google · s'actualitza cada 5 minuts",
  csv: 'Descarregar el CSV',
  csvDone: (file: string) => `Descarregant ${file}`,
  csvShare: 'Informe en CSV',
  reportLinks: 'Informe',

  // The report
  report: {
    title: 'Informe',
    final: 'Informe final',
    provisional: 'Informe provisional',
    provisionalHint: "Serà final quan l'esdeveniment estigui tancat i totes les caixes comptades.",
    generated: (time: string) => `Fet a les ${time}`,
    unitsSold: 'Unitats venudes',
    byEntry: 'Vendes per producte',
    entryLine: (units: number, giveAways: number) =>
      giveAways === 0
        ? plural(units, 'unitat', 'unitats')
        : `${plural(units, 'unitat', 'unitats')} · ${plural(giveAways, 'invitada', 'invitades')}`,
    byMethod: 'Per mètode de pagament',
    methodLine: (count: number, refunds: string | undefined) =>
      refunds === undefined
        ? plural(count, 'pagament', 'pagaments')
        : `${plural(count, 'pagament', 'pagaments')} · retornat ${refunds}`,
    byMember: 'Per membre',
    memberLine: (orders: number) => plural(orders, 'comanda', 'comandes'),
    byStation: 'Per estació',
    stationLine: (orders: number, units: number) =>
      `${plural(orders, 'comanda', 'comandes')} · ${plural(units, 'unitat', 'unitats')}`,
    byCashBox: 'Caixes',
    boxExpected: (expected: string) => `Esperat ${expected}`,
    boxCounted: (counted: string, expected: string) => `Comptat ${counted} · esperat ${expected}`,
    notCounted: 'Per comptar',
    giveAways: 'Invitacions',
    giveAwayReasons: {
      member: 'Membres',
      collaborator: 'Col·laboradors',
      customer: 'Clients',
      prize: 'Premis',
      invitation: 'Cortesies',
      other: 'Altres',
    } satisfies Record<GiveAwayReason, string>,
    giveAwayLine: (quantity: number) => plural(quantity, 'unitat', 'unitats'),
    byCollaborator: 'Invitacions per col·laborador',
    refunds: 'Retorns',
    refundReasons: {
      idCheckFailed: 'No ha passat el DNI',
      orderCancelled: 'Comanda cancel·lada',
      lineRemoved: 'Línia treta',
      givenAway: 'Invitada després de pagar',
      overpaid: 'Pagat de més',
      mistake: 'Error',
      complaint: 'Queixa',
      other: 'Altres',
    } satisfies Record<RefundReason, string>,
    refundLine: (count: number) => plural(count, 'retorn', 'retorns'),
    vat: 'IVA',
    vatLine: (base: string, vat: string) => `Base ${base} · IVA ${vat}`,
    vatRate: (rate: number) => `${String(rate).replace('.', ',')} %`,
    unpaid: 'Tancades sense cobrar',
    unpaidLine: (number: number | undefined) => (number === undefined ? 'Comanda' : `Comanda ${String(number)}`),
    none: 'Res.',
    empty: 'Encara no hi ha informe.',
  },
} as const;
