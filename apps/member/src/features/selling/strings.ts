/**
 * Selling's texts (Nova, the product sheet, checkout, the charge sheet, Tap to Pay), in short, informal Catalan
 * (CLAUDE.md › UI). Generic words (Tancar, Continuar…) stay in src/strings.ts. Words follow GLOSSARY.md: «comanda»,
 * «lliurament», «invitació» for a give-away, «datàfon» for the external card terminal.
 */
import {
  formatEur,
  type Cents,
  type CollaboratorKind,
  type GiveAwayReason,
  type GiveAwayRecipient,
} from '@comandes/domain';

import { onlyRemaining, remaining, t } from '@/strings';

import { TAP_TO_PAY_IPHONE } from './tap-to-pay/naming.ts';

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

const eur = (amount: Cents): string => formatEur(amount);

export const s = {
  menu: {
    all: 'Tot',
    search: 'Cerca al menú',
    closeSearch: 'Tancar la cerca',
    soldOut: 'Esgotat',
    unavailable: 'No disponible',
    /** Off sale to customers only; members still sell it. */
    customersOff: (reason: string | undefined) => `Clients: ${reason ?? 'no disponible'}`,
    left: remaining,
    choose: 'tria',
    /** The no-under-18 sign for screen readers, as the customer app says it. */
    adultA11y: "amb alcohol, només per a majors d'edat",
    /** Members only (ADR 0019): customers never see it. The card's sticker, and what screen readers hear. */
    membersOnly: t.common.membersOnly,
    membersOnlyA11y: 'només membres',
    customAmount: 'Import lliure',
    noResults: 'Res amb aquest nom',
    noResultsDetail: 'Prova amb una altra paraula o mira a «Tot».',
    empty: 'El menú és buit',
    emptyDetail: 'Quan un responsable hi afegeixi productes, sortiran aquí.',
    loading: 'Carregant el menú…',
    categories: 'Categories',
    entryLabel: (name: string, price: string, extra: string) =>
      extra === '' ? `${name}, ${price}` : `${name}, ${price}, ${extra}`,
    added: (name: string) => `Afegit: ${name}`,
    /** The toggle between the three layouts (menu-layout.ts). */
    layout: 'Vista del menú',
    layoutCards: 'Targetes',
    layoutBoard: 'Tauler',
    layoutDrawings: 'Només dibuixos',
    /** A tile's spoken count of it in the order. */
    inOrder: (n: number) => `${String(n)} a la comanda`,
  },

  /** «Tauler»: the whole menu on one screen (menu/board.ts). */
  grid: {
    phone: 'Mòbils',
    tablet: 'Tauletes',
    family: 'Grups',
    grid: 'Graella',
    hint: 'Toca una casella per ajustar-la. Arrossega-la o toca’n una altra per moure-la.',
    size: 'Mida de la fitxa',
    adjust: 'Fila i mida',
    options: 'Opcions del tauler',
    row: (y: number) => `Fila ${String(y + 1)}`,
    spot: (y: number, x: number) => `Fila ${String(y + 1)}, columna ${String(x + 1)}`,
    gap: 'Espai buit',
    add: 'Afegir fila',
    remove: 'Treure la fila buida',
    insert: 'Afegir una fila a sota',
    columns: 'Columnes',
    up: 'Pujar fila',
    down: 'Baixar fila',
    reset: 'Tornar a la distribució automàtica',
    resetHint: 'Segueix l’ordre del menú i adapta les files a la pantalla.',
    compact: 'Treure les files buides',
    expand: 'Mostrar la taula de combinacions',
    collapse: 'Triar la barreja en dos tocs',
    savePhone: 'Desar la graella dels mòbils?',
    saveTablet: 'Desar la graella de les tauletes?',
    shared: 'Tothom qui ven en aquest format veurà el canvi de seguida. Les comandes es mantenen.',
    locked: 'Redueix les fitxes que ocupen dues files per canviar les columnes.',
    blocked: 'No hi cap. Prova un altre espai o fes la fitxa més petita.',
    limit: 'Has arribat al límit de files.',
    stale: 'Algú ha canviat la graella. Tanca-la i torna a obrir-la.',
    selectRow: 'Toca una casella per canviar la mida o les columnes de la fila.',
  },
  board: {
    /** A tile whose tap asks a second pick. */
    thenStep: (group: string) => `després tria: ${group}`,
    opensSheet: 'obre la fitxa',
    /** The order's chips at the top. */
    order: "La comanda: toca per treure'n un",
    empty: 'Toca un dibuix per afegir-lo',
    less: (name: string, n: number) => `${name}, ${String(n)}. Treure'n un`,
    /** The second step's tray: «Rom amb…». */
    stepTitle: (name: string) => `${name} amb…`,
    more: 'Més opcions',
    added: (name: string) => `Afegit: ${name}`,
  },

  /** Shared stock (the Nestea cans): what a toast says when it ran out under the member's fingers. */
  stock: {
    noneLeft: (name: string) => `Ja no queda ${name}`,
    onlyLeft: (name: string, n: number) => `${onlyRemaining(n)}: ${name}`,
  },

  product: {
    options: 'Opcions',
    saveLabel: (total: string) => `Desar per ${total}`,
    edit: 'Nota i extres',
    editLabel: (name: string) => `Nota i extres · ${name}`,
    editError: {
      missing: 'Aquest producte ja no és a la comanda.',
      quantity: 'Les dues línies juntes superen les 99 unitats.',
      handover: 'Per ajuntar les dues línies, tria el mateix moment de lliurament.',
    },
    which: 'Quin?',
    suggestions: 'Suggeriments',
    quantity: 'Quantitat',
    note: 'Nota',
    notePlaceholder: 'Sense gel, ben fred…',
    add: 'Afegir',
    addLabel: (total: string) => `Afegir per ${total}`,
    pickOne: "tria'n 1",
    pickExactly: (n: number) => `tria'n ${String(n)}`,
    pickUpTo: (n: number) => `fins a ${String(n)}`,
    pickBetween: (min: number, max: number) => `entre ${String(min)} i ${String(max)}`,
    pickAtLeast: (n: number) => `${String(n)} o més`,
    optional: 'opcional',
    missing: (group: string) => `Falta triar: ${group}`,
    atMax: (n: number) => `Com a molt ${String(n)}`,
    optionSoldOut: 'no en queda',
    delta: (delta: Cents) => (delta > 0 ? `+${eur(delta)}` : eur(delta)),
  },

  custom: {
    title: 'Import lliure',
    amount: 'Import',
    description: 'Per a què és?',
    descriptionPlaceholder: 'Got perdut, entrada…',
    add: 'Afegir a la comanda',
    needsAmount: 'Posa un import',
    needsDescription: 'Digues per a què és',
    tooMuch: (max: Cents) => `Com a molt ${eur(max)}`,
  },

  cart: {
    count: (n: number) => `${String(n)} ${plural(n, 'producte', 'productes')}`,
    continue: 'Continuar',
    label: (n: number, total: string) => `Continuar amb ${String(n)} ${plural(n, 'producte', 'productes')}, ${total}`,
    empty: 'La comanda és buida',
    emptyDetail: 'Tria productes al menú.',
    remove: 'Treure',
    less: (name: string) => `Treure'n un: ${name}`,
    more: (name: string) => `Afegir-ne un: ${name}`,
    lineSoldOut: 'Esgotat: treu-lo',
    lineUnavailable: 'Ara no es ven',
    lineTooMany: onlyRemaining,
    lineChanged: 'Ha canviat: torna-ho a triar',
    tooManyLines: (max: number) => `Com a molt ${String(max)} línies per comanda`,
    clear: 'Buidar',
    clearConfirm: 'Buidar la comanda?',
  },

  checkout: {
    title: 'La comanda',
    back: 'Menú',
    total: 'Total',
    handover: 'Lliurament',
    now: 'Ara',
    table: 'A taula',
    pickup: 'Recollida',
    tableLabel: 'Taula',
    placeLabel: 'Lloc',
    pickTable: 'Triar taula',
    change: 'Canviar',
    changeTable: 'Canviar taula',
    changePlace: 'Canviar lloc',
    /** «Recollida» may say where the customer will be (ADR 0014), so it can be brought if they don't come. */
    pickupSpot: 'On serà?',
    pickupSpotHint: 'Opcional. Si no passa, li portem.',
    pickupSpotClear: 'Treure',
    pickupSpotClearAria: 'Treure on serà',
    customerName: 'Nom (opcional)',
    namePlaceholder: 'Com es diu?',
    payLater: 'Cobrar després',
    payNow: 'Cobrar ara',
    needsTable: 'Tria a quina taula va',
    nameTooLong: 'Un nom més curt',
    placeTooLong: 'Una descripció més curta',
    edit: 'Tornar al menú',
    /** The tray (ADR 0010): what the member hands over right now; the rest goes to the bar. */
    trayTitle: 'Ja li dones ara',
    trayHint: 'El que portes a la safata. No passa per la barra.',
    trayAll: 'Tot',
    trayNone: 'Res',
    trayAria: (line: string, on: boolean) => `${line}: ${on ? 'li dones ara' : 'va a la barra'}`,
  },

  table: {
    title: 'Triar taula',
    search: 'Cerca la taula',
    /** Under a venue map too wide to fit without shrinking tables below a finger: it scrolls sideways. */
    scrollHint: 'Llisca per veure tot el mapa ↔',
    otherPlace: 'Un altre lloc',
    placeTitle: 'On és?',
    placePlaceholder: "Al costat de l'escenari…",
    usePlace: 'Fer servir aquest lloc',
    none: 'Cap taula amb aquest nom',
    map: 'Mapa',
    list: 'Llista',
    tableA11y: (label: string, area: string | undefined) =>
      area === undefined ? `Taula ${label}` : `Taula ${label}, ${area}`,
    noMap: 'Encara no hi ha mapa. Tria de la llista.',
  },

  done: {
    title: 'Fet!',
    sent: 'Comanda enviada',
    number: (n: number) => `Comanda ${String(n)}`,
    numberPending: 'El número arriba en un moment',
    queued: "S'enviarà quan torni la connexió",
    unpaidNow: 'Venda al moment · per cobrar',
    preparing: 'La preparen a la barra',
    preparingDetail: "T'avisarem quan estigui llesta.",
    preparingUnpaid: (owed: string) => `La preparen a la barra · per cobrar ${owed}`,
    unpaid: (owed: string) => `Per cobrar ${owed}`,
    newOrder: 'Nova comanda',
  },

  charge: {
    title: 'Cobrar',
    titleFor: (n: number) => `Cobrar la comanda ${String(n)}`,
    toCharge: 'A cobrar',
    left: 'Falta',
    paid: 'Pagat',
    methods: 'Mètodes',
    stripeApp: "Cobrar amb l'app de Stripe",
    cash: 'Efectiu',
    terminal: 'Datàfon',
    qr: 'QR per pagar',
    giveAway: 'Invitació',
    part: 'Cobrar una part',
    partTitle: 'Quant cobres ara?',
    partConfirm: (amount: string) => `Cobrar ${amount}`,
    partTooMuch: (balance: string) => `Com a molt ${balance}`,
    whole: 'Cobrar-ho tot',
    giveAwayWhole: 'Només de tota la comanda',
    splitHint: (amount: string, balance: string) => `Ara ${amount} de ${balance}`,
    nothingDue: 'No hi ha res per cobrar',
    needsNetwork: 'Cal connexió',
    cardsOff: 'Els pagaments amb targeta no estan activats',
    minimum: (amount: string) => `Mínim ${amount}`,
    alreadyPaid: 'Ja hi ha un pagament',
    sending: 'Enviant la comanda…',
    closeConfirm: 'Deixar-ho sense cobrar?',
    closeConfirmDetail: 'La comanda queda enviada, per cobrar.',
    closeConfirmYes: 'Sí, després',
    keepCharging: 'Seguir cobrant',
  },

  cash: {
    given: 'Et donen',
    exact: 'Exacte',
    clear: 'Esborrar',
    change: 'Torna',
    noChange: 'No cal tornar res',
    notEnough: (missing: string) => `Falten ${missing}`,
    confirm: 'Cobrat en efectiu',
    quick: (amount: string) => `Et donen ${amount}`,
    /** What the customer said they'd pay with: its button reads the amount, tinted. */
    said: (amount: string) => `Et donen ${amount}, com han dit`,
    piece: (count: number, value: string) => `${String(count)} × ${value}`,
    note: 'bitllet',
    coin: 'moneda',
  },

  terminal: {
    title: 'Cobra-ho al datàfon',
    detail: 'Passa la targeta pel datàfon del banc i, quan surti el rebut, confirma-ho aquí.',
    confirm: (amount: string) => `Cobrat ${amount} al datàfon`,
  },

  /** Stripe's own Terminal app, where Tap to Pay can't be used here (charge/stripe-app.ts). */
  stripeApp: {
    title: "Cobra-ho a l'app de Stripe",
    amount: 'Import',
    note: 'Nota',
    steps: (note: string) => [
      'Obre Stripe Terminal.',
      `Escriu l'import i, a la nota, ${note}.`,
      'El client apropa la targeta.',
    ],
    a11y: (amount: string, note: string) => `Import ${amount}, nota ${note}`,
    /** The note in the steps until the order's number is here. */
    theNumber: 'el número',
    placing: 'Enviant la comanda…',
    waiting: 'Esperant el pagament…',
    open: 'Obrir Stripe Terminal',
    openHint: 'Passa per la botiga: toca «Obre».',
    openFailed: "No s'ha pogut obrir la botiga",
    noNumber: 'Una venda al moment no té número',
    noNumberDetail: 'Sense número: un responsable el lligarà a la comanda.',
    via: "l'app de Stripe",
  },

  qr: {
    title: "Que l'escanegi i pagui amb el seu mòbil",
    waiting: 'Esperant el pagament…',
    creating: 'Preparant el QR…',
    a11y: (amount: string) => `Codi QR per pagar ${amount}`,
    expired: 'El QR ha caducat',
    retry: 'Fer-ne un de nou',
    failed: "No s'ha pogut fer el QR",
    paidElsewhere: 'Ja està pagada',
  },

  giveAway: {
    title: 'A qui?',
    /** The «A qui?» chips. */
    to: {
      collaborator: 'Col·laborador',
      member: 'Membre',
      customer: 'Client',
      other: 'Altres',
    } satisfies Record<GiveAwayRecipient, string>,
    toHint: {
      collaborator: 'DJ, grup, muntatge…',
      member: 'La seva beguda',
      customer: 'Un error, una espera',
      other: 'Amb una nota',
    } satisfies Record<GiveAwayRecipient, string>,
    /** Every reason, the earlier ones too, for «Fet!» and lists. */
    reasons: {
      collaborator: 'Col·laborador',
      member: 'Membre',
      customer: 'Client',
      other: 'Altres',
      prize: 'Premi',
      invitation: 'Cortesia',
    } satisfies Record<GiveAwayReason, string>,
    kinds: {
      dj: 'DJ',
      band: 'Grup',
      crew: 'Muntatge',
      townHall: 'Ajuntament',
      other: 'Altres',
    } satisfies Record<CollaboratorKind, string>,
    whichCollaborator: 'Quin col·laborador?',
    whichMember: 'De qui és?',
    none: 'Encara no hi ha cap col·laborador.',
    add: 'Nou',
    addA11y: 'Afegir un col·laborador',
    name: 'Nom',
    namePlaceholder: 'DJ Pau',
    nameKnown: (name: string) => `Ja és a la llista: ${name}`,
    kind: 'Què fa?',
    unlimited: 'Sense límit',
    left: remaining,
    usedUp: 'Esgotades',
    over: (n: number) => `${String(n)} de més`,
    alreadyUsedUp: (name: string, n: number) => `${name} ja ha gastat les ${String(n)}. Pots invitar igualment.`,
    goesOver: (name: string, n: number) => `Amb aquesta, ${name} en té ${String(n)} de més. Pots invitar igualment.`,
    me: (name: string) => `${name} (jo)`,
    memberDetail: (name: string) => `Membre: ${name}`,
    note: 'Nota',
    noteOptional: 'Nota (si vols)',
    notePlaceholder: 'Per què?',
    customerPlaceholder: 'Ha esperat molt',
    confirm: 'Invitar',
    needsNote: 'Escriu el motiu',
    detail: (to: string) => `A: ${to} · no compta com a cobrament`,
    picked: (what: string) => `Triat: ${what}`,
  },

  /**
   * Tap to Pay in the charge sheet. `name` is what the platform calls it (tap-to-pay/naming.ts): «Tap to Pay a
   * l'iPhone» on iPhone, never shortened there (Apple's marketing rules), «Tap to Pay» on Android.
   */
  tap: {
    /** Apple 3.9.1 and 5.7: pressed while the phone is still being set up. */
    notReady: (name: string) => `${name} encara no està a punt`,
    notReadyHint: 'Un moment: es cobrarà tan bon punt estigui a punt.',
    configuring: (percent: number) => `Configurant el mòbil… ${String(percent)}\u00a0%`,
    /** On the button while it gets ready, makes the payment and opens Apple's screen (5.6). */
    preparing: 'Preparant…',
    /** Apple 5.7: the initializing screen, pressed while it still connects or Apple configures the phone. */
    preparingTitle: (name: string) => `${name} s'està preparant`,
    preparingBody: 'Estarà a punt de seguida.',
    /** The card was charged on Apple's screen, but the API couldn't record it (the API keeps it for a manager). */
    notRecordedTitle: 'Cobrat, però sense anotar',
    notRecorded: "La targeta s'ha cobrat, però no s'ha pogut anotar a la comanda. Avisa un responsable.",
    /** Apple 5.8: after Apple's screen read the card. */
    processing: 'Processant el pagament…',
    processingHint: 'Esperant la resposta del banc',
    /** Apple 5.9: how it ended. */
    failure: {
      declined: 'Pagament rebutjat',
      timedOut: 'Temps esgotat',
      failed: "No s'ha cobrat",
    },
    retry: 'Tornar-ho a provar',
    useOther: "Cobrar d'una altra manera",
    fallback: 'Fes servir Datàfon o QR per pagar.',
    unavailable: 'Ara no es pot cobrar amb targeta al mòbil',
    /** Apple 3.9.1: under the button while it isn't ready yet, as at first setup. */
    warming: 'Encara no està a punt',
    /** Apple 3.8.1: anyone but an admin. */
    askAdmin: (name: string) => `Demana a un administrador que activi ${name}.`,
    locationNeeded: 'Cal la ubicació per cobrar amb targeta.',
    /** Apple 5.12: the member left the app before a payment that didn't go through. */
    notifyTitle: "No s'ha cobrat",
    notifyBody: (amount: string, number: number | undefined) =>
      number === undefined
        ? `El pagament de ${amount} no s'ha completat. Obre l'app per tornar-ho a provar.`
        : `El pagament de ${amount} de la comanda ${String(number)} no s'ha completat.`,
  },

  /** The customer's receipt after a Tap to Pay payment, approved or not (Apple 5.10). */
  receipt: {
    open: 'Rebut',
    openHint: 'Envia el rebut al client',
    title: 'Rebut per al client',
    share: 'Compartir el rebut',
    shareHint: 'Per Missatges, WhatsApp, AirDrop o correu',
    qr: 'O que escanegi aquest codi amb la càmera',
    qrA11y: 'Codi QR amb el rebut',
    heading: 'Rebut',
    order: (n: number) => `Comanda ${String(n)}`,
    total: 'Total',
    card: (brand: string | undefined, last4: string | undefined) =>
      [brand, last4 === undefined ? undefined : `···· ${last4}`].filter((part) => part !== undefined).join(' '),
    contactless: 'Targeta sense contacte',
    result: {
      approved: 'Aprovat',
      declined: 'Rebutjat',
      timedOut: 'Temps esgotat',
      failed: 'No cobrat',
    },
    shareFailed: "No s'ha pogut compartir",
  },

  /**
   * The announcement, the setup wizard's first step (Apple 3.1–3.3, 3.9, 4.2, 6.2, 6.3), with Apple's approved Catalan
   * copy from the Tap to Pay on iPhone Marketing Toolkit, verbatim (its typographic apostrophe too). «Ara» may only be used for six months after
   * launch (Apple's legal note): docs/ops/tap-to-pay-iphone-review.md › 6.2.
   */
  intro: {
    /** The «Hero» tile's own text: what the image says, and the text-only fallback. */
    headline: 'Tap to Pay a l’iPhone',
    body: 'Ara pots acceptar pagaments amb targetes de dèbit i crèdit físiques, Apple Pay i altres carteres digitals. Directament amb el teu iPhone.',
    legal: 'Subjecte a les condicions vigents.',
    /**
     * Apple's call to action, from the toolkit's list («Més informació», «Activa-ho ara», «Prova-ho avui mateix»):
     * an admin while the terms wait, and anyone once it can be used (this phone still has its own setup to do).
     */
    cta: {
      enable: 'Activa-ho ara',
      start: 'Activa-ho ara',
    },
    ctaHint: {
      enable: "Acceptaràs les condicions d'Apple per a l'entitat. Un cop i prou.",
      start: 'Permisos i com es cobra',
    },
    later: 'Ara no',
    understood: 'Entesos',
    readyTitle: 'Tot a punt',
    readyLead: 'Ja pots cobrar targetes i mòbils amb aquest iPhone.',
    tryIt: 'Anar a cobrar',
    close: 'Tancar',
    /** Apple's push copy («Proposta de valor»), as a one-time local notification (6.3). */
    noticeTitle: 'Accepta pagaments en persona amb Tap to Pay a l’iPhone.',
    noticeBody:
      'Accepta pagaments sense contacte en persona a l’iPhone amb targetes de dèbit i crèdit físiques, Apple Pay i altres carteres digitals. Subjecte a les condicions vigents.',
  },

  done2: {
    charged: 'Cobrat',
    paid: 'Pagat',
    given: 'Invitació',
    chargedWith: (amount: string, method: string) => `${amount} amb ${method}`,
    /** `box`: «la teva caixa», or on a shared tablet the station's, «la caixa de la Barra». */
    cashDetail: (change: string, box: string) => `Torna ${change} · a ${box}`,
    cashExact: (box: string) => `Import exacte · a ${box}`,
    terminalDetail: (amount: string) => `${amount} anotats com a datàfon`,
    qrDetail: (amount: string) => `${amount} des del mòbil del client`,
    leftToPay: (amount: string) => `Falta ${amount}`,
    chargeRest: 'Cobrar la resta',
    done: 'Fet',
    queued: "S'enviarà quan torni la connexió",
    /** A sale at the bar with something still to come: what to tell the customer. */
    number: (n: number) => `Comanda ${String(n)}`,
    theyCollect: 'El cridarem per aquest número',
    toTable: (label: string) => `Taula ${label}`,
    weBring: (n: number | undefined) => (n === undefined ? "L'hi portem" : `L'hi portem · comanda ${String(n)}`),
  },

  /**
   * The Tap to Pay setup wizard's steps after Apple's Hero (TapToPayIntro.tsx). The permission ones are pre-alerts
   * (Apple's HIG › Privacy): one button, «Continuar», never «Permetre», since iOS asks right after.
   */
  setup: {
    continue: 'Continuar',
    location: {
      title: 'La ubicació',
      body: "Stripe la necessita per cobrar amb targeta. Ara l'iPhone et demanarà permís.",
    },
    notifications: {
      title: 'Els avisos',
      body: "Et direm si un cobrament no s'acaba mentre ets fora de l'app.",
    },
    terms: {
      title: "Les condicions d'Apple",
      body: "Les acceptes un cop per a tota l'entitat, amb el compte d'Apple de Barrakudes.",
      action: 'Veure les condicions',
    },
    setup: {
      title: 'Configurant el mòbil',
      body: 'Apple prepara aquest iPhone per cobrar. Pot trigar uns minuts.',
      waiting: 'Preparant…',
    },
    failed: 'No ha anat bé',
    /** For screen readers, on the dots. */
    progress: (step: number, of: number) => `Pas ${String(step)} de ${String(of)}`,
  },

  tapSettings: {
    statusTitle: 'Estat',
    status: {
      off: 'Desactivat en aquesta versió',
      unsupported: 'No va en aquest mòbil',
      disabled: 'Desactivat per a aquest esdeveniment',
      idle: 'Encara no connectat',
      connecting: 'Connectant…',
      ready: 'A punt per cobrar',
      needsTerms: "Cal acceptar les condicions d'Apple",
      failed: 'No funciona',
    },
    howTo: 'Com es cobra',
    howToDetail: "Mira com s'ha d'apropar la targeta o el mòbil.",
    terms: (name: string) => `Activar ${name}`,
    /** iPhone, while iOS hasn't been asked for a permission it needs: the setup wizard's pre-alerts again. */
    setup: (name: string) => `Configurar ${name}`,
    setupDetail: 'Et demanarem els permisos que falten.',
    termsDetail: "Acceptaràs les condicions d'Apple per a l'entitat. Només un administrador, un cop.",
    reconnect: 'Tornar-ho a provar',
    stepsTitle: (name: string) => `Cobrar amb ${name}`,
    /** Android: our own steps. */
    steps: (name: string) => [
      `Tria «${name}» en cobrar.`,
      'El client apropa la targeta o el mòbil a la part de dalt del teu mòbil.',
      "Espera la vibració i el senyal verd. Si cal PIN, que l'escrigui el client: la pantalla del PIN té opcions d'accessibilitat.",
      "Si una targeta no va, demana'n una altra o cobra d'una altra manera.",
    ],
    /**
     * iPhone before iOS 18, where Apple's own screens can't show: Apple's approved copy from the Marketing Toolkit
     * («Com funciona (tot tipus de pagaments)», «Introducció del PIN», «Accessibilitat durant la introducció del
     * PIN»), with our app's name and next step filled in. The next step names the button as it reads
     * («Tap to Pay en iPhone», naming.ts); Apple's own sentences keep the toolkit's «Tap to Pay a l’iPhone».
     */
    stepsIphone: [
      `Obre l’app Comandes a l’iPhone i, en cobrar, tria «${TAP_TO_PAY_IPHONE}».`,
      'Apropa l’iPhone al client.',
      'El client col·loca el seu dispositiu o targeta en posició horitzontal a la part de dalt de l’iPhone, sobre el símbol de pagament contactless, durant uns segons.',
      'Quan apareix la marca de verificació, s’ha acabat de llegir la targeta i la transacció s’està processant.',
      'Tap to Pay a l’iPhone mostrarà automàticament una pantalla per introduir el PIN si la transacció ho requereix.',
      'Si els clients necessiten una ajuda visual o d’algun altre tipus, Tap to Pay a l’iPhone inclou opcions d’accessibilitat per introduir el PIN de manera segura.',
    ],
    /**
     * Under those steps, the toolkit's legal notes («Notes legals»): its short note, and the one it asks for whenever
     * the contactless payment symbol is mentioned (EMVCo's trademark).
     */
    legalIphone: [
      'Subjecte a les condicions vigents.',
      'El símbol de pagament sense contacte és una marca registrada propietat d’EMVCo, LLC, que s’utilitza amb la seva autorització.',
    ],
    understood: 'Entesos',
    readyTitle: 'Tot a punt',
    readyDetail: 'Ja pots cobrar targetes i mòbils amb aquest mòbil.',
    tryIt: 'Anar a cobrar',
  },
} as const;

export type SellingStrings = typeof s;
