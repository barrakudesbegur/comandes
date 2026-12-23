/**
 * Every text the member app shows, in Catalan: short, informal and natural (CLAUDE.md › UI). No i18n framework,
 * just a typed object, so a missing or misspelt key fails the typecheck. Words follow GLOSSARY.md: "membre",
 * "comanda", "responsable" (manager), "lliurament" (handover).
 *
 * Add texts next to the feature that uses them (`t.orders…`), and write plurals as functions.
 */
import { formatEur, type Cents, type PaymentProvider, type SelectionIssue } from '@comandes/domain';

// Type only, so no cycle at runtime: the data layer imports these texts.
import type { ProblemMessages } from '@/api/errors';

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** «5 segons», «1 minut», «3 minuts»: how long the API asked to wait. */
export function waitText(seconds: number): string {
  if (seconds < 60) return `${String(seconds)} ${plural(seconds, 'segon', 'segons')}`;
  const minutes = Math.ceil(seconds / 60);
  return `${String(minutes)} ${plural(minutes, 'minut', 'minuts')}`;
}

/** «queda» or «queden», to agree with how many are left. */
export function remainingVerb(n: number): string {
  return n === 1 ? 'queda' : 'queden';
}

/** «Queda 1», «Queden 3»: what's left of a limited entry (as the customer app's `leftTitle`). */
export function remaining(n: number): string {
  return `${n === 1 ? 'Queda' : 'Queden'} ${String(n)}`;
}

/** «Només en queda 1», «Només en queden 3». */
export function onlyRemaining(n: number): string {
  return `Només en ${remainingVerb(n)} ${String(n)}`;
}

/**
 * A station's name after «de»: «de la Barra», «de la Cuina», «de l'Escenari», and a plain «de Forn» when the name
 * doesn't say whether it's feminine. Station names are mostly feminine nouns, like the bar («barra»).
 */
export function ofName(name: string): string {
  const trimmed = name.trim();
  if (/^h?[aeiouàèéíòóú]/iu.test(trimmed)) return `de l'${trimmed}`;
  if (/a$/iu.test(trimmed)) return `de la ${trimmed}`;
  return `de ${trimmed}`;
}

export const t = {
  app: {
    name: 'Comandes',
    tagline: 'Comandes i cobraments dels esdeveniments.',
  },

  common: {
    close: 'Tancar',
    cancel: 'Cancel·lar',
    confirm: 'Confirmar',
    back: 'Enrere',
    retry: 'Tornar-ho a provar',
    save: 'Desar',
    done: 'Fet',
    undo: 'Desfer',
    skip: 'Ara no',
    continue: 'Continuar',
    loading: 'Carregant…',
    search: 'Cercar',
    clear: 'Esborrar',
    /** A search box's ringed ✕: it empties the box and nothing else. */
    clearText: 'Esborrar el text',
    yes: 'Sí',
    no: 'No',
    more: 'Més',
    less: 'Menys',
    /** What customers never see: a product, a variant or an option only members sell (ADR 0019). */
    membersOnly: 'Només membres',
  },

  connection: {
    online: 'Connectat',
    connecting: 'Connectant…',
    offline: 'Sense connexió',
    offlineBanner: 'Sense connexió. Ho enviarem quan torni.',
    pending: (n: number) => `${String(n)} ${plural(n, 'canvi per enviar', 'canvis per enviar')}`,
    backOnline: 'Tornem a estar connectats',
    /** The header's connection badge: its name to screen readers, and what a tap says. */
    badgeHint: 'Diu com va la connexió',
  },

  errors: {
    generic: 'No ha anat bé. Torna-ho a provar.',
    network: 'Sense connexió. Torna-ho a provar.',
    forbidden: 'No tens permís per fer això.',
    unauthorized: 'Torna a entrar.',
    notFound: 'No ho trobem.',
    conflict: 'Algú ho ha canviat abans. Ho hem actualitzat.',
    rateLimited: 'Massa intents. Espera una mica.',
    soldOut: (left: number) => (left === 0 ? 'Esgotat' : onlyRemaining(left)),
    priceChanged: 'El preu ha canviat.',
    eventNotOpen: "L'esdeveniment no està obert.",
    approvalRequired: 'Cal un responsable.',
    featureDisabled: 'Ara no està disponible.',
    pinIncorrect: (left: number) =>
      `PIN incorrecte · ${remainingVerb(left)} ${String(left)} ${plural(left, 'intent', 'intents')}`,
    pinLocked: 'PIN bloquejat. Entra des del teu mòbil.',
    signIn: "No s'ha pogut entrar.",
    outdated: "Actualitza l'app per veure-ho.",
    /** A failed payment whose problem this version doesn't know. */
    payment: 'El pagament no ha anat bé. Torna-ho a provar.',
  },

  auth: {
    title: 'Hola!',
    subtitle: "Entra per prendre comandes i cobrar a l'esdeveniment.",
    google: 'Entra amb Google',
    googleHint: 'Comptes @barrakudesbegur.org',
    email: 'Entra amb el correu',
    emailHint: "T'enviem un codi d'un sol ús",
    dev: 'Entrada de prova',
    devEmail: 'Correu (només en local)',
    signingIn: 'Entrant…',
    cancelled: "No s'ha acabat d'entrar.",
    logout: 'Sortir',
    logoutConfirm: 'Vols sortir?',
    logoutDetail: 'Els canvis pendents es perdran si no hi ha connexió.',
    completing: "Acabant d'entrar…",
    review: 'Accés de revisió',
    reviewHint: "Per a la revisió de l'app a les botigues",
    reviewUser: 'Usuari',
    reviewPassword: 'Contrasenya',
    reviewEnter: 'Entra',
    reviewWrong: 'Usuari o contrasenya incorrectes.',
  },

  events: {
    title: 'Esdeveniments',
    pick: 'On treballes avui?',
    none: 'No tens cap esdeveniment obert.',
    noneDetail: 'Quan un responsable obri un esdeveniment, sortirà aquí.',
    status: { draft: 'En preparació', open: 'Obert', closed: 'Tancat' },
    eyebrow: (name: string, status: string) => `${name} · ${status}`,
    manager: 'Responsable',
  },

  pin: {
    setupTitle: 'Tria un PIN',
    setupDetail: 'Quatre xifres. Serveix per aprovar coses a la tauleta de la barra.',
    repeat: 'Repeteix-lo',
    mismatch: 'No coincideixen. Torna-ho a provar.',
    saved: 'PIN desat',
    needsConnection: 'Cal connexió per desar el PIN',
    skipHint: "Si no has de ser responsable, te'l pots saltar.",
    enter: (name: string) => `${name}, posa el teu PIN`,
    dots: (filled: number, length: number) => `${String(filled)} de ${String(length)} xifres`,
    field: 'PIN',
    missing: (n: number) => (n === 1 ? 'Falta 1 xifra' : `Falten ${String(n)} xifres`),
  },

  tabs: {
    nova: 'Nova',
    novaLabel: 'Nova comanda',
    comandes: 'Comandes',
    perPortar: 'Per portar',
    withCount: (label: string, n: number) => (n > 0 ? `${label} (${String(n)})` : label),
  },

  titles: {
    nova: 'Nova comanda',
    comandes: 'Comandes',
    perPortar: 'Per portar',
    profile: 'Perfil',
    bar: 'Barra',
    manage: 'Eines de responsable',
    admin: 'Administració',
    metrics: 'Xifres',
    /** «Cercar comandes» (orders/FindScreen.tsx), as a back button names it. */
    find: 'Cercar',
  },

  /** The profile (screens.md › Profile): the avatar button in the main headers, and the screen it opens. */
  profile: {
    /** The avatar button, to screen readers: «Perfil, Laia». */
    button: (name: string | undefined) => (name === undefined ? 'Perfil' : `Perfil, ${name}`),
    tools: 'Eines',
    device: 'Aquest dispositiu',
    account: 'Compte',
    /** On a shared device, nobody has picked their name yet. */
    nobody: 'Ningú triat',
    shared: 'Dispositiu compartit',
  },

  orders: {
    status: {
      awaitingPayment: 'Pendent de cobrar',
      placed: 'Rebuda',
      ready: 'Llesta',
      taken: 'De camí',
      handedOver: 'Lliurada',
      cancelled: 'Cancel·lada',
      expired: 'Caducada',
    },
    payment: {
      nothingDue: 'Res a cobrar',
      unpaid: (owed: Cents) => `Per cobrar ${formatEur(owed)}`,
      partlyPaid: (owed: Cents) => `Falta ${formatEur(owed)}`,
      paid: 'Pagada',
      refunded: 'Retornada',
    },
    /** What screen readers say for the no-under-18 sign (AgeSign), which has no words of its own. */
    alcoholA11y: "només per a majors d'edat",
    /** On alcohol, next to the no-under-18 sign: we trust the customer; the member asks only when in doubt. */
    askId: 'Si dubtes, demana el DNI',
  },

  /** Which box the cash goes into or comes out of: «a la teva caixa», «de la caixa de la Barra». */
  cashBox: {
    mine: 'la teva caixa',
    station: (name: string | undefined) => (name === undefined ? "la caixa de l'estació" : `la caixa ${ofName(name)}`),
  },

  theme: {
    title: 'Aspecte',
    system: 'Sistema',
    light: 'Clar',
    dark: 'Fosc',
    hint: 'Només en aquest aparell.',
  },

  me: {
    pin: 'El meu PIN',
    changePin: 'Canviar el PIN',
    setPin: 'Posar un PIN',
    notifications: 'Avisos',
    notificationsOn: 'Activats',
    notificationsOff: 'Desactivats',
  },

  placeholder: {
    title: 'Aviat',
    detail: (who: string) => `Aquesta pantalla la fa ${who}.`,
  },

  empty: {
    allDone: 'Tot fet',
    allDoneDetail: 'Les comandes noves sortiran aquí, amb un so.',
  },

  amounts: {
    toCharge: 'A cobrar',
    total: 'Total',
  },

  keypad: {
    backspace: 'Esborrar',
    comma: 'Coma',
  },

  /** The − and + of a quantity, for screen readers on the web («Quantitat: una menys»). */
  stepper: {
    less: (what: string) => `${what}: una menys`,
    more: (what: string) => `${what}: una més`,
  },

  push: {
    channelOrders: 'Comandes',
    channelOrdersDetail: 'Comandes llestes per portar i avisos de la barra.',
  },

  /** Over-the-air updates (platform/updates.ts, shell/UpdateBanner.tsx). */
  updates: {
    ready: 'Hi ha una versió nova',
    apply: 'Actualitza',
    applyHint: "Reinicia l'app amb la versió nova",
    unsent: "Encara s'envien canvis. Espera un moment.",
    busy: 'Acaba el que fas i torna-hi.',
  },

  dev: {
    gallery: 'Components',
    light: 'Clar',
    dark: 'Fosc',
  },
} as const;

/** Why a pick doesn't fit its menu entry (`invalidSelection`), with the limit when the API sends it. */
const selectionIssues: Readonly<
  Record<SelectionIssue, (limits: { readonly min?: number; readonly max?: number }) => string>
> = {
  unknownVariant: () => 'Aquesta variant ja no hi és.',
  unknownOption: () => 'Aquesta opció ja no hi és.',
  duplicateOption: () => 'Hi ha una opció repetida.',
  tooFewOptions: ({ min }) => (min === undefined ? 'Falten opcions.' : `Tria'n almenys ${String(min)}.`),
  tooManyOptions: ({ max }) => (max === undefined ? 'Sobren opcions.' : `Tria'n com a molt ${String(max)}.`),
  notesNotAllowed: () => 'Aquest producte no porta notes.',
  noteTooLong: () => 'La nota és massa llarga.',
  badQuantity: () => 'La quantitat no va bé.',
  negativePrice: () => 'El preu no pot ser negatiu.',
  customAmountNotAllowed: () => 'Aquí no es pot posar un import a mà.',
  descriptionRequired: () => 'Cal dir què és.',
  giveAwayNotAllowed: () => 'Això no es pot convidar.',
  giveAwayNoteRequired: () => 'Cal una nota per a la invitació.',
  giveAwayCollaboratorRequired: () => 'Cal triar a qui es convida.',
  giveAwayCollaboratorUnknown: () => 'Aquest col·laborador ja no hi és.',
  giveAwayRecipientMismatch: () => 'La invitació no quadra amb qui la rep.',
};

/** Stripe's decline codes worth their own words; any other decline says the card was refused. */
const declines: Readonly<Record<string, string>> = {
  insufficient_funds: 'No hi ha prou saldo a la targeta.',
  expired_card: 'La targeta ha caducat.',
  incorrect_cvc: 'El codi de seguretat no és correcte.',
  incorrect_pin: 'El PIN de la targeta no és correcte.',
  pin_try_exceeded: 'Massa intents de PIN. Prova una altra targeta.',
  card_velocity_exceeded: "La targeta ha arribat al límit. Prova'n una altra.",
};

/** What a switched-off feature (`featureDisabled`) means here. */
const features: Readonly<Record<string, string>> = {
  tapToPay: 'Ara no es pot cobrar amb targeta al mòbil.',
  onlinePayments: 'Ara el QR per pagar no va.',
  paycomet: 'Paycomet no està configurat.',
  redsys: 'Redsys no està configurat.',
  webPush: 'Ara no es poden activar els avisos.',
  sheets: 'Ara no es pot passar al full de càlcul.',
};

/** «amb Stripe», «amb Redsys»: who customers pay with on their phone (ADR 0015, 0017). */
const payingWith: Readonly<Record<PaymentProvider, string>> = {
  stripe: 'amb Stripe',
  paycomet: 'amb Paycomet',
  redsys: 'amb Redsys',
};

/**
 * The words for every problem the API can send, by its `code`, with its typed fields filled in. Exhaustive: a code
 * added to the contract fails the typecheck here until it has its words. The API's own `title` and `detail` are
 * English, for logs, and never shown (docs/plan.md › Decisions log, 1 Dec 2026). Screens with something better to
 * say (a sold-out entry by name) say it themselves; this is what everything else shows.
 */
export const problemMessages: ProblemMessages = {
  validation: ({ issues }) =>
    issues.length === 1 ? 'Hi ha una dada que no va bé.' : `Hi ha ${String(issues.length)} dades que no van bé.`,
  unauthorized: () => t.errors.unauthorized,
  forbidden: () => t.errors.forbidden,
  approvalRequired: () => t.errors.approvalRequired,
  notFound: () => t.errors.notFound,
  versionConflict: () => t.errors.conflict,
  preconditionRequired: () => t.errors.generic,
  idempotencyKeyMissing: () => t.errors.generic,
  idempotencyKeyReused: () => t.errors.generic,
  idempotencyKeyInUse: ({ retryAfterSeconds }) =>
    retryAfterSeconds === undefined
      ? 'Encara ho estem enviant. Espera un moment.'
      : `Encara ho estem enviant. Espera ${waitText(retryAfterSeconds)}.`,
  rateLimited: ({ retryAfterSeconds }) => `Massa intents. Espera ${waitText(retryAfterSeconds)}.`,
  eventNotOpen: ({ eventStatus }) =>
    eventStatus === 'draft'
      ? "L'esdeveniment encara no ha obert."
      : eventStatus === 'closed'
        ? "L'esdeveniment ja ha tancat."
        : t.errors.eventNotOpen,
  orderingPaused: () => 'Les comandes dels clients estan aturades.',
  customerBlocked: () => 'Aquest client no pot demanar.',
  unpaidLimitReached: ({ openTotalCents }) =>
    `Ja té ${formatEur(openTotalCents)} per pagar al lliurament. Aquesta, cobra-la ara.`,
  soldOut: ({ remaining }) => t.errors.soldOut(remaining),
  optionSoldOut: ({ remaining }) =>
    remaining === undefined || remaining === 0
      ? "Una opció s'ha esgotat."
      : `${onlyRemaining(remaining)} amb aquesta opció.`,
  unavailable: ({ reason }) => (reason === undefined ? 'Ara no es ven.' : `Ara no es ven · ${reason}`),
  priceChanged: ({ totalCents, expectedTotalCents, lines }) => {
    // ADR 0013: a line's price label changed (the price may not have).
    const label = lines?.find((line) => line.priceLabel !== undefined)?.priceLabel;
    if (label !== undefined) return `Ara és «${label}»`;
    if (lines !== undefined && totalCents === expectedTotalCents) return 'El preu ja no porta etiqueta.';
    return `El preu ha canviat: ara són ${formatEur(totalCents)}.`;
  },
  invalidSelection: ({ issue, min, max }) =>
    selectionIssues[issue]({ ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) }),
  invalidTransition: ({ orderStatus }) =>
    `Ja no es pot: la comanda està ${t.orders.status[orderStatus].toLocaleLowerCase('ca')}.`,
  cancelNeedsBar: () => "Una part s'ha pagat a la barra: cancel·la-la allà.",
  unknownTable: () => 'Aquesta taula ja no hi és.',
  amountTooHigh: ({ balanceCents }) => `És més del que falta: ${formatEur(balanceCents)}.`,
  amountTooLow: ({ minimumCents }) => `Amb targeta, com a mínim ${formatEur(minimumCents)}.`,
  amountChanged: () => t.errors.conflict,
  refundTooHigh: ({ refundableCents }) => `Com a molt es poden retornar ${formatEur(refundableCents)}.`,
  paymentFailed: ({ declineCode }) =>
    declineCode === undefined ? t.errors.payment : (declines[declineCode] ?? "Targeta rebutjada. Prova'n una altra."),
  paymentProviderUnavailable: ({ retryAfterSeconds }) =>
    retryAfterSeconds === undefined
      ? 'Ara no es pot cobrar amb targeta. Torna-ho a provar en una estona.'
      : `Ara no es pot cobrar amb targeta. Torna-ho a provar d'aquí a ${waitText(retryAfterSeconds)}.`,
  // Customer-facing: the member app rarely meets it (ADR 0015). Nothing was created, so trying again is safe.
  paymentProviderChanged: ({ provider }) => `Ara es paga ${payingWith[provider]}. Torna-ho a provar.`,
  pinIncorrect: ({ attemptsLeft }) => t.errors.pinIncorrect(attemptsLeft),
  pinLocked: () => t.errors.pinLocked,
  pinNotSet: () => 'Aquest membre encara no té PIN.',
  featureDisabled: ({ feature }) => features[feature] ?? t.errors.featureDisabled,
  conflict: () => t.errors.conflict,
  internal: () => 'Error al servidor. Torna-ho a provar.',
};
