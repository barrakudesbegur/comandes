/**
 * The orders feature's texts (Comandes, Per portar, the handover, Jo), in short, informal Catalan, with GLOSSARY.md's
 * words: «comanda», «membre», «responsable», «lliurar». Plurals and amounts are functions. The order statuses and
 * payment pills are in src/strings.ts (`t.orders`), shared with the bar view.
 */
import {
  formatEur,
  type Cents,
  type EventLogEntryType,
  type GiveAwayReason,
  type PaymentMethod,
  type PaymentProvider,
  type RefundRoute,
} from '@comandes/domain';

import type { GroupKey, PaymentGroup, SortKey, StatusStage } from './arrange.ts';
import type { FindScope, PersonRole } from './find.ts';
import type { Destination, OrderFilter } from './model.ts';

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** «10, 11, 12 i 🌵». */
export function joinCa(items: readonly string[]): string {
  if (items.length < 2) return items.join('');
  return `${items.slice(0, -1).join(', ')} i ${items.at(-1) ?? ''}`;
}

const eur = (amount: Cents): string => formatEur(amount);

/** «ara mateix», «fa 6 min», «fa 1 h 5 min». */
function ago(minutes: number): string {
  if (minutes < 1) return 'ara mateix';
  if (minutes < 60) return `fa ${String(minutes)} min`;
  const rest = minutes % 60;
  return `fa ${String(Math.floor(minutes / 60))} h${rest === 0 ? '' : ` ${String(rest)} min`}`;
}

function capitalized(text: string): string {
  return text.charAt(0).toLocaleUpperCase('ca') + text.slice(1);
}

/** «torna 3,00 € de la teva caixa», inside a sentence. */
function refundPhrase(route: RefundRoute, amount: Cents, ownBox: boolean): string {
  switch (route) {
    case 'cashBox':
      return `torna ${eur(amount)} ${ownBox ? 'de la teva caixa' : 'de la caixa'}`;
    case 'externalTerminal':
      return `torna ${eur(amount)} amb el datàfon`;
    case 'stripe':
    case 'paycomet':
    case 'redsys':
      return `es retornen ${eur(amount)} a la targeta del client`;
  }
}

/**
 * Who took a payment on the customer's phone, as the order detail names it («Al mòbil del client 8,00 € · Redsys»): the
 * name the manager's setting uses too, and the bank panel's, where a member would look the payment up (ADR 0017).
 */
const providers = { stripe: 'Stripe', paycomet: 'Paycomet', redsys: 'Redsys' } as const satisfies Record<
  PaymentProvider,
  string
>;

/** «Comanda 12», or «Venda al moment» for one handed over on the spot. */
function orderTitle(n: number | undefined): string {
  return n === undefined ? 'Venda al moment' : `Comanda ${String(n)}`;
}

/** «la comanda 12», inside a sentence. */
function theOrder(n: number | undefined): string {
  return n === undefined ? 'la comanda' : `la comanda ${String(n)}`;
}

export const s = {
  number: (n: number | undefined) => (n === undefined ? '—' : String(n)),
  orderTitle,
  theOrder,

  where: (destination: Destination): string => {
    switch (destination.kind) {
      case 'table':
        return `Taula ${destination.label}`;
      case 'place':
        return destination.place;
      case 'pickup':
        // Where the customer said they'd be (ADR 0014): «Recollida · taula B3».
        return destination.spot === undefined
          ? 'Recollida'
          : `Recollida · ${destination.spot.kind === 'table' ? `taula ${destination.spot.label}` : destination.spot.place}`;
      case 'onTheSpot':
        return 'Ara';
    }
  },

  /** «Portar-la» (ADR 0014): a pickup brought to the customer instead. */
  bring: {
    action: 'Portar-la',
    aria: (n: number | undefined, where: string) =>
      n === undefined ? `Portar-la: ${where}` : `Portar la comanda ${String(n)}: ${where}`,
    /** The member took it: it's in «Les que portes» now. */
    done: (n: number | undefined) => (n === undefined ? 'La portes tu' : `La ${String(n)} la portes tu`),
    /** The detail of a pickup with nowhere to go: the table picker's title. */
    where: 'On és?',
    hint: 'Si no ve a buscar-la, porta-la-hi tu.',
    /** A delivery that was a pickup. */
    wasPickup: 'Era per recollir',
  },

  /** How the customer says they'll pay at handover (paying.ts). */
  paying: {
    card: 'Amb targeta',
    cash: 'En efectiu',
    exact: 'En efectiu, import just',
    cashWith: (cash: Cents, change: Cents) =>
      `En efectiu amb ${formatEur(cash, { decimals: 'whenNeeded' })} · porta ${eur(change)} de canvi`,
    aria: (how: string) => `Com pagarà: ${how}`,
  },

  /** An order on hold (ADR 0018): collected before it's prepared. */
  collect: {
    title: 'Cobrar abans de preparar',
    detail: 'La barra no les fa fins que estiguin pagades.',
    /** Its status, instead of «Rebuda». */
    status: 'Esperant el cobrament',
    /** A station's ticket while it's held, instead of «En preparació». */
    ticket: 'Esperant el cobrament',
    waits: (minutes: number) => (minutes < 1 ? 'ara mateix' : `espera fa ${String(minutes)} min`),
    go: 'Hi vaig',
    goAria: (n: number | undefined, where: string) => `Vaig a cobrar ${theOrder(n)}: ${where}`,
    gone: 'La resta ja veu que hi vas tu',
    goesNow: (name: string) => `Hi va ${name}`,
    goes: (name: string, since: string) => `Hi va ${name} · ${since}`,
    youGo: 'Hi vas tu',
    /** What's ready already goes with whoever collects: a bingo card. */
    bring: (lines: readonly string[]) => `Porta-li: ${joinCa(lines)}`,
    release: 'Preparar igualment',
    released: (n: number | undefined) => `${orderTitle(n)}: ja es prepara, per cobrar en lliurar-la`,
    notThere: 'No hi és',
    notThereAria: (n: number | undefined) => `No hi ha ningú: rebutjar ${theOrder(n)}`,
    charged: (n: number | undefined) => `${orderTitle(n)} cobrada. Ja es prepara.`,
    open: (n: number | undefined, where: string) =>
      n === undefined ? `Obrir la comanda, ${where}` : `Obrir la comanda ${String(n)}, ${where}`,
    bannerTitle: 'Esperant el cobrament',
    bannerDetail: 'No es prepara fins que estigui pagada.',
    /** On an unpaid order that's being prepared. */
    hold: 'Cobrar abans de preparar',
    held: (n: number | undefined) => `${orderTitle(n)}: primer es cobra`,
  },

  /** «Canviar destí»: the customer sat down, changed tables, or will collect it. */
  move: {
    action: 'Canviar destí',
    title: 'On va ara?',
    elsewhere: 'A una altra taula o lloc',
    pickup: 'Recollir a la barra',
    toTable: (label: string) => `Ara va a la taula ${label}`,
    toPlace: (place: string) => `Ara va a: ${place}`,
    toPickup: 'Ara es recull a la barra',
  },

  filters: {
    label: 'Filtres',
    names: {
      all: 'Totes',
      mine: 'Meves',
      unpaid: 'Sense pagar',
      closed: 'Tancades',
    } satisfies Record<OrderFilter, string>,
  },

  list: {
    empty: 'No hi ha cap comanda oberta amb aquest filtre.',
    emptyClosed: 'Encara no hi ha cap comanda tancada.',
    emptyAll: 'No hi ha cap comanda oberta.',
    emptyDetail: 'Les noves sortiran aquí al moment.',
    noLines: 'Sense línies',
    open: (n: number | undefined, where: string) =>
      n === undefined ? `Obrir la venda al moment, ${where}` : `Obrir la comanda ${String(n)}, ${where}`,
    loading: 'Carregant les comandes…',
    failed: "No s'han pogut carregar.",
  },

  detail: {
    back: 'Comandes',
    byMember: (name: string, time: string) => `Feta per ${name} a les ${time}`,
    byCustomer: (time: string) => `Des del mòbil del client a les ${time}`,
    customerName: (name: string) => `Es diu ${name}`,
    cancelled: 'Cancel·lada. Ja no surt a la llista de comandes obertes.',
    cancelledReason: (reason: string) => `Cancel·lada: ${reason}`,
    closedPaid: 'Lliurada i pagada. Ja no surt a la llista de comandes obertes.',
    closedOwing: "Ja està lliurada, però encara s'ha de cobrar.",
    expired: 'Caducada: no es va pagar a temps.',
    charge: 'Cobrar',
    deliver: 'Lliurar',
    notReady: 'Encara no hi ha res llest. Marca-ho «Llest» aquí sota, o a la barra.',
    partNote: 'Ja en té una part. La resta, quan estigui llesta.',
    lines: 'Línies',
    stations: 'Preparació',
    ticketPreparing: 'En preparació',
    ticketReady: 'Llesta',
    ticketPart: (ready: number, total: number) => `${String(ready)} de ${String(total)} llestes`,
    markReady: 'Llest',
    undoReady: 'Desfer',
    markReadyAria: (station: string) => `${station}: marcar com a llesta`,
    undoReadyAria: (station: string) => `${station}: tornar a preparació`,
    readyToast: (station: string) => `${station}: llesta`,
    unreadyToast: (station: string) => `${station}: torna a preparació`,
    lineProgress: { preparing: 'En preparació', ready: 'Llest', taken: 'De camí', handedOver: 'Lliurat' },
    /** A line a member carries (ADR 0012). */
    takenBy: (name: string) => `De camí · ${name}`,
    handedOverAt: (time: string) => `Lliurat ${time}`,
    reject: 'Rebutjar',
    payments: 'Pagaments',
    history: 'Historial',
    noPayments: "Encara no s'ha cobrat res.",
    total: 'Total',
    paid: 'Pagat',
    refunded: 'Retornat',
    owed: 'Per cobrar',
    removeLine: 'Treure línia',
    giveAwayLine: 'Invitar línia',
    cancel: 'Cancel·lar la comanda',
    removedTag: (reason: string) => `Treta · ${reason}`,
    giveAwayTag: (reason: string) => `Invitació · ${reason}`,
    paidKind: 'Cobrat',
    pendingKind: 'Pendent',
    refundKind: 'Retornat',
    notFound: 'No trobem aquesta comanda.',
    approvedBy: (name: string) => `aprovat per ${name}`,
    /** In the history, how long after placing a step came. */
    after: (minutes: number) => (minutes < 1 ? 'al moment' : `+${String(minutes)} min`),
    /**
     * Under a payment on a bank's page: its reference (PAYCOMET's, or Redsys's order number), to find it in the bank's
     * panel (docs/ops/runbook.md).
     */
    bankRef: (reference: string) => `Ref. ${reference}`,
  },

  /**
   * «Cercar» (docs/plan-order-finder.md): any order of the event, by what the customer or a colleague says, and what's
   * going on with it now.
   */
  find: {
    title: 'Cercar comandes',
    /** The bar's header button, and the magnifier on Comandes. */
    open: 'Cercar',
    openAria: 'Cercar una comanda',
    close: 'Tancar la cerca',
    field: 'Número, taula, nom o hora',
    fieldAria: 'Cercar una comanda: número, taula, nom, hora, import o referència',
    pad: 'Números',
    scopes: {
      label: 'Quines',
      names: {
        all: 'Totes',
        live: 'En curs',
        unpaid: 'Sense pagar',
        handedOver: 'Lliurades',
        cancelled: 'Cancel·lades',
      } satisfies Record<FindScope, string>,
    },
    recent: 'Vistes fa poc',
    recentClear: 'Esborrar',
    recentClearAria: 'Esborrar les comandes vistes fa poc',
    latest: 'Les últimes',
    count: (n: number) => (n === 1 ? '1 comanda' : `${String(n)} comandes`),
    /** The first answer once the results settle, for screen readers. */
    countAria: (n: number) =>
      n === 0 ? 'Cap comanda' : n === 1 ? '1 comanda trobada' : `${String(n)} comandes trobades`,
    none: (query: string) => `Cap comanda amb «${query.trim()}»`,
    noneHere: 'Cap comanda aquí.',
    hint: "Prova el número, la taula, un nom, l'hora (21:15), l'import (7,50) o la referència del pagament.",
    moreInAll: (n: number) => `${String(n)} més a Totes`,
    more: "Veure'n més",
    loadingAll: 'Carregant les tancades…',
    offline: 'Sense connexió: cerco entre les que té aquest aparell.',
    failedAll: "No s'han pogut carregar les tancades. Cerco entre les que té aquest aparell.",
    ago,
    /** Where it is now, in one sentence (find.ts › OrderNow). */
    now: {
      preparing: (stations: string, since: string) => `Es prepara a ${stations} · ${since}`,
      preparingAnywhere: (since: string) => `Es prepara · ${since}`,
      /** On hold (ADR 0018): nobody makes it yet. */
      held: (since: string) => `Esperant el cobrament · ${since}`,
      heldGoing: (name: string, since: string) => `${name} la va a cobrar · ${since}`,
      partReady: 'una part llesta',
      partHandedOver: 'una part lliurada',
      readyPickup: (stations: string, since: string) => `Llesta a ${stations}, per recollir · ${since}`,
      readyDelivery: (stations: string, since: string) => `Llesta a ${stations}, per portar · ${since}`,
      readyHere: (stations: string, since: string) => `Llesta a ${stations} · ${since}`,
      ready: (since: string) => `Llesta · ${since}`,
      /** Its pill already says «De camí · Pau»: this says since when. */
      taken: (name: string, since: string) => `La porta ${name} · ${since}`,
      handedOver: (time: string | undefined, name: string | undefined) =>
        ['Lliurada', ...(time === undefined ? [] : [`a les ${time}`])].join(' ') +
        (name === undefined ? '' : ` · ${name}`),
      cancelled: (rejected: boolean, time: string | undefined, reason: string | undefined) =>
        [rejected ? 'Rebutjada' : 'Cancel·lada', ...(time === undefined ? [] : [`a les ${time}`])].join(' ') +
        (reason === undefined ? '' : `: ${reason}`),
      expired: 'Caducada: no es va pagar a temps',
    },
    /** Beside a result, why it's there when the row doesn't show it. */
    why: {
      placed: (name: string) => `Feta per ${name}`,
      charged: (name: string) => `Cobrada per ${name}`,
      carried: (name: string) => `Portada per ${name}`,
      handedOver: (name: string) => `Lliurada per ${name}`,
      refunded: (name: string) => `Retorn de ${name}`,
      gaveAway: (name: string) => `Invitació de ${name}`,
      givenTo: (name: string) => `Invitació per a ${name}`,
      cancelled: (name: string) => `Cancel·lada per ${name}`,
    } satisfies Record<PersonRole, (name: string) => string>,
    reference: (reference: string) => `Ref. ${reference}`,
    placedAt: (time: string) => `Feta a les ${time}`,
    handedOverAt: (time: string) => `Lliurada a les ${time}`,
    /** A result for screen readers: «Comanda 23. Llesta a Barra, per recollir, fa 3 min. Taula 12. 2 Estrelles.» */
    rowAria: (title: string, now: string, where: string, lines: string) =>
      [title, now.replaceAll(' · ', ', '), where, lines].filter((part) => part !== '').join('. '),
  },

  /** «Ordena i agrupa» (arrange.ts): one control before the filters, its choice kept on this device. */
  arrange: {
    button: 'Ordena i agrupa',
    /** The control when something other than the default is chosen: what it's doing, in short. */
    active: (label: string) => `Ordena i agrupa: ${label}`,
    sortTitle: 'Ordena',
    groupTitle: 'Agrupa',
    sorts: {
      newest: 'Més noves',
      oldest: 'Més antigues',
      number: 'Número',
      waiting: 'Espera més',
      amount: 'Import',
    } satisfies Record<SortKey, string>,
    /** «Més noves» while something is typed: the best match comes first. */
    newestHint: 'Amb una cerca, primer les que hi coincideixen més.',
    groups: {
      none: 'Sense grups',
      table: 'Per taula',
      status: 'Per estat',
      station: 'Per estació',
      member: 'Per membre',
      payment: 'Per pagament',
    } satisfies Record<GroupKey, string>,
    tableHint: 'Per taula mostra el mapa: toca una taula per veure les seves comandes.',
    reset: 'Per defecte',
    status: {
      held: 'Esperant el cobrament',
      preparing: 'Es preparen',
      ready: 'Llestes',
      taken: 'De camí',
      handedOver: 'Lliurades',
      cancelled: 'Cancel·lades',
    } satisfies Record<StatusStage, string>,
    payment: {
      owing: 'Per cobrar',
      paid: 'Pagades',
      refunded: 'Amb retorn',
      nothingDue: 'Res a cobrar',
    } satisfies Record<PaymentGroup, string>,
    noStation: 'Sense estació',
    customers: 'Des del mòbil del client',
    count: (n: number) => (n === 1 ? '1 comanda' : `${String(n)} comandes`),
  },

  /** «Taules»: the map with what's at each table, and a table's sheet (tables.ts). */
  tables: {
    map: 'Mapa de taules',
    legend: 'Llegenda',
    stage: {
      idle: 'Sense comandes',
      held: 'Esperant el cobrament',
      preparing: 'Es prepara',
      ready: 'Llesta',
      taken: 'De camí',
      done: 'Servida',
    },
    owes: 'Per cobrar',
    /** What screen readers hear for a table on the map. */
    aria: (label: string, stage: string, owed: string | undefined) =>
      [`Taula ${label}`, stage, ...(owed === undefined ? [] : [`falta cobrar ${owed}`])].join(', '),
    title: (label: string) => `Taula ${label}`,
    open: (label: string) => `Taula ${label}`,
    openAria: (label: string) => `Obrir la taula ${label}: les seves comandes i el que s'hi ha servit`,
    summary: (open: number, owed: string | undefined, last: string | undefined) =>
      [
        open === 0 ? 'Res en curs' : open === 1 ? '1 en curs' : `${String(open)} en curs`,
        ...(owed === undefined ? [] : [`falta cobrar ${owed}`]),
        ...(last === undefined ? [] : [`última a les ${last}`]),
      ].join(' · '),
    now: 'Ara',
    earlier: 'Abans',
    none: 'Cap comanda en aquesta taula encara.',
    noneNow: 'Res en curs.',
    noMap: "L'esdeveniment encara no té mapa: les taules surten a la llista.",
  },

  /**
   * `tapName` is what the platform calls Tap to Pay (selling's TAP_TO_PAY_NAME): «Tap to Pay en iPhone» on iPhone,
   * never shortened there (Apple's review guide, Marketing › editorial rules), «Tap to Pay» on Android.
   */
  methods: (tapName: string): Record<PaymentMethod, string> => ({
    customerPhone: 'Al mòbil del client',
    tapToPay: tapName,
    externalTerminal: 'Datàfon',
    cash: 'Efectiu',
  }),

  /** «Pagada amb Tap to Pay en iPhone». `tapName` as for `methods`. */
  paidWith: (tapName: string): Record<PaymentMethod, string> => ({
    customerPhone: 'amb el mòbil del client',
    tapToPay: `amb ${tapName}`,
    externalTerminal: 'amb el datàfon',
    cash: 'en efectiu',
  }),

  providers,

  refundVia: {
    stripe: 'a la targeta del client',
    paycomet: 'a la targeta del client',
    redsys: 'a la targeta del client',
    cashBox: 'de la caixa',
    externalTerminal: 'al datàfon',
  } satisfies Record<RefundRoute, string>,

  removalReasons: {
    idCheckFailed: 'sense DNI',
    cancelled: 'no la vol',
    mistake: 'error',
    other: 'un altre motiu',
  },

  giveAwayReasons: {
    member: 'Membre',
    collaborator: 'Col·laborador',
    customer: 'Client',
    prize: 'Premi',
    invitation: 'Cortesia',
    other: 'Una altra',
  } satisfies Record<GiveAwayReason, string>,

  history: {
    'order.created': 'Creada',
    'order.placed': 'Rebuda',
    'order.ticket_ready': 'Llesta a una estació',
    'order.ticket_unready': 'Desfet «Llest»',
    'order.ready': 'Llesta',
    'order.unready': 'Torna a preparació',
    'order.taken': 'De camí',
    'order.lines_handed_over': 'Part lliurada',
    'order.handed_over': 'Lliurada',
    'order.cancelled': 'Cancel·lada',
    'order.expired': 'Caducada',
    'order.line_removed': 'Línia treta',
    'order.line_given_away': 'Línia invitada',
    'order.payment_updated': 'Pagament',
    'order.held': 'Primer es cobra',
    'order.released': 'Ja es pot preparar',
    'order.hold_claimed': 'Van a cobrar-la',
    'order.hold_reminded': 'Segon avís per cobrar-la',
    'order.handover_payment_changed': 'Com pagarà',
    /** A pickup a member brings (ADR 0014) reads `historyBrought`. */
    'order.handover_changed': 'Destí canviat',
    'payment.created': 'Cobrament',
    'payment.updated': 'Cobrada',
    'refund.created': 'Retorn',
    'refund.updated': 'Retornada',
  } satisfies Partial<Record<EventLogEntryType, string>>,
  historyBrought: 'Es porta al client',
  historyOther: 'Canvi',
  /** A charge that failed, was cancelled or gave way to another try. */
  historyNotCharged: 'Cobrament no fet',
  historyNotRefunded: 'Retorn no fet',
  fromCustomer: 'des del mòbil del client',

  // Sheets ----------------------------------------------------------------------------------------------------------

  handover: {
    title: (n: number | undefined) => `Lliurar ${theOrder(n)}`,
    yours: 'Te la portes tu',
    yoursPart: 'En portes una part',
    takenBy: (name: string) => `La porta ${name}`,
    /** Next to the no-under-18 sign. We trust the customer: the DNI only when the member doubts. */
    askId: 'Si dubtes, demana el DNI',
    askIdDetail: (lines: readonly string[]) => `Porta alcohol: ${joinCa(lines)}.`,
    delivered: 'Lliurat',
    failedId: 'No ha passat el DNI',
    nothingLeft: 'Fet, no queda res per lliurar',
    paidInfo: (method: string, total: Cents) => `Pagada ${method} · ${eur(total)}`,
    chargeOnHandover: 'Es cobra en lliurar-la',
    total: 'Total',
    totalWithoutAlcohol: "Total sense l'alcohol",
    removedTag: 'Treta · sense DNI',
    refundCash: (amount: Cents, own: boolean) => `Torna ${eur(amount)} ${own ? 'de la teva caixa' : 'de la caixa'}`,
    refundCashDetail: 'Dona-li els diners en mà. Queda apuntat a la caixa, i no cal cap responsable.',
    refundCard: (amount: Cents) => `Es retornen ${eur(amount)} a la targeta del client`,
    refundCardDetail: 'Es fa sol, i no cal cap responsable.',
    refundTerminal: (amount: Cents) => `Torna ${eur(amount)} amb el datàfon`,
    refundTerminalDetail: 'Queda apuntat, i no cal cap responsable.',
    notPaid: 'No estava pagada: no cal tornar res',
    notPaidDetail: (owed: Cents) => (owed > 0 ? `Ara només cal cobrar ${eur(owed)}.` : 'No queda res per cobrar.'),
    rest: (lines: readonly string[]) => `Lliura-li la resta: ${joinCa(lines)}.`,
    restNone: 'No queda res per lliurar.',
    chargeAndDeliver: 'Primer es lliura el que has triat, i després es cobra.',
    notReady: 'Encara no hi ha res llest. Si ja ho portes, marca què li dones.',
    pickTitle: 'Què li dones?',
    pickHint: 'Marca el que portes. La resta queda per després.',
    already: 'Ja ho té',
    preparing: 'En preparació',
    ready: 'Llest',
    lineTakenBy: (name: string) => `De camí · ${name}`,
    pickAria: (line: string, on: boolean) => `${line}: ${on ? 'li dones ara' : 'no ara'}`,
    deliverSome: (n: number) => `Lliurar (${String(n)})`,
    deliverAndCharge: (amount: Cents) => `Lliurar i cobrar ${eur(amount)}`,
    pickNothing: 'Tria què li dones',
    restLater: (lines: readonly string[]) => `Queda per després: ${joinCa(lines)}.`,
    donePart: (n: number | undefined) => `${orderTitle(n)}: una part lliurada.`,
    done: (n: number | undefined) => `${orderTitle(n)} lliurada.`,
    doneWithoutAlcohol: (n: number | undefined) => `${orderTitle(n)} lliurada sense l'alcohol.`,
    doneNothingLeft: (n: number | undefined) => `${orderTitle(n)}: no quedava res per lliurar.`,
    charged: (n: number | undefined) => `${orderTitle(n)} cobrada i lliurada.`,
    alcoholRemoved: "S'ha tret l'alcohol.",
  },

  /** «Rebutjar»: the bar can't make it. The reason goes to the customer as it is. */
  reject: {
    title: (n: number | undefined) => `Rebutjar ${theOrder(n)}`,
    why: 'Per què? El client ho veurà.',
    reasons: {
      notThere: 'No hi era',
      soldOut: "S'ha acabat",
      closed: 'La cuina és tancada',
      other: 'Un altre motiu',
    },
    reasonText: {
      notThere: "Hem vingut a cobrar-te i no t'hem trobat.",
      soldOut: "Ho sentim, s'ha acabat.",
      closed: 'Ho sentim, ara no ho podem fer.',
    },
    note: 'Què li diem?',
    notePlaceholder: 'Ho sentim, …',
    confirm: (n: number | undefined) => `Rebutjar ${theOrder(n)}`,
    approve: 'Aprovar i rebutjar',
    free: 'No està pagada ni llesta: la pots rebutjar sense cap responsable.',
    whyManager: (refund: string) => `Està pagada, llesta o en part lliurada: cal un responsable. ${refund}`,
    done: 'Comanda rebutjada. El client veu el motiu.',
  },

  edit: {
    removeTitle: 'Treure una línia',
    giveAwayTitle: 'Invitar una línia',
    cancelTitle: (n: number | undefined) => `Cancel·lar ${theOrder(n)}`,
    whichLine: 'Quina línia?',
    why: 'Per què?',
    whyGiveAway: 'Per què la invites?',
    note: 'Nota',
    notePlaceholder: 'Explica-ho en poques paraules',
    removeReasons: {
      idCheckFailed: 'No ha passat el DNI',
      cancelled: 'El client no la vol',
      mistake: 'Ens hem equivocat',
      other: 'Una altra',
    },
    cancelReasons: {
      customer: 'El client ja no la vol',
      duplicate: 'Està repetida',
      other: 'Una altra',
    },
    cancelReasonText: { customer: 'el client ja no la vol', duplicate: 'repetida' },
    pickLine: 'Tria quina línia',
    remove: (line: string) => `Treure ${line}`,
    giveAway: (line: string) => `Invitar ${line}`,
    cancel: (n: number | undefined) => `Cancel·lar ${theOrder(n)}`,
    approveRemove: 'Aprovar i treure-la',
    approveGiveAway: 'Aprovar i invitar',
    approveCancel: 'Aprovar i cancel·lar',
    noManagerNeeded: (refund: string) => `No cal cap responsable: ${refund}.`,
    giveAwayInfo: (amount: Cents) => `No compta com a cobrament: la comanda baixa ${eur(amount)}.`,
    cancelFree: 'No està pagada ni llesta: la pots cancel·lar sense cap responsable.',
    whyPaid: (refund: string) => `Ja està pagada: ${refund}.`,
    whyCancelPaid: (refund: string) => `Està pagada: en cancel·lar-la, ${refund}.`,
    whyReady: 'Ja està llesta per lliurar.',
    removed: 'Línia treta.',
    givenAway: (reason: string) => `Línia invitada (${reason.toLocaleLowerCase('ca')}).`,
    cancelled: 'Comanda cancel·lada.',
  },

  refundPhrase,
  /** «torna 3,00 € de la teva caixa i es retornen 2,00 € a la targeta del client». */
  refundSentence: (routes: readonly { readonly route: RefundRoute; readonly amountCents: Cents }[], ownBox: boolean) =>
    joinCa(routes.map((route) => refundPhrase(route.route, route.amountCents, ownBox))),
  capitalized,

  approval: {
    title: 'Cal un responsable',
    who: 'Qui ho aprova?',
    ask: (name: string) => `${name}, posa el teu PIN`,
    ready: 'PIN posat. Ja pots confirmar.',
    none: 'Cap responsable té PIN. Demana a un responsable que en posi un a Jo.',
    offline: 'Cal connexió per comprovar el PIN.',
  },

  /** «Retornar» (refund.ts; SharedDevice › (b)). `box` is «la teva caixa» or «la caixa de la Barra». */
  refund: {
    action: 'Retornar',
    actionLabel: (n: number | undefined) => `Retornar diners de ${theOrder(n)}`,
    title: (n: number | undefined) => `Retornar ${n === undefined ? 'la venda' : theOrder(n)}`,
    mode: 'Què retornes?',
    byLines: 'Línies',
    byAmount: 'Un import',
    linesHint: 'Tria què torna.',
    units: (name: string) => `Quantes ${name} retornes`,
    amount: 'Import',
    max: (max: Cents) => `Com a molt ${eur(max)}`,
    paid: (amount: Cents) => `Pagat ${eur(amount)}`,
    why: 'Per què?',
    reasons: { mistake: 'Ens hem equivocat', complaint: 'Una queixa', other: 'Una altra' },
    note: 'Nota',
    notePlaceholder: "S'ha vessat, estava fred…",
    needsNote: 'Escriu el motiu',
    pick: 'Tria què retornes',
    howBack: 'Com torna',
    cash: (amount: Cents, box: string) => `Treu ${eur(amount)} de ${box} i torna'ls al client.`,
    card: (amount: Cents) => `Es retornen ${eur(amount)} a la targeta del client.`,
    cardDetail: (provider: PaymentProvider) => `Ho fa ${providers[provider]}: queda pendent fins que ho confirmi.`,
    terminal: (amount: Cents) => `Torna ${eur(amount)} amb el datàfon.`,
    terminalDetail: 'Fes el retorn al datàfon. Aquí queda apuntat.',
    managerOnly: 'Només un responsable pot retornar. Et demanarà el PIN.',
    confirm: (amount: Cents) => `Retornar ${eur(amount)}`,
    /** The approval's request: «Retornar 2,50 €» / «Cervesa · comanda 21». */
    approvalTitle: (amount: Cents) => `Retornar ${eur(amount)}`,
    approvalDetail: (what: string, n: number | undefined) =>
      [...(what === '' ? [] : [what]), n === undefined ? 'venda al moment' : `comanda ${String(n)}`].join(' · '),
    done: 'Retorn fet',
    doneDetail: (amount: Cents, what: string, n: number | undefined) =>
      [eur(amount), ...(what === '' ? [] : [what]), n === undefined ? 'venda al moment' : `comanda ${String(n)}`].join(
        ' · ',
      ),
    approvedBy: (name: string) => `Aprovat per ${name}`,
    queued: "S'enviarà quan torni la connexió",
    finish: 'Fet',
    tooHigh: (max: Cents) => (max > 0 ? `Com a molt es poden retornar ${eur(max)}.` : 'Ja no queda res per retornar.'),
    /** A refund to a card while its provider (Stripe or PAYCOMET) can't be reached. */
    providerDown: 'Ara no es pot retornar a la targeta. Torna-ho a provar.',
    pendingKind: 'Retornant',
  },

  conflict: 'Algú ho ha canviat abans. Ho hem actualitzat.',

  // Per portar --------------------------------------------------------------------------------------------------------

  deliver: {
    carrying: 'Les que portes',
    carryingDetail: "La resta ja veu que les portes tu. Toca'n una per obrir-la.",
    myTables: 'Les meves taules',
    myTablesDetail: (labels: readonly string[]) =>
      labels.length === 1 ? `La teva taula: ${labels.join('')}` : `Les teves taules: ${joinCa(labels)}`,
    myTablesEmpty: 'Ara no hi ha res llest a les teves taules.',
    others: 'Altres taules',
    othersDetail: 'Si et queden de pas, també te les pots endur.',
    othersEmpty: 'Res més per portar.',
    all: 'Llestes per portar',
    allDetail: "Tria les que t'emportes.",
    nothing: 'Res per portar',
    nothingDetail: 'Quan la barra marqui una comanda a taula com a llesta, sortirà aquí.',
    readyNow: 'llesta ara',
    readyAgo: (minutes: number) => `llesta fa ${String(minutes)} min`,
    /** Pickups nobody came for (ADR 0014). */
    waiting: "Ningú l'ha vinguda a buscar",
    waitingDetail: 'Porta-les on són.',
    waitingAgo: (minutes: number) => `espera fa ${String(minutes)} min`,
    takenBy: (name: string) => `La porta ${name}`,
    take: (n: number) => `M'ho emporto (${String(n)})`,
    takeLabel: (n: number) => `M'emporto ${String(n)} ${plural(n, 'comanda', 'comandes')}`,
    taken: (n: number) =>
      n === 1
        ? "Te l'emportes. Ja surt com a teva per a tothom."
        : `Te n'emportes ${String(n)}. Ja surten com a teves per a tothom.`,
    select: (n: number | undefined, where: string) =>
      n === undefined ? `Triar la comanda, ${where}` : `Triar la comanda ${String(n)}, ${where}`,
    openCarried: (n: number | undefined, where: string) =>
      n === undefined ? `Obrir la comanda, ${where}` : `Obrir la comanda ${String(n)}, ${where}`,
    charge: (amount: Cents) => `Cobrar ${eur(amount)}`,
    delivered: 'Lliurat',
    done: 'Fet',
    part: 'Una part',
    partDetail: 'La resta, en preparació',
    pickPart: 'Triar què',
    mapLabel: (table: string) => `Mapa del recinte amb la taula ${table} marcada`,
    placeLabel: (place: string) => `Lloc: ${place}`,
    somewhere: 'Aquí',
  },

  // Jo ----------------------------------------------------------------------------------------------------------------

  me: {
    cashBox: 'La meva caixa',
    stationBox: (label: string) => `Caixa de ${label}`,
    expected: "Hi hauria d'haver",
    cashBoxDetail: (float: Cents, payments: Cents, refunds: Cents) =>
      [
        ...(float > 0 ? [`Fons ${eur(float)}`] : []),
        `Cobrat en efectiu ${eur(payments)}`,
        ...(refunds > 0 ? [`Retornat ${eur(refunds)}`] : []),
      ].join(' · '),
    cashBoxNone: 'Encara no has cobrat res en efectiu.',
    counted: (amount: Cents) => `Comptada: ${eur(amount)}`,
    activity: 'Fet al teu nom',
    activityDetail: 'El que han fet amb el teu nom a les tauletes compartides.',
    activityEmpty: 'Ningú ha fet res al teu nom.',
    selected: 'Triat',
    selectedHint: 'Et van triar a la llista de noms, sense PIN',
    verified: 'Amb PIN',
    verifiedHint: 'Amb el teu PIN',
    onDevice: (device: string) => `a ${device}`,
    more: 'Veure més',
    pin: 'El meu PIN',
    pinSet: 'Canviar el PIN',
    pinMissing: 'Posar un PIN',
    pinLocked: 'Bloquejat. Torna a posar-lo.',
    pinHint: 'Serveix per aprovar coses a la tauleta.',
    pinNew: 'Tria un PIN nou',
    pinRepeat: 'Repeteix-lo',
    pinMismatch: 'No coincideixen. Torna-ho a provar.',
    pinSaved: 'PIN desat',
    notifications: 'Avisos',
    notificationsDetail: 'Quan una comanda de les teves taules estigui llesta.',
    notificationsWeb: "Al web no hi ha avisos. Fes servir l'app.",
    notificationsDenied: 'Activa els avisos de comandes a la configuració del mòbil.',
    notificationsOn: 'Avisos activats',
    notificationsOff: 'Avisos desactivats',
    testPush: 'Prova els avisos',
    testPushHint: 'Envia un avís de prova a aquest mòbil',
    testSent: "Enviat: hauria d'arribar en uns segons",
    testNoToken: 'Aquest mòbil no té els avisos activats',
    testNotConfigured: 'Ara no es poden enviar avisos',
    testRetry: "No s'ha pogut enviar. Torna-ho a provar.",
    testFailed: "No s'ha pogut enviar",
    testOffline: 'Cal connexió per provar-ho',
    tapToPayDetail: 'Estat i com es cobra amb el mòbil',
  },
} as const;

export type RemovalChoice = keyof typeof s.edit.removeReasons;
export type CancelChoice = keyof typeof s.edit.cancelReasons;
