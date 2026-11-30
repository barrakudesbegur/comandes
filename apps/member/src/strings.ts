/**
 * Every text the member app shows, in Catalan: short, informal and natural (CLAUDE.md › UI). No i18n framework,
 * just a typed object, so a missing or misspelt key fails the typecheck. Words follow GLOSSARY.md: "membre",
 * "comanda", "responsable" (manager), "lliurament" (handover).
 *
 * Add texts next to the feature that uses them (`t.orders…`), and write plurals as functions.
 */
import { formatEur, type Cents } from '@comandes/domain';

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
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
    yes: 'Sí',
    no: 'No',
    more: 'Més',
    less: 'Menys',
  },

  connection: {
    online: 'Connectat',
    connecting: 'Connectant…',
    offline: 'Sense connexió',
    offlineBanner: 'Sense connexió. Ho enviarem quan torni.',
    pending: (n: number) => `${String(n)} ${plural(n, 'canvi per enviar', 'canvis per enviar')}`,
    backOnline: 'Tornem a estar connectats',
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
    jo: 'Jo',
    mes: 'Més',
    withCount: (label: string, n: number) => (n > 0 ? `${label} (${String(n)})` : label),
  },

  titles: {
    nova: 'Nova comanda',
    comandes: 'Comandes',
    perPortar: 'Per portar',
    jo: 'Jo',
    mes: 'Més',
    bar: 'Barra',
    manage: 'Eines de responsable',
    admin: 'Administració',
    metrics: 'Xifres',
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
    alcohol: '+18',
    /** What screen readers say for «+18», which they'd read as "més divuit". */
    alcoholA11y: "només per a majors d'edat",
    askId: 'Demana el DNI',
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

  dev: {
    gallery: 'Components',
    light: 'Clar',
    dark: 'Fosc',
  },
} as const;
