/**
 * The bar view's texts, in Catalan: short, for a glance across a noisy tent (CLAUDE.md › UI). Words follow
 * GLOSSARY.md: «membre», «responsable», «estació», «tauleta compartida». Shared words (Desfer, Tancar, the
 * connection pill) come from `t` in src/strings.ts.
 */
import { changeToBring, formatEur, type Cents, type HandoverPayment } from '@comandes/domain';

import { t } from '@/strings';

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

const count = (n: number): string => String(n);

export const tb = {
  title: 'Barra',

  header: {
    acting: (name: string) => `Ara: ${name}`,
    actingAria: (name: string) => `Ara: ${name}. Canviar qui fa servir la tauleta`,
    /** A name is optional for routine work. */
    nobody: 'Compartida',
    nobodyAria: 'Tauleta compartida. Pots triar el teu nom',
    sale: 'Venda',
    saleAria: 'Venda al taulell',
    paid: 'Cobrades',
    paidAria: 'Comandes cobrades, per retornar-ne diners',
    find: 'Cercar',
    findAria: 'Cercar una comanda: on és i què li passa',
    stock: 'Estoc',
    stockAria: 'Estoc: quantes en queden de cada cosa',
    menu: 'Menú',
    menuAria: 'Menú: preus i què està esgotat',
    setUp: 'Fer-la compartida',
    station: 'Estació',
    leave: 'Sortir',
    changeStation: 'Estació',
    changeStationAria: (name: string) => `${name}. Canviar d'estació`,
  },

  /** A phone's bar view: the queue, the counts and the shelf, one at a time. */
  phoneTabs: {
    label: 'Què vols veure',
    queue: (n: number) => `Per fer · ${count(n)}`,
    counts: 'Recompte',
    shelf: (n: number) => `Llestes · ${count(n)}`,
  },

  /** Opening the bar view from the profile, on any member's own phone or tablet. */
  entry: {
    row: 'Barra',
    rowDetail: "Marca comandes llestes des d'aquí",
  },

  ordering: {
    label: 'Comandes de clients',
    open: 'obertes',
    paused: 'pausades',
    /** The switch's hint: its name is `label`, and its state (on or off) is read by the screen reader. */
    hint: 'Només responsables, amb PIN',
    pauseTitle: 'Pausar les comandes de clients',
    resumeTitle: 'Obrir les comandes de clients',
    pauseDetail: 'Les comandes dels membres continuen entrant.',
    resumeDetail: 'Els clients podran tornar a demanar des del mòbil.',
    pausedToast: 'Comandes de clients pausades',
    resumedToast: 'Comandes de clients obertes',
    managersOnly: 'Només responsables',
  },

  connection: {
    online: 'Connectat',
    reconnecting: 'Reconnectant…',
    offline: 'Sense connexió',
    reconnectingDetail: 'La cua pot anar una mica endarrerida. Segueix treballant.',
    offlineDetail: 'Segueix treballant: ho enviarem quan torni la connexió.',
    pending: (n: number) => `${count(n)} ${plural(n, 'canvi per enviar', 'canvis per enviar')}`,
    retry: 'Tornar-ho a provar',
  },

  queue: {
    title: 'Per fer',
    count: (n: number) => `${count(n)} ${plural(n, 'comanda', 'comandes')}`,
    oldestFirst: 'les més antigues primer',
    emptyTitle: 'Tot fet',
    emptyDetail: 'Les comandes noves sortiran aquí, amb un so.',
    loading: 'Carregant la cua…',
    simulate: 'Simular nova comanda',
    unreadable: (numbers: readonly number[], count: number) =>
      numbers.length === 0
        ? `${String(count)} ${count === 1 ? 'comanda que' : 'comandes que'} aquesta versió no sap llegir`
        : `${numbers.length === 1 ? 'Comanda' : 'Comandes'} ${numbers.join(', ')}: aquesta versió no les sap llegir`,
    unreadableDetail: "Actualitza l'app per veure-les. Mentrestant, mira-les en un altre aparell.",
  },

  ticket: {
    onTheSpot: 'Ara',
    newTag: 'Nova',
    age: (minutes: number) => `${count(minutes)} min`,
    pickup: 'Recollida',
    /** A pickup that says where the customer will be (ADR 0014): «Recollida · taula B3». */
    pickupAt: (where: string) => `Recollida · ${where}`,
    atTable: (label: string) => `taula ${label}`,
    table: (label: string) => `Taula ${label}`,
    waitingFor: (name: string) => `Espera: ${name}`,
    paid: 'Pagada',
    unpaid: (owed: Cents) => `Per cobrar ${formatEur(owed)}`,
    partlyPaid: (owed: Cents) => `Falta ${formatEur(owed)}`,
    nothingDue: 'Res a cobrar',
    alsoAt: (stations: string) => `També a ${stations}`,
    ready: 'Llest',
    deliver: 'Lliurar',
    ageCheck: 'Comproveu l’edat en lliurar-la',
    deliverAria: (label: string, where: string) => `Lliurar la ${label.toLocaleLowerCase('ca')} · ${where}`,
    updatedElsewhere: 'La comanda ha canviat en un altre dispositiu.',
    alreadyMoved: (n: number | undefined, done: boolean) =>
      `${n === undefined ? 'La comanda' : `La comanda ${count(n)}`} ${done ? 'ja està lliurada' : 'ja és de camí'}.`,
    /** Part of the ticket ready (ADR 0010): only the lines struck through, the rest stays in the queue. */
    readyStruck: (n: number) => `Llestes les ratllades (${count(n)})`,
    readyStruckAria: (label: string, n: number) =>
      `${label}: ${count(n)} ${plural(n, 'línia ratllada llesta', 'línies ratllades llestes')}, la resta encara no`,
    open: 'Obrir',
    openAria: (label: string) => `Obrir ${label.toLocaleLowerCase('ca')}: cobrar, treure una línia o cancel·lar`,
    note: (note: string) => `Nota: ${note}`,
    /** The picks a line's name doesn't say, under it: «Fanta Taronja · Doble». */
    picks: (picks: readonly string[]) => picks.join(' · '),
    /** A line as a checkbox: its state (ticked or not) is the checkbox's own, so it isn't repeated here. */
    lineAria: (title: string, picks: readonly string[], note: string | undefined) =>
      [title, ...picks, ...(note === undefined ? [] : [`nota: ${note}`])].join(', '),
    lineHint: 'Toca per ratllar-la',
    /** The ticket's header, read as one heading: «Comanda 12, nova, Taula 5, Pau, fa 3 minuts». */
    aria: (label: string, fresh: boolean, kind: string, customer: string | undefined, minutes: number) =>
      [
        label,
        ...(fresh ? ['nova'] : []),
        kind,
        ...(customer === undefined ? [] : [customer]),
        `fa ${count(minutes)} ${plural(minutes, 'minut', 'minuts')}`,
      ].join(', '),
    orderLabel: (n: number) => `Comanda ${count(n)}`,
    spotLabel: 'Venda al moment',
    readyAria: (label: string) => `${label}: llest`,
    readyPartToast: (n: number | undefined) =>
      n === undefined ? 'Una part llesta' : `Comanda ${count(n)}: una part llesta`,
    readyToast: (n: number | undefined, waitingFor: string | undefined) =>
      n !== undefined ? `Comanda ${count(n)} llesta` : waitingFor === undefined ? 'Llesta' : `Llesta · ${waitingFor}`,
    unreadyToast: (n: number | undefined) =>
      n === undefined ? 'Torna a la cua' : `Comanda ${count(n)}: torna a la cua`,
    /** Puts an unpaid order on hold (ADR 0018): out of the queue until it's paid or let through. */
    payFirst: 'Cobrar abans',
    /** Beside «Cobrar abans», so «cobrar» isn't said twice. */
    notPaid: (owed: Cents) => `${formatEur(owed)} sense pagar`,
    missing: (owed: Cents) => `Falten ${formatEur(owed)}`,
    missingShort: (owed: Cents) => `Falten ${formatEur(owed, { decimals: 'whenNeeded' })}`,
    payFirstAria: (label: string) => `${label}: cobrar-la abans de preparar-la`,
    payFirstToast: (n: number | undefined) =>
      n === undefined ? 'Primer es cobra' : `Comanda ${count(n)}: primer es cobra`,
    /** It waited for its money: when the customer really ordered. */
    orderedAt: (time: string) => `Demanada a les ${time}`,
  },

  /** Orders on hold, above the queue (ADR 0018). */
  held: {
    title: 'Esperen el cobrament',
    detail: 'No es preparen fins que paguin',
    waiting: (minutes: number) => (minutes < 1 ? 'Ara mateix' : `Fa ${count(minutes)} min`),
    nobody: (minutes: number) => `Fa ${count(minutes)} min i no hi va ningú`,
    going: (name: string | undefined) => (name === undefined ? 'Ja hi va algú' : `Hi va ${name}`),
    paysHere: 'Ve a pagar a la barra',
    card: 'Amb targeta',
    cash: 'En efectiu',
    exact: 'En efectiu, import just',
    cashWith: (amount: Cents) => `En efectiu: ${formatEur(amount, { decimals: 'whenNeeded' })}`,
    charge: 'Cobrar',
    chargeAria: (label: string, owed: Cents) => `${label}: cobrar ${formatEur(owed)}`,
    prepare: 'Preparar igualment',
    prepareAria: (label: string) => `${label}: preparar-la sense cobrar abans`,
    preparedToast: (n: number | undefined) => (n === undefined ? 'A la cua' : `Comanda ${count(n)}: a la cua`),
    aria: (label: string, where: string, owed: Cents, state: string) =>
      [label, where, `per cobrar ${formatEur(owed)}`, state].join(', '),
  },

  sidebar: {
    counts: 'Per preparar',
    units: (n: number) => `${count(n)} ${plural(n, 'unitat', 'unitats')}`,
    countsEmpty: 'No queda res per preparar.',
    countAria: (name: string, n: number) => `${name}: ${count(n)}`,
    shelf: 'Prestatge',
    shelfCount: (pickups: number, deliveries: number) =>
      `${count(pickups)} per recollir · ${count(deliveries)} per portar`,
    shelfEmpty: 'El prestatge és buit.',
    collect: 'Recollida',
    collectAria: (n: number | undefined) =>
      n === undefined ? 'Marcar com a recollida' : `Comanda ${count(n)} recollida`,
    collectedToast: (n: number | undefined) => (n === undefined ? 'Recollida' : `Comanda ${count(n)} recollida`),
    send: 'Enviar',
    sendAria: (n: number | undefined, where: string) =>
      n === undefined ? `Enviar a ${where}` : `Enviar la comanda ${count(n)} a ${where}`,
    sentToast: (n: number | undefined) => (n === undefined ? 'De camí' : `Comanda ${count(n)} de camí`),
    toCharge: 'Per cobrar',
    terminal: 'Datàfon',
    askMethod: 'Cal confirmar com paga',
    paymentPending: 'Pagament en curs · comprova’l',
    cashChange: (amount: Cents) => `Efectiu · canvi ${formatEur(amount)}`,
    /** A row read out: what opens, then who or where it's for, its price and what's still to charge. */
    rowAria: (open: string, title: string, price: string | undefined, owed: string | undefined) =>
      [open, title, price, owed].filter((part) => part !== undefined).join('. '),
    pickupTitle: 'Per recollir',
    readyAgo: (minutes: number) => `Llesta fa ${count(minutes)} min`,
    /** A pickup: how long it has waited to be collected (ADR 0014). */
    waitingAgo: (minutes: number) => `Espera fa ${count(minutes)} min`,
    /** Nobody came for it: a member brings it where the customer said they'd be, or asks «On és?». */
    bring: 'Portar-la',
    bringAria: (n: number | undefined) =>
      n === undefined ? 'Portar-la al client' : `Portar la comanda ${count(n)} al client`,
    waitingMember: 'Esperant algú',
    taken: (name: string) => `De camí · ${name}`,
    takenSomeone: 'De camí',
    waitingStations: (names: string) => `Falta ${names}`,
    /** What no station prepares (a bingo card), listed on its order's row: it isn't on the counter. */
    giveAria: (title: string, picks: readonly string[]) => `Per donar: ${[title, ...picks].join(', ')}`,
    /** Its sticker, on the web, where the row isn't read as one. */
    giveSticker: 'Per donar',
  },

  picker: {
    title: 'Qui fa servir la tauleta?',
    /** Asked by a change made with nobody picked: it carries on once a name is tapped. */
    ask: 'Qui ets?',
    tapYourName: 'Toca el teu nom.',
    note: "Les accions quedaran al teu nom. No es verifica: queda marcat a l'historial.",
    manager: 'Responsable',
    empty: 'Encara no hi ha ningú per triar.',
    loading: 'Carregant els membres…',
    memberAria: (name: string, manager: boolean) => (manager ? `${name}, responsable` : name),
    /** Who carries a delivery the bar marks on its way: a runner, not who is using the tablet. */
    runnerTitle: "Qui se l'emporta?",
    runnerNote: "Quedarà al seu nom, sense verificar: es veu a l'historial.",
    theirTable: 'La seva taula',
    nobody: 'Ningú',
    nobodyDetail: 'Deixar-la lliure',
    nobodyAria: 'Ningú: deixar la tauleta lliure',
    freed: 'Tauleta lliure',
  },

  /** «Sortir del mode tauleta», on the shared device itself: a manager's PIN, then back to the sign-in screen. */
  leave: {
    action: 'Sortir del mode tauleta',
    hint: 'Només un responsable, amb el seu PIN.',
    ask: 'Sortir del mode tauleta?',
    askDetail:
      "Deixarà de ser la tauleta de l'estació i tornarà a la pantalla d'entrada. Per fer-la servir, algú hi haurà d'entrar.",
    confirm: 'Sortir',
    approvalTitle: 'Sortir del mode tauleta',
    approvalDetail: "La tauleta tornarà a la pantalla d'entrada.",
    pending: "Encara s'estan enviant canvis. Torna-ho a provar d'aquí a un moment.",
    done: 'Mode tauleta tancat',
  },

  approval: {
    who: 'Qui ho aprova?',
    whoDetail: 'Ha de ser aquí, al costat, i posar el seu PIN de 4 xifres.',
    askedBy: (name: string) => `Demanat per ${name}`,
    pinTitle: (name: string) => `${name}, posa el teu PIN`,
    change: 'Canviar',
    wrong: t.errors.pinIncorrect,
    locked: (name: string) => `PIN bloquejat: ${name} ha d'entrar al seu mòbil`,
    lockedTag: 'PIN bloquejat',
    noPin: 'Sense PIN',
    notSet: (name: string) => `${name} encara no té PIN`,
    pickOther: 'Triar un altre responsable',
    noManagers: 'Cap responsable té PIN. Que en posi un des del seu mòbil, a Jo.',
    gateNeeded: "Cal l'aprovació d'un responsable",
    gateDone: (name: string) => `Aprovat per ${name}`,
    gateDoneDetail: "Queda a l'historial amb el seu PIN.",
    approvedBy: (name: string) => `Aprovat per ${name}`,
    log: "A l'historial",
    doneBy: (name: string) => `Fet per: ${name} · triat a la tauleta, sense verificar`,
    doneByVerified: (name: string) => `Fet per: ${name} · amb el seu PIN`,
    approvedWithPin: (name: string) => `Aprovat per: ${name} · amb PIN`,
    checking: 'Comprovant…',
    cancel: 'Ara no',
  },

  /** The offer on a wide screen (TabletModeBanner.tsx), and its row in the profile's «Eines». */
  tabletMode: {
    title: 'Aquesta pantalla pot ser la tauleta de la barra',
    detail: 'Les comandes hi arriben soles. Triar el nom és opcional.',
    enable: 'Activar',
    later: 'Ara no',
    laterA11y: 'Ara no: amagar aquest avís',
    where: 'Ho trobaràs a Perfil › Mode tauleta',
    row: 'Mode tauleta',
    rowDetail: "Fer d'aquest dispositiu la tauleta d'una estació",
  },
  enrol: {
    newTablet: 'Tauleta nova',
    title: 'Configurar aquesta tauleta',
    subtitle: 'Serà una tauleta compartida. No cal triar cap nom per preparar i enviar comandes.',
    event: 'Esdeveniment',
    station: 'Estació',
    stationBox: "Amb la caixa de l'estació",
    name: 'Nom de la tauleta',
    defaultName: (station: string) => `Tauleta ${station}`,
    expires: "Caduca quan es tanqui l'esdeveniment",
    cash: (station: string) => `L'efectiu que s'hi cobri anirà a la caixa de: ${station}`,
    revoke:
      'Un responsable la pot treure quan vulgui: a la tauleta, tocant qui la fa servir › «Sortir del mode tauleta», o des de Persones.',
    submit: 'Configurar',
    session: (name: string) => `Sessió: ${name}`,
    alreadyShared: 'Aquesta tauleta ja és compartida.',
    eventClosed: "L'esdeveniment ja està tancat.",
    done: 'Tauleta configurada',
    doneDetail: (name: string) => `Caduca quan es tanqui l'esdeveniment. Configurada per ${name}.`,
    doneStation: (station: string, event: string) => `${station} · ${event}`,
    again: 'Tornar-ho a provar',
    start: 'Anar a la barra',
    failed: "No s'ha pogut configurar. Torna-ho a provar.",
    noStations: 'Aquest esdeveniment encara no té estacions.',
  },

  station: {
    pick: 'On prepares?',
    pickDetail: "Tria l'estació. Ho recordarem en aquest aparell.",
    change: "Canviar d'estació",
  },

  sale: {
    eyebrow: (station: string) => `${station} · al taulell`,
    title: 'Venda',
    close: 'Tancar',
    cart: 'La venda',
    chargedByShared: (name: string, station: string) => `Cobra: ${name} · l'efectiu va a la caixa de: ${station}`,
    chargedByOwn: "L'efectiu va a la teva caixa",
    empty: 'Encara no hi ha res.',
    now: 'Ara',
    later: 'Després',
    allNow: 'Tot ara',
    allLater: 'Tot després',
    /** A line's switch: what it is, and what a tap does. */
    nowAria: (name: string) => `${name}: se l'emporta ara. Toca per portar-ho després`,
    laterAria: (name: string) => `${name}: després. Toca per donar-ho ara`,
    rest: 'La resta',
    restEmpty: 'On va?',
    restAria: (where: string | undefined) =>
      where === undefined ? 'La resta: triar on va' : `La resta: ${where}. Canviar`,
    where: 'On va la resta?',
    whereAll: 'On va?',
    whereDetail: 'Toca la taula. El que has marcat «Ara» no entra a la cua.',
    pickup: 'Recollida amb número',
    otherPlace: 'Un altre lloc',
    place: 'On és?',
    placePlaceholder: "Al costat de l'escenari…",
    usePlace: 'Fer servir',
    backToMenu: 'Menú',
    atTable: (label: string) => `Taula ${label}`,
    noMap: 'Aquest esdeveniment encara no té mapa. Escriu on és.',
    charge: 'Cobrar',
    chargeTo: (where: string) => `Cobrar · ${where}`,
    chargeLater: 'Cobrar després',
    sentLater: (what: string) => `${what} · per cobrar`,
    sentLaterQueued: (where: string) => `${where} · s'enviarà quan torni la connexió`,
    hint: 'Toca un producte per afegir-lo. Els que diuen «tria» et pregunten quin vols.',
    minusAria: (name: string) => `Treure'n un: ${name}`,
    plusAria: (name: string) => `Afegir-ne un: ${name}`,
    soon: 'La venda arriba aviat',
    soonDetail: 'El menú i el cobrament de la tauleta encara no hi són. Fes servir un mòbil, a Nova.',
    doneOnTheSpot: 'Venda al moment, sense número.',
    donePickup: (n: number) => `Comanda ${count(n)}: ja és a la cua.`,
    newSale: 'Nova venda',
    backToQueue: 'Tornar a la cua',
  },

  /** «Cobrades»: what this station took money for, to refund it. */
  paid: {
    title: 'Cobrades',
    detail: "Les últimes comandes i vendes que s'han cobrat aquí. Toca «Retornar» per tornar-ne diners.",
    empty: 'Encara no hi ha res cobrat',
    emptyDetail: 'Les vendes i comandes cobrades sortiran aquí.',
    spot: 'Venda al moment',
    number: (n: number) => `Comanda ${count(n)}`,
    paid: (amount: Cents) => `Cobrat ${formatEur(amount)}`,
    refunded: (amount: Cents) => `retornat ${formatEur(amount)}`,
    refund: 'Retornar',
    refundAria: (label: string, paid: string) => `Retornar diners: ${label}, cobrat ${paid}`,
  },

  phone: {
    title: 'Gira la tauleta',
    detail: 'La barra es veu millor amb la pantalla ampla.',
  },

  demo: {
    eyebrow: 'Prova · dades inventades',
    dropConnection: 'Tallar la connexió',
    restoreConnection: 'Tornar a connectar',
  },
} as const;

export function collectionMethod(item: {
  readonly payment: HandoverPayment | undefined;
  readonly paymentPending: boolean;
  readonly owedCents: Cents;
}): string {
  if (item.paymentPending) return tb.sidebar.paymentPending;
  if (item.payment === undefined) return tb.sidebar.askMethod;
  if (item.payment.method === 'card') return tb.sidebar.terminal;
  const change = changeToBring(item.payment, item.owedCents);
  if (change === undefined) return tb.held.cash;
  return change === 0 ? tb.held.exact : tb.sidebar.cashChange(change);
}
