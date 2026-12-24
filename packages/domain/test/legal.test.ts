import { describe, expect, it } from 'vitest';

import {
  DEFAULT_EVENT_NOTICES,
  LEGAL_DOCUMENT_IDS,
  type LegalBlock,
  type LegalDocument,
  legalDocuments,
  type LegalSeller,
  type LegalSpan,
  PAYMENT_CONNECTION_NOTICE,
  privacyPolicy,
  saleTerms,
  SELLER_MISSING,
} from '../src/index.ts';

const seller: LegalSeller = {
  name: 'Associació de prova',
  taxId: 'G00000000',
  address: 'Carrer Major 1, Begur',
  email: 'hola@example.org',
  phone: '+34 600 00 00 00',
};

const notices = {
  ageRestriction: 'No venem alcohol a menors de 18 anys.',
  noWithdrawal: 'No hi ha dret de desistiment.',
  notAnInvoice: 'Això no és una factura.',
};

const input = { eventName: 'Quina Musical', seller, notices };

function spansOf(block: LegalBlock): readonly LegalSpan[] {
  switch (block.type) {
    case 'heading':
      return [{ text: block.text }];
    case 'paragraph':
      return block.spans;
    case 'list':
      return block.items.flat();
    case 'facts':
      return block.items.flatMap((fact) => [{ text: fact.label }, ...fact.spans]);
  }
}

const textOf = (document: LegalDocument): string =>
  document.blocks
    .map((block) =>
      spansOf(block)
        .map((s) => s.text)
        .join(''),
    )
    .join('\n');

const hrefsOf = (document: LegalDocument): string[] =>
  document.blocks.flatMap((block) => spansOf(block).flatMap((s) => (s.href === undefined ? [] : [s.href])));

describe('legalDocuments', () => {
  it('gives «Qui ven» and then the privacy policy, in Catalan, with the date each text changed', () => {
    const documents = legalDocuments(input);
    expect(documents.map((d) => d.id)).toStrictEqual([...LEGAL_DOCUMENT_IDS]);
    expect(documents.map((d) => d.title)).toStrictEqual(['Qui ven', 'Privadesa']);
    for (const document of documents) {
      expect(document.language).toBe('ca');
      expect(document.updatedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
      expect(Number.isNaN(Date.parse(document.updatedOn))).toBe(false);
    }
  });

  it('never has an empty block, an empty span or a doubled space', () => {
    const site = { seller, notices: DEFAULT_EVENT_NOTICES };
    for (const document of [
      ...legalDocuments(input),
      ...legalDocuments({ ...input, seller: undefined }),
      saleTerms(site),
      saleTerms({ ...site, seller: undefined }),
    ]) {
      for (const block of document.blocks) {
        const spans = spansOf(block);
        expect(spans.length).toBeGreaterThan(0);
        for (const s of spans) expect(s.text).not.toBe('');
        expect(spans.map((s) => s.text).join('')).not.toMatch(/ {2}/u);
      }
    }
  });

  it('links only to absolute https, mailto and tel addresses', () => {
    const withUrls = { ...seller, privacyUrl: 'https://example.org/p', legalUrl: 'https://example.org/l' };
    for (const document of legalDocuments({ ...input, seller: withUrls })) {
      for (const href of hrefsOf(document)) expect(href).toMatch(/^(?:https:\/\/|mailto:|tel:)\S+$/u);
    }
  });
});

describe('saleTerms', () => {
  it('names the seller, the event and its notices, and says how refunds work', () => {
    const document = saleTerms(input);
    expect(document.blocks[0]).toStrictEqual({
      type: 'facts',
      items: [
        { label: 'Nom', spans: [{ text: seller.name }] },
        { label: 'NIF', spans: [{ text: seller.taxId }] },
        { label: 'Adreça', spans: [{ text: seller.address }] },
        {
          label: 'Contacte',
          spans: [
            { text: seller.email, href: 'mailto:hola@example.org' },
            { text: ' · ' },
            { text: '+34 600 00 00 00', href: 'tel:+34600000000' },
          ],
        },
      ],
    });
    const text = textOf(document);
    expect(document.title).toBe('Qui ven');
    expect(text).toContain("A l'esdeveniment Quina Musical venem");
    expect(text).toContain("Els preus inclouen l'IVA.");
    for (const notice of Object.values(notices)) expect(text).toContain(notice);
    expect(text).toContain('et tornem els diners pel mateix mitjà');
    expect(text).toContain(`escriu a ${seller.email}.`);
    expect(text).not.toContain('Stripe');
  });

  it('says plainly that nothing is shipped, and how cancellations and refunds work', () => {
    const document = saleTerms(input);
    const headings = document.blocks.flatMap((block) => (block.type === 'heading' ? [block.text] : []));
    expect(headings).toStrictEqual(['La venda', 'Sense enviaments', 'Pagar', 'Cancel·lacions i devolucions']);
    const text = textOf(document);
    expect(text).toContain('No enviem res a domicili');
    expect(text).toContain('la reculls a la barra o te la portem a la taula');
    expect(text).toContain('Si cancel·les una comanda pagada abans que estigui llesta, et tornem els diners.');
    expect(text).toContain("t'ho canviem o et tornem els diners");
  });

  it('says what shipping and returns cost, and where returns happen (Sabadell, 11 Dec 2026)', () => {
    for (const document of [saleTerms(input), saleTerms({ seller, notices: DEFAULT_EVENT_NOTICES })]) {
      const text = textOf(document);
      expect(text).toContain("no hi ha despeses d'enviament ni de duanes");
      expect(text).toContain("No et costa res ni has d'enviar res: es resol allà mateix, a l'esdeveniment, a Espanya.");
    }
  });

  it('is the site-wide «Condicions de venda» without an event, for every event', () => {
    const document = saleTerms({ seller, notices: DEFAULT_EVENT_NOTICES });
    expect(document.id).toBe('sale');
    expect(document.title).toBe('Condicions de venda');
    expect(document.blocks[0]?.type).toBe('facts');
    const text = textOf(document);
    expect(text).toContain("Als esdeveniments de l'associació venem");
    expect(text).not.toContain("l'esdeveniment ");
    for (const notice of Object.values(DEFAULT_EVENT_NOTICES)) expect(text).toContain(notice);
    expect(text).toContain('No enviem res a domicili');
  });

  it('points to the association in general for anything else while there is no seller', () => {
    const text = textOf(saleTerms({ ...input, seller: undefined }));
    expect(text).toContain("Per a qualsevol altra cosa, escriu a l'adreça de contacte de l'associació.");
  });

  it('leaves the phone out when there is none', () => {
    const { phone: _phone, ...withoutPhone } = seller;
    const facts = saleTerms({ ...input, seller: withoutPhone }).blocks[0];
    expect(facts?.type === 'facts' ? facts.items.at(-1) : undefined).toStrictEqual({
      label: 'Contacte',
      spans: [{ text: seller.email, href: 'mailto:hola@example.org' }],
    });
  });

  it('says the seller is missing, muted, until an admin fills it in', () => {
    const document = saleTerms({ ...input, seller: undefined });
    expect(document.blocks[0]).toStrictEqual({ type: 'paragraph', spans: [{ text: SELLER_MISSING }], note: true });
    expect(document.blocks.some((block) => block.type === 'facts')).toBe(false);
  });

  it("links the association's own legal notice only when it has one", () => {
    expect(hrefsOf(saleTerms(input))).not.toContain('https://example.org/l');
    expect(hrefsOf(saleTerms({ ...input, seller: { ...seller, legalUrl: 'https://example.org/l' } }))).toContain(
      'https://example.org/l',
    );
  });
});

describe('privacyPolicy', () => {
  it('names the seller as controller and as the address for rights', () => {
    const document = privacyPolicy(seller);
    const controller = document.blocks.findIndex(
      (block) => block.type === 'heading' && block.text === 'Responsable del tractament',
    );
    expect(document.blocks[controller + 1]?.type).toBe('facts');
    expect(textOf(document)).toContain(`Escriu a ${seller.email}.`);
    expect(hrefsOf(document)).toContain('https://www.aepd.es');
  });

  it('points to the association in general while there is no seller', () => {
    const document = privacyPolicy(undefined);
    expect(textOf(document)).toContain("Escriu a l'adreça de contacte de l'associació.");
    expect(document.blocks.some((block) => block.type === 'paragraph' && block.note === true)).toBe(true);
  });

  it('names who delivers the app’s notices: Apple and Google, straight from us (ADR 0016)', () => {
    const text = textOf(privacyPolicy(seller));
    expect(text).toContain("els avisos de l'app Comandes als mòbils Android");
    expect(text).toContain("Apple: els avisos de l'app Comandes als iPhone.");
    expect(text).toContain('Cloudflare, Google i Apple ho fan per encàrrec nostre');
    expect(text).not.toContain('Expo');
  });

  it('names both online payment providers, and the bank as the EU one', () => {
    const text = textOf(privacyPolicy(seller));
    expect(text).toContain("el fa Stripe o, segons l'esdeveniment, el Banc Sabadell (amb Redsys)");
    expect(text).toContain(
      'Banc Sabadell, quan pagues amb targeta (Redsys: a la seva pàgina segura o al seu formulari, aquí mateix)',
    );
    expect(text).toContain('Fora del Banc Sabadell, aquests proveïdors');
  });

  it('says what happens to a kept card, and how long its reference stays', () => {
    const text = textOf(privacyPolicy(seller));
    expect(text).toContain('La targeta, si demanes que la recordem: la guarda el Banc Sabadell (Redsys).');
    expect(text).toContain("La referència de la targeta: fins que l'oblidis, caduqui o tanqui l'esdeveniment.");
  });

  it('says what happens to the mobile of a Bizum payment from our page, and how long it’s kept', () => {
    const text = textOf(privacyPolicy(seller));
    expect(text).toContain("El mòbil de Bizum, si pagues amb Bizum aquí: l'enviem al Banc Sabadell (Redsys) i a Bizum");
    expect(text).toContain('una empremta, 24 hores, per evitar abusos');
    expect(text).toContain('Bizum i el teu banc, quan pagues amb Bizum');
    expect(text).not.toContain('ni telèfon');
  });

  it('says that the connection goes to the card issuer to validate the payment (EMVCo, PSD2)', () => {
    for (const document of [privacyPolicy(seller), privacyPolicy(undefined)]) {
      expect(textOf(document)).toContain(PAYMENT_CONNECTION_NOTICE);
    }
    expect(PAYMENT_CONNECTION_NOTICE).toContain('banc emissor de la targeta');
  });

  it("links the association's own privacy policy only when it has one", () => {
    expect(hrefsOf(privacyPolicy(seller))).not.toContain('https://example.org/p');
    expect(hrefsOf(privacyPolicy({ ...seller, privacyUrl: 'https://example.org/p' }))).toContain(
      'https://example.org/p',
    );
  });
});
