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

/** `l'Arnau`, `la Júlia`, `en Pau`: the Catalan personal article. Unknown gender falls back to the bare name. */
export function withArticle(name: string): string {
  return /^[aeiouàèéíòóú]/iu.test(name) ? `l'${name}` : name;
}

export const t = {
  app: {
    name: 'comandes',
    tagline: 'Comandes i cobraments de les festes.',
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
    network: 'No hi ha connexió.',
    forbidden: 'No tens permís per fer això.',
    unauthorized: 'Torna a entrar.',
    notFound: 'No ho trobem.',
    conflict: 'Algú ho ha canviat abans. Ho hem actualitzat.',
    rateLimited: 'Massa intents. Espera una mica.',
    soldOut: (remaining: number) => (remaining === 0 ? 'Esgotat' : `Només en queden ${String(remaining)}`),
    priceChanged: 'El preu ha canviat.',
    eventNotOpen: "L'esdeveniment no està obert.",
    approvalRequired: 'Cal un responsable.',
    featureDisabled: 'Ara no està disponible.',
    pinIncorrect: (left: number) => `PIN incorrecte. ${String(left)} ${plural(left, 'intent', 'intents')} més.`,
    pinLocked: 'PIN bloquejat. Entra des del teu mòbil.',
    signIn: "No s'ha pogut entrar.",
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
    completing: 'Acabant d’entrar…',
  },

  events: {
    title: 'Esdeveniments',
    pick: 'On treballes avui?',
    none: 'No tens cap esdeveniment obert.',
    noneDetail: 'Quan un responsable obri un esdeveniment, sortirà aquí.',
    status: { draft: 'En preparació', open: 'Oberta', closed: 'Tancada' },
    eyebrow: (name: string, status: string) => `${name} · ${status}`,
    manager: 'Responsable',
  },

  pin: {
    setupTitle: 'Tria un PIN',
    setupDetail: 'Quatre xifres. Serveix per aprovar coses a la tauleta de la barra.',
    repeat: 'Repeteix-lo',
    mismatch: 'No coincideixen. Torna-hi.',
    saved: 'PIN desat',
    skipHint: 'Si no seràs responsable, el pots saltar.',
    enter: (name: string) => `${name}, posa el teu PIN`,
    dots: (filled: number, length: number) => `${String(filled)} de ${String(length)} xifres`,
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
      awaitingPayment: 'Pendent de pagar',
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
    askId: 'Demana el DNI',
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
