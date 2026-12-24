/**
 * The legal texts customers read before paying: who sells and on what terms («Qui ven»), and the privacy policy.
 * One source for every app that sells: the customer app renders them, and the API serves them
 * (`GET /events/{eventId}/legal`) so that apps like quina show them without leaving.
 *
 * They're structured blocks, not HTML or markdown, so any app renders them safely and without a parser. Everything
 * about the association comes from `seller` (`GET /organization`), and the event's own notices from `notices`, so
 * this file holds no legal fact about the association. When a text below changes, move its `updatedOn`.
 */

export const LEGAL_DOCUMENT_IDS = ['sale', 'privacy'] as const;
export type LegalDocumentId = (typeof LEGAL_DOCUMENT_IDS)[number];

export const LEGAL_LANGUAGES = ['ca'] as const;
export type LegalLanguage = (typeof LEGAL_LANGUAGES)[number];

/** A run of text. `href` is always absolute: `https:`, `mailto:` or `tel:`. */
export interface LegalSpan {
  readonly text: string;
  readonly strong?: true;
  readonly href?: string;
}

/** One label and its value, for the seller's identity. */
export interface LegalFact {
  readonly label: string;
  readonly spans: readonly LegalSpan[];
}

export type LegalBlock =
  | { readonly type: 'heading'; readonly text: string }
  /** `note`: says something is missing (the seller isn't filled in yet); shown muted. */
  | { readonly type: 'paragraph'; readonly spans: readonly LegalSpan[]; readonly note?: true }
  | { readonly type: 'list'; readonly items: readonly (readonly LegalSpan[])[] }
  | { readonly type: 'facts'; readonly items: readonly LegalFact[] };

export interface LegalDocument {
  readonly id: LegalDocumentId;
  readonly title: string;
  readonly language: LegalLanguage;
  /** When the text itself last changed (`YYYY-MM-DD`). The seller's details are read live. */
  readonly updatedOn: string;
  readonly blocks: readonly LegalBlock[];
}

/** The association, as `GET /organization` has it. */
export interface LegalSeller {
  readonly name: string;
  readonly taxId: string;
  readonly address: string;
  readonly email: string;
  readonly phone?: string;
  readonly privacyUrl?: string;
  readonly legalUrl?: string;
}

/** The event's own notices (`EventNotices`). */
export interface LegalNotices {
  readonly ageRestriction: string;
  readonly noWithdrawal: string;
  readonly notAnInvoice: string;
}

/** An event's notices until a manager writes its own: the API's default, and the site-wide terms' (`/condicions`). */
export const DEFAULT_EVENT_NOTICES: LegalNotices = {
  ageRestriction: 'No venem alcohol a menors de 18 anys.',
  noWithdrawal: 'No hi ha dret de desistiment: el que demanes es prepara a l’acte.',
  notAnInvoice: 'Això no és una factura.',
};

export interface SaleTermsInput {
  /** The event the terms are for. Left out, they're the site-wide terms, for every event («Condicions de venda»). */
  readonly eventName?: string;
  readonly seller: LegalSeller | undefined;
  readonly notices: LegalNotices;
}

/** Shown where the seller's details go while an admin hasn't filled them in. */
export const SELLER_MISSING = "Les dades de l'associació encara no hi són. Torna-hi aviat.";

/**
 * What the card schemes and PSD2 require a merchant's legal notice to say (Banco Sabadell's terminal email, 11 Dec
 * 2026): during an online payment, data about the customer's connection goes to the card's issuing bank, which uses it
 * to validate the payment (3-D Secure). In the privacy policy, which every app that sells shows, and in `/avis-legal`.
 */
export const PAYMENT_CONNECTION_NOTICE =
  "Per complir la normativa d'EMVCo, Mastercard i Visa i la Directiva europea PSD2, quan pagues en línia comuniquem al banc emissor de la targeta informació sobre la connexió que fas servir, perquè validi el pagament.";

/** When each text last changed. */
export const LEGAL_UPDATED_ON: Readonly<Record<LegalDocumentId, string>> = {
  sale: '2026-12-11',
  privacy: '2026-12-18',
};

const span = (text: string): LegalSpan => ({ text });
const strong = (text: string): LegalSpan => ({ text, strong: true });
const link = (text: string, href: string): LegalSpan => ({ text, href });
const heading = (text: string): LegalBlock => ({ type: 'heading', text });
const paragraph = (...spans: LegalSpan[]): LegalBlock => ({ type: 'paragraph', spans });
const list = (...items: (readonly LegalSpan[])[]): LegalBlock => ({ type: 'list', items });

/** `tel:` takes no spaces or dashes: «+34 600 00 00 00» → `tel:+34600000000`. */
function telHref(phone: string): string {
  return `tel:${phone.replaceAll(/[^\d+]/gu, '')}`;
}

/** The seller's identity, or a note that it isn't there yet. */
function sellerFacts(seller: LegalSeller | undefined): LegalBlock {
  if (seller === undefined) return { type: 'paragraph', spans: [span(SELLER_MISSING)], note: true };
  const contact: LegalSpan[] = [link(seller.email, `mailto:${seller.email}`)];
  if (seller.phone !== undefined) contact.push(span(' · '), link(seller.phone, telHref(seller.phone)));
  return {
    type: 'facts',
    items: [
      { label: 'Nom', spans: [span(seller.name)] },
      { label: 'NIF', spans: [span(seller.taxId)] },
      { label: 'Adreça', spans: [span(seller.address)] },
      { label: 'Contacte', spans: contact },
    ],
  };
}

/**
 * «Qui ven»: who sells, and the terms of the sale (consumer law: identity, VAT, no withdrawal, refunds), including
 * that nothing is shipped. Without `eventName` it's the same text for every event: the site's «Condicions de venda»
 * (`/condicions`), which the front page links to. It names no payment provider: each event chooses its own (ADR 0017).
 */
export function saleTerms({ eventName, seller, notices }: SaleTermsInput): LegalDocument {
  const where = eventName === undefined ? "Als esdeveniments de l'associació" : `A l'esdeveniment ${eventName}`;
  const blocks: LegalBlock[] = [
    sellerFacts(seller),
    heading('La venda'),
    paragraph(
      span(`${where} venem begudes, menjar i altres productes per gaudir-ne allà mateix. Els preus inclouen l'IVA.`),
    ),
    paragraph(span(notices.ageRestriction)),
    heading('Sense enviaments'),
    paragraph(
      span(
        "No enviem res a domicili: la comanda la reculls a la barra o te la portem a la taula, a l'esdeveniment. Per això no hi ha despeses d'enviament ni de duanes.",
      ),
    ),
    heading('Pagar'),
    paragraph(
      span(
        'Pots pagar des del mòbil o, quan es pot, en rebre la comanda. La targeta la llegeix una passarel·la de pagament segura: nosaltres no la veiem ni la guardem.',
      ),
    ),
    paragraph(span(`${notices.notAnInvoice} Si necessites un justificant, demana'l a la barra.`)),
    heading('Cancel·lacions i devolucions'),
    paragraph(span(notices.noWithdrawal)),
    list(
      [span('Si cancel·les una comanda pagada abans que estigui llesta, et tornem els diners.')],
      [
        span(
          "Si el que t'hem servit no és el que has demanat o no està bé, digues-ho a la barra: t'ho canviem o et tornem els diners.",
        ),
      ],
    ),
    paragraph(
      span(
        "En tots dos casos, et tornem els diners pel mateix mitjà amb què has pagat. No et costa res ni has d'enviar res: es resol allà mateix, a l'esdeveniment, a Espanya. Per a qualsevol altra cosa, ",
      ),
      ...(seller === undefined
        ? [span("escriu a l'adreça de contacte de l'associació.")]
        : [span('escriu a '), link(seller.email, `mailto:${seller.email}`), span('.')]),
    ),
  ];
  if (seller?.legalUrl !== undefined) {
    blocks.push(paragraph(link("Avís legal complet de l'associació", seller.legalUrl)));
  }
  const title = eventName === undefined ? 'Condicions de venda' : 'Qui ven';
  return { id: 'sale', title, language: 'ca', updatedOn: LEGAL_UPDATED_ON.sale, blocks };
}

/**
 * The privacy policy, for customers and members alike: what comandes itself does (docs/spec/domain.md), with the
 * association as the controller.
 */
export function privacyPolicy(seller: LegalSeller | undefined): LegalDocument {
  const blocks: LegalBlock[] = [
    paragraph(
      span(
        "Com tracta les dades Comandes, tant si hi demanes com a client des del mòbil com si hi treballes com a membre amb l'app Comandes.",
      ),
    ),

    heading('Responsable del tractament'),
    sellerFacts(seller),

    heading('Si demanes com a client'),
    list(
      [
        strong('La comanda'),
        span(": què demanes, l'import, la taula o el lloc on te la portem i, si el dones, un nom per cridar-te."),
      ],
      [
        strong('Un identificador anònim'),
        span(', guardat al mòbil, perquè hi vegis les teves comandes. No et demanem compte ni correu.'),
      ],
      [
        strong('El pagament'),
        span(
          ": el fa Stripe o, segons l'esdeveniment, el Banc Sabadell (amb Redsys). No veiem ni guardem la targeta: només l'import, l'estat i la referència del pagament.",
        ),
      ],
      [
        strong('El mòbil de Bizum'),
        span(
          ", si pagues amb Bizum aquí: l'enviem al Banc Sabadell (Redsys) i a Bizum perquè el teu banc et demani el pagament a la seva app. Nosaltres no el guardem: només, xifrat, mentre es fa el pagament, i una empremta, 24 hores, per evitar abusos. El teu mòbil el recorda fins que s'acaba l'esdeveniment, 12 hores com a molt, per a la propera comanda; la paperera del costat l'esborra.",
        ),
      ],
      [
        strong('La targeta'),
        span(
          ", si demanes que la recordem: la guarda el Banc Sabadell (Redsys). Nosaltres només en guardem una referència, la data de caducitat, la marca i les quatre últimes xifres, per pagar amb un toc les teves comandes següents en aquest esdeveniment. «Oblida-la» l'esborra.",
        ),
      ],
      [strong('Els avisos'), span(", si els actives: l'adreça d'avisos del navegador.")],
    ),
    paragraph(span(PAYMENT_CONNECTION_NOTICE)),

    heading('Si ets membre'),
    list(
      [
        strong('Qui ets'),
        span(
          ": el correu, el nom, el nom curt i els permisos que tens. Si entres amb Google, l'enllaç a la foto del teu compte, que veuen els altres membres; la foto es queda a Google, que la serveix al mòbil que la mostra.",
        ),
      ],
      [
        strong('Com entres'),
        span(
          ": amb el compte de Google de l'associació o amb un codi pel correu. Guardem la sessió i els dispositius on l'has oberta. Si ets responsable d'un esdeveniment, també el PIN, xifrat.",
        ),
      ],
      [
        strong('Què fas'),
        span(
          ": cada canvi (comandes, cobraments, retorns, caixes) queda registrat amb qui l'ha fet, quan i des de quin dispositiu.",
        ),
      ],
      [strong('Els avisos'), span(": l'identificador d'avisos del mòbil.")],
      [
        strong('Cobrar amb targeta'),
        span(': Stripe llegeix la targeta i fa servir la ubicació del mòbil. Comandes no les guarda.'),
      ],
      [
        strong('Els informes'),
        span(': el full de cada esdeveniment mostra les comandes i els cobraments de cada membre.'),
      ],
    ),

    heading('Per a tothom'),
    paragraph(
      span(
        "Les dades tècniques de cada connexió, com l'adreça IP, per protegir el servei d'abusos. Es guarden pocs dies.",
      ),
    ),

    heading('Per què, i amb quina base'),
    list(
      [span('Preparar, servir i cobrar les comandes: el contracte de compra (RGPD, art. 6.1.b).')],
      [span("Conservar comandes i pagaments per als comptes: l'obligació legal, comptable i fiscal (art. 6.1.c).")],
      [span('Els avisos al navegador: el teu consentiment, que retires desactivant-los (art. 6.1.a).')],
      [
        span(
          "L'entrada dels membres, el registre de canvis, els informes i la seguretat: el nostre interès legítim d'organitzar l'esdeveniment, quadrar la caixa i evitar abusos (art. 6.1.f).",
        ),
      ],
    ),
    paragraph(span('No fem perfils, ni decisions automàtiques, ni publicitat, ni analítica.')),

    heading('Qui més les tracta'),
    list(
      [
        strong('Stripe'),
        span(', que fa els pagaments com a responsable independent, amb la seva pròpia '),
        link('política de privadesa', 'https://stripe.com/es/privacy'),
        span('.'),
      ],
      [
        strong('Banc Sabadell'),
        span(
          ', quan pagues amb targeta (Redsys: a la seva pàgina segura o al seu formulari, aquí mateix) o amb Bizum aquí, que fa el pagament com a responsable independent.',
        ),
      ],
      [
        strong('Bizum i el teu banc'),
        span(', quan pagues amb Bizum: reben el teu mòbil i fan el pagament, com a responsables independents.'),
      ],
      [strong('Cloudflare'), span(': hi corre Comandes, en guarda les dades i fa entrar els membres.')],
      [
        strong('Google'),
        span(
          ": l'entrada dels membres amb compte de Google, les seves fotos, els fulls d'informes i els avisos de l'app Comandes als mòbils Android.",
        ),
      ],
      [strong('Apple'), span(": els avisos de l'app Comandes als iPhone.")],
      [strong("El servei d'avisos del teu navegador"), span(' (Google, Apple o Mozilla), si actives els avisos.')],
    ),
    paragraph(
      span(
        "Cloudflare, Google i Apple ho fan per encàrrec nostre (encarregats del tractament). Fora d'ells, només les autoritats, quan la llei ho obliga. No venem ni cedim dades a ningú.",
      ),
    ),

    heading('Fora de la Unió Europea'),
    paragraph(
      span(
        'Guardem les dades a la Unió Europea. Fora del Banc Sabadell, aquests proveïdors, o empreses del seu grup, són als Estats Units i hi poden tractar dades. Ho fan amb les garanties del RGPD: el Marc de privacitat de dades UE-EUA, si hi estan adherits, o les clàusules contractuals tipus de la Comissió Europea.',
      ),
    ),

    heading('Quant de temps'),
    list(
      [span('Comandes i pagaments: el temps que demanen les lleis comptables i fiscals.')],
      [
        span(
          'El mòbil de Bizum: xifrat, només mentre es fa el pagament; la seva empremta, 24 hores; al teu mòbil, unes hores.',
        ),
      ],
      [span("La referència de la targeta: fins que l'oblidis, caduqui o tanqui l'esdeveniment.")],
      [
        span(
          "L'adreça d'avisos del navegador: s'esborra quan es tanquen les teves comandes, o com a molt 24 hores després que tanqui l'esdeveniment.",
        ),
      ],
      [
        span(
          "L'identificador anònim: al mòbil, fins que l'esborris (la galeta caduca als 30 dies); al servidor, xifrat, amb les comandes.",
        ),
      ],
      [
        span(
          "Les dades dels membres: mentre tinguin accés. Les sessions caduquen si no s'obren en uns 30 dies, i les tauletes compartides quan tanca l'esdeveniment.",
        ),
      ],
      [
        span(
          'El registre de canvis i els informes: amb els comptes de cada esdeveniment, el temps que calgui per justificar-los.',
        ),
      ],
    ),

    heading('Els teus drets'),
    paragraph(
      span(
        "Pots demanar veure les teves dades, corregir-les, esborrar-les, limitar-ne o oposar-te'n a l'ús, i endur-te-les. El consentiment el pots retirar quan vulguis. Escriu a ",
      ),
      ...(seller === undefined
        ? [span("l'adreça de contacte de l'associació.")]
        : [link(seller.email, `mailto:${seller.email}`), span('.')]),
      span(" Si ets client, digues-nos l'esdeveniment i el número de comanda, perquè no sabem qui ets."),
    ),
    paragraph(
      span(
        "Les comandes i els pagaments els hem de conservar per llei, encara que en demanis l'esborrat. Si creus que no ho fem bé, pots reclamar a l'",
      ),
      link('Agència Espanyola de Protecció de Dades', 'https://www.aepd.es'),
      span('.'),
    ),
  ];
  if (seller?.privacyUrl !== undefined) {
    blocks.push(paragraph(link("Política de privadesa de l'associació", seller.privacyUrl)));
  }
  return { id: 'privacy', title: 'Privadesa', language: 'ca', updatedOn: LEGAL_UPDATED_ON.privacy, blocks };
}

/** Every legal text of an event, in the order to show them. */
export function legalDocuments(input: SaleTermsInput): readonly LegalDocument[] {
  return [saleTerms(input), privacyPolicy(input.seller)];
}
