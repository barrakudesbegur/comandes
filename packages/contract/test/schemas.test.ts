import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { cents, type DomainProblem, legalDocuments, PROBLEM_CODES, vatRate } from '@comandes/domain';

import {
  Action,
  assertProblemExtra,
  AvailabilityInput,
  components,
  CustomerStreamEvent,
  etag,
  exampleId,
  IdempotencyKey,
  idempotencyKeyValue,
  IfMatch,
  Landmark,
  LegalTexts,
  LineName,
  MemberSocketMessage,
  MenuEntryPatch,
  Order,
  OrderCreateInput,
  PROBLEM_SCHEMAS,
  PROBLEMS,
  problemFromDomain,
  problemType,
  PublicEvent,
  PublicStreamEvent,
  Session,
  TableId,
  Tables,
  toProblemBody,
  versionFromIfMatch,
  WebhookHeaders,
  WebhookPayload,
} from '../src/index.ts';

it('keeps internal count corrections out of the v1 approval actions', () => {
  expect(Action.safeParse('stock.count').success).toBe(false);
  expect(Action.safeParse('menu.edit').success).toBe(true);
});

const T = '2026-12-27T20:00:00.000Z';

function order(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: exampleId('order'),
    eventId: exampleId('event'),
    number: 12,
    status: 'ready',
    channel: 'customer',
    customerId: exampleId('customer'),
    handover: { kind: 'delivery', destination: { kind: 'table', tableId: 'k7m2q', tableLabel: '🌵' } },
    paymentChoice: 'payNow',
    lines: [
      {
        id: exampleId('line'),
        kind: 'menuEntry',
        menuEntryId: exampleId('menuEntry'),
        productId: exampleId('product'),
        productName: 'Cervesa',
        variantId: exampleId('variant'),
        options: [],
        lineName: { one: 'Cervesa', other: 'Cerveses' },
        otherPicks: [],
        unitPriceCents: 300,
        quantity: 2,
        totalCents: 600,
        vatRate: 10,
        alcohol: true,
        stationId: exampleId('station'),
      },
    ],
    tickets: [{ stationId: exampleId('station'), status: 'ready', readyAt: T, lineIds: [exampleId('line')] }],
    paymentState: 'paid',
    refunded: false,
    money: {
      itemsCents: 600,
      giveAwayCents: 0,
      dueCents: 600,
      paidCents: 600,
      balanceCents: 0,
      refundedCents: 0,
      pendingCents: 0,
      vat: [{ vatRate: 10, grossCents: 600, baseCents: 545, vatCents: 55 }],
    },
    payments: [
      {
        id: exampleId('payment'),
        orderId: exampleId('order'),
        method: 'customerPhone',
        amountCents: 600,
        status: 'succeeded',
        createdAt: T,
      },
    ],
    refunds: [],
    createdAt: T,
    placedAt: T,
    readyAt: T,
    autoClosed: false,
    updatedAt: T,
    seq: 1234,
    version: 3,
    ...overrides,
  };
}

describe('component examples', () => {
  it('all parse with their own schema', () => {
    for (const { name, schema } of components()) {
      const examples: unknown = z.globalRegistry.get(schema)?.['examples'];
      if (!Array.isArray(examples)) continue;
      for (const example of examples) {
        const result = schema.safeParse(example);
        expect({ name, issues: result.error?.issues }).toEqual({ name, issues: undefined });
      }
    }
  });
});

describe('orders', () => {
  it('parse a whole order, and brand its values', () => {
    const parsed = Order.parse(order());
    expect(parsed.lines[0]?.totalCents).toBe(600);
    expect(parsed.handover).toEqual({
      kind: 'delivery',
      destination: { kind: 'table', tableId: 'k7m2q', tableLabel: '🌵' },
    });
  });

  it('refuse nulls for absent fields', () => {
    expect(Order.safeParse(order({ number: null })).success).toBe(false);
    expect(Order.safeParse(order({ customerName: null })).success).toBe(false);
  });

  it('accept the quina player’s order', () => {
    const body = {
      lines: [
        {
          kind: 'menuEntry',
          menuEntryId: exampleId('menuEntry'),
          variantId: exampleId('variant'),
          optionIds: [],
          quantity: 1,
        },
      ],
      handover: { kind: 'delivery', destination: { kind: 'table', tableId: 'k7m2q' } },
      paymentChoice: 'payNow',
      expectedTotalCents: 300,
    };
    expect(OrderCreateInput.parse(body).lines).toHaveLength(1);
  });

  it('refuse bad lines, table ids and empty orders', () => {
    const line = {
      kind: 'menuEntry',
      menuEntryId: exampleId('menuEntry'),
      variantId: exampleId('variant'),
      optionIds: [],
      quantity: 1,
    };
    const handover = { kind: 'pickup' };
    expect(OrderCreateInput.safeParse({ lines: [], handover }).success).toBe(false);
    expect(OrderCreateInput.safeParse({ lines: [{ ...line, quantity: 0 }], handover }).success).toBe(false);
    expect(OrderCreateInput.safeParse({ lines: [{ ...line, quantity: 100 }], handover }).success).toBe(false);
    const { optionIds: _optionIds, ...withoutOptions } = line;
    expect(OrderCreateInput.safeParse({ lines: [withoutOptions], handover }).success).toBe(false);
    const toBadTable = { kind: 'delivery', destination: { kind: 'table', tableId: 'K7M2Q' } };
    expect(OrderCreateInput.safeParse({ lines: [line], handover: toBadTable }).success).toBe(false);
    const giveAwayWithoutNote = { ...line, giveAway: { reason: 'other' } };
    expect(OrderCreateInput.safeParse({ lines: [giveAwayWithoutNote], handover }).success).toBe(false);
    const customAmount = { kind: 'customAmount', description: 'Gots', amountCents: 150 };
    expect(OrderCreateInput.safeParse({ lines: [customAmount], handover: { kind: 'onTheSpot' } }).success).toBe(true);
    expect(OrderCreateInput.safeParse({ lines: [{ ...customAmount, description: '  ' }], handover }).success).toBe(
      false,
    );
  });
});

describe('menu', () => {
  it('takes absolute availabilities, like quina’s cloud sends', () => {
    expect(AvailabilityInput.parse({ kind: 'unavailable', reason: 'Durant la quina' })).toEqual({
      kind: 'unavailable',
      reason: 'Durant la quina',
    });
    expect(AvailabilityInput.safeParse({ kind: 'limited', remaining: -1 }).success).toBe(false);
    expect(AvailabilityInput.safeParse({ kind: 'closed' }).success).toBe(false);
    const patch = MenuEntryPatch.parse({
      prices: { variants: [{ variantId: exampleId('variant'), priceCents: 300 }] },
    });
    expect(patch.prices?.variants?.[0]?.priceCents).toBe(300);
  });

  it('takes a price label trimmed and short, and null to clear it (ADR 0013)', () => {
    expect(MenuEntryPatch.parse({ priceLabel: '  Des de la Quina 3 ' })).toEqual({ priceLabel: 'Des de la Quina 3' });
    expect(MenuEntryPatch.parse({ priceLabel: null })).toEqual({ priceLabel: null });
    expect(MenuEntryPatch.safeParse({ priceLabel: '   ' }).success).toBe(false);
    expect(MenuEntryPatch.safeParse({ priceLabel: 'x'.repeat(41) }).success).toBe(false);
    const line = {
      kind: 'menuEntry',
      menuEntryId: exampleId('menuEntry'),
      variantId: exampleId('variant'),
      optionIds: [],
      quantity: 1,
    };
    const input = (expectedPriceLabel: unknown) =>
      OrderCreateInput.safeParse({ lines: [{ ...line, expectedPriceLabel }], handover: { kind: 'pickup' } });
    expect(input('Des de la Quina 3').data?.lines[0]).toMatchObject({ expectedPriceLabel: 'Des de la Quina 3' });
    expect(input(null).data?.lines[0]).toMatchObject({ expectedPriceLabel: null });
    expect(input(3).success).toBe(false);
  });

  it('takes line names trimmed, non-empty and short', () => {
    expect(LineName.parse({ one: ' Estrella ', other: 'Estrelles' })).toEqual({ one: 'Estrella', other: 'Estrelles' });
    expect(LineName.safeParse({ one: '  ', other: 'Estrelles' }).success).toBe(false);
    expect(LineName.safeParse({ one: 'Estrella' }).success).toBe(false);
    expect(LineName.safeParse({ one: 'E', other: 'x'.repeat(61) }).success).toBe(false);
  });
});

describe('venue', () => {
  const stage = { id: exampleId('landmark'), label: 'Escenari', x: 268, y: 28, icon: 'stage' };

  it('takes a landmark as a point, or as a band with both a width and a height', () => {
    expect(Landmark.parse(stage)).toEqual(stage);
    expect(Landmark.parse({ ...stage, width: 168, height: 40 })).toEqual({ ...stage, width: 168, height: 40 });
    const widthOnly = Landmark.safeParse({ ...stage, width: 168 });
    expect(widthOnly.error?.issues.map((issue) => issue.path)).toEqual([['height']]);
    const heightOnly = Landmark.safeParse({ ...stage, height: 40 });
    expect(heightOnly.error?.issues.map((issue) => issue.path)).toEqual([['width']]);
    expect(Landmark.safeParse({ ...stage, width: 0, height: 40 }).success).toBe(false);
    expect(Landmark.safeParse({ ...stage, width: null, height: null }).success).toBe(false);
  });

  it('gives the tables with the map to draw them on, labels in the list only', () => {
    const tables = Tables.parse({
      tables: [{ id: 'k7m2q', label: 'A1' }],
      areas: [],
      version: 3,
      map: {
        width: 360,
        height: 388,
        tables: [{ id: 'k7m2q', shape: 'rect', x: 40, y: 90, width: 56, height: 52, rotation: 0, label: 'A1' }],
        landmarks: [{ ...stage, width: 168, height: 40 }],
        areas: [],
      },
    });
    // A label sent with the geometry isn't part of it: it's stripped.
    expect(tables.map.tables[0]).toEqual({
      id: 'k7m2q',
      shape: 'rect',
      x: 40,
      y: 90,
      width: 56,
      height: 52,
      rotation: 0,
    });
    expect(Tables.safeParse({ tables: [], areas: [], version: 3 }).success).toBe(false);
  });

  it('streams the venue map’s version: in the snapshot, and when it’s saved', () => {
    const snapshot = {
      type: 'snapshot',
      seq: 4,
      at: T,
      event: { status: 'open', customerOrdering: { paused: false } },
      readyBoard: { ready: [], preparing: [] },
      venueMapVersion: 2,
    };
    expect(PublicStreamEvent.parse(snapshot)).toEqual(snapshot);
    const updated = { type: 'venue_map.updated', seq: 5, at: T, version: 3 };
    expect(PublicStreamEvent.parse(updated)).toEqual(updated);
    expect(PublicStreamEvent.safeParse({ ...updated, version: 0 }).success).toBe(false);
  });
});

describe('public event', () => {
  it('leaves out stripe and seller when they aren’t set', () => {
    const examples: unknown = z.globalRegistry.get(PublicEvent)?.['examples'];
    const example: unknown = Array.isArray(examples) ? examples[0] : undefined;
    const parsed = PublicEvent.parse(example);
    const { stripe: _stripe, seller: _seller, ...rest } = parsed;
    expect(PublicEvent.safeParse(rest).success).toBe(true);
    expect(PublicEvent.safeParse({ ...rest, stripe: null }).success).toBe(false);
  });
});

describe('legal texts', () => {
  const notices = {
    ageRestriction: 'No venem alcohol a menors.',
    noWithdrawal: 'Sense desistiment.',
    notAnInvoice: 'No és una factura.',
  };
  const seller = {
    name: 'Barrakudes',
    taxId: 'G00000000',
    address: 'Begur',
    email: 'hola@example.org',
    phone: '+34 600 000 000',
    privacyUrl: 'https://example.org/privadesa',
    legalUrl: 'https://example.org/avis-legal',
  };

  it('take what the domain writes, with and without a seller', () => {
    for (const input of [
      { eventName: 'Quina', seller, notices },
      { eventName: 'Quina', seller: undefined, notices },
    ]) {
      expect(LegalTexts.safeParse({ documents: legalDocuments(input) }).success).toBe(true);
    }
  });

  it('refuse links that aren’t absolute and blocks without text', () => {
    const document = { id: 'sale', title: 'Qui ven', language: 'ca', updatedOn: '2026-12-04' };
    const paragraph = (href: string) => ({ type: 'paragraph', spans: [{ text: 'x', href }] });
    expect(LegalTexts.safeParse({ documents: [{ ...document, blocks: [paragraph('/privadesa')] }] }).success).toBe(
      false,
    );
    expect(
      LegalTexts.safeParse({ documents: [{ ...document, blocks: [paragraph('javascript:alert(1)')] }] }).success,
    ).toBe(false);
    expect(
      LegalTexts.safeParse({ documents: [{ ...document, blocks: [{ type: 'paragraph', spans: [] }] }] }).success,
    ).toBe(false);
  });
});

describe('headers', () => {
  it('read Idempotency-Key as a Structured Field String, or bare', () => {
    const key = '"8e03978e-40d5-43e8-bc93-6894a57f9324"';
    expect(IdempotencyKey.safeParse(key).success).toBe(true);
    expect(IdempotencyKey.safeParse(key.slice(1, -1)).success).toBe(true);
    expect(IdempotencyKey.safeParse('"short"').success).toBe(false);
    expect(IdempotencyKey.safeParse('"unbalanced-8e03978e-40d5').success).toBe(false);
    expect(idempotencyKeyValue(key)).toBe('8e03978e-40d5-43e8-bc93-6894a57f9324');
  });

  it('read If-Match versions and write ETags', () => {
    expect(IfMatch.safeParse('"3"').success).toBe(true);
    expect(IfMatch.safeParse('3').success).toBe(true);
    expect(IfMatch.safeParse('"0"').success).toBe(false);
    expect(IfMatch.safeParse('W/"3"').success).toBe(false);
    expect(versionFromIfMatch('"12"')).toBe(12);
    expect(etag(12)).toBe('"12"');
  });
});

describe('problems', () => {
  it('have stable kebab-case type URIs', () => {
    expect(problemType('soldOut')).toBe('https://comandes.barrakudesbegur.org/problems/sold-out');
    expect(problemType('cancelNeedsBar')).toBe('https://comandes.barrakudesbegur.org/problems/cancel-needs-bar');
    expect(new Set(PROBLEM_CODES.map(problemType)).size).toBe(PROBLEM_CODES.length);
  });

  it('turn every domain problem into a valid problem+json body', () => {
    const menuEntryId = exampleId('menuEntry');
    const problems: DomainProblem[] = [
      { code: 'validation', issues: [{ path: ['lines', 0, 'quantity'], message: 'Too many' }] },
      { code: 'soldOut', menuEntryId, remaining: 2, requested: 3 },
      { code: 'optionSoldOut', menuEntryId, optionId: exampleId('option') },
      { code: 'unavailable', menuEntryId, reason: 'Durant la quina' },
      { code: 'priceChanged', totalCents: cents(650), expectedTotalCents: cents(600) },
      {
        code: 'priceChanged',
        totalCents: cents(450),
        expectedTotalCents: cents(450),
        lines: [
          { lineIndex: 0, menuEntryId, unitPriceCents: cents(450), priceLabel: 'Des de la Quina 3' },
          { lineIndex: 2, menuEntryId, unitPriceCents: cents(150) },
        ],
      },
      {
        code: 'invalidSelection',
        issue: 'tooFewOptions',
        lineIndex: 0,
        menuEntryId,
        optionGroupId: exampleId('optionGroup'),
        min: 1,
        max: 1,
      },
      { code: 'eventNotOpen', eventStatus: 'closed' },
      { code: 'orderingPaused' },
      { code: 'customerBlocked' },
      {
        code: 'unpaidLimitReached',
        maxOpenOrders: 1,
        maxTotalCents: cents(3000),
        openOrders: 1,
        openTotalCents: cents(1200),
      },
      { code: 'invalidTransition', orderId: exampleId('order'), orderStatus: 'ready', command: 'cancel' },
      { code: 'cancelNeedsBar' },
      { code: 'unknownTable', tableId: TableId.parse('k7m2q') },
      { code: 'forbidden', action: 'refund.create' },
      { code: 'approvalRequired', action: 'refund.create' },
      { code: 'amountTooHigh', balanceCents: cents(300) },
      { code: 'amountTooLow', minimumCents: cents(50) },
      { code: 'refundTooHigh', refundableCents: cents(300) },
      { code: 'pinIncorrect', attemptsLeft: 3 },
      { code: 'pinLocked' },
      { code: 'versionConflict', currentVersion: 4 },
    ];
    for (const problem of problems) {
      const error = problemFromDomain(problem);
      const body = toProblemBody(error, { instance: '/v1/events/x/orders', requestId: exampleId('request') });
      const result = PROBLEM_SCHEMAS[problem.code].safeParse(body);
      expect({ code: problem.code, issues: result.error?.issues }).toEqual({ code: problem.code, issues: undefined });
    }
  });

  it('never let extension members overwrite the base members', () => {
    for (const code of PROBLEM_CODES) {
      expect(() => {
        assertProblemExtra(code, PROBLEMS[code].extra);
      }).not.toThrow();
    }
    expect(() => {
      assertProblemExtra('bad', { status: z.string(), remaining: z.int() });
    }).toThrow('Problem bad redefines base members: status');
    expect(() => {
      assertProblemExtra('bad', { code: z.string(), type: z.string() });
    }).toThrow('type, code');
    const body = toProblemBody(
      problemFromDomain({ code: 'invalidTransition', orderStatus: 'ready', command: 'cancel' }),
    );
    expect(body).toMatchObject({ status: 409, orderStatus: 'ready' });
  });

  it('fall back to internal for unknown codes, and keep a custom message as detail', () => {
    const body = toProblemBody({ code: 'SOMETHING', status: 500, message: 'Boom', data: undefined });
    expect(body).toMatchObject({ code: 'internal', status: 500, detail: 'Boom' });
    const plain = toProblemBody({ code: 'notFound', status: 404, message: 'Not found', data: {} });
    expect(plain).not.toHaveProperty('detail');
  });
});

describe('realtime', () => {
  it('parse webhook bodies and headers', () => {
    const body = {
      type: 'order.ready',
      timestamp: T,
      eventId: exampleId('event'),
      seq: 10,
      data: {
        order: {
          id: exampleId('order'),
          number: 12,
          status: 'ready',
          channel: 'customer',
          handover: { kind: 'pickup' },
          paymentState: 'paid',
          refunded: false,
          totalCents: 300,
          balanceCents: 0,
          updatedAt: T,
          version: 2,
        },
        change: { type: 'order.ticket_ready', lineIds: [exampleId('line')] },
      },
    };
    expect(WebhookPayload.parse(body).type).toBe('order.ready');
    const { change: _change, ...withoutChange } = body.data;
    expect(WebhookPayload.safeParse({ ...body, data: withoutChange }).success).toBe(false);
    expect(WebhookPayload.safeParse({ ...body, type: 'order.exploded' }).success).toBe(false);
    expect(
      WebhookHeaders.safeParse({
        'webhook-id': exampleId('webhookMessage'),
        'webhook-timestamp': '1798401600',
        'webhook-signature': 'v1,K5oZfzN95Z9UVu1EsfQmfVNQhnkZ2pj9o9NDN/H/pI4= v1,AbCd=',
      }).success,
    ).toBe(true);
  });

  it('parse stream and socket messages by type', () => {
    const event = CustomerStreamEvent.parse({ type: 'order.ready', seq: 5, at: T, order: order() });
    expect(event.type).toBe('order.ready');
    expect(CustomerStreamEvent.safeParse({ type: 'order.ready', seq: 5, at: T }).success).toBe(false);
    const delta = MemberSocketMessage.parse({
      type: 'order.upserted',
      seq: 9,
      prevSeq: 5,
      at: T,
      order: order(),
      change: { type: 'order.ready', memberId: exampleId('member'), identification: 'selected' },
    });
    expect(delta.type).toBe('order.upserted');
    expect(MemberSocketMessage.safeParse({ type: 'resumed', seq: 5, at: T }).success).toBe(true);
  });

  it('send a changed category whole, as the menu holds it, to customers and members', () => {
    const category = {
      id: exampleId('category'),
      name: 'Begudes',
      sortOrder: 1,
      tone: 'drink',
      icon: { url: 'https://comandes.barrakudesbegur.org/v1/illustrations/icon-copa.svg', mediaType: 'image/svg+xml' },
    };
    const updated = { type: 'menu.category_updated', seq: 7, at: T, category };
    expect(PublicStreamEvent.parse(updated)).toEqual(updated);
    expect(MemberSocketMessage.parse({ ...updated, prevSeq: 5 })).toEqual({ ...updated, prevSeq: 5 });
    expect(PublicStreamEvent.safeParse({ ...updated, category: { id: category.id } }).success).toBe(false);
  });

  it('keep tokens out of cookie sessions', () => {
    const base = {
      accessExpiresAt: T,
      refreshExpiresAt: T,
      member: {
        id: exampleId('member'),
        email: 'member@example.org',
        name: 'Laia',
        shortName: 'Laia',
        kind: 'barrakudes',
        admin: false,
        status: 'active',
        hasPin: true,
        pinLocked: false,
      },
      device: { id: exampleId('device'), kind: 'personal' },
    };
    const cookie = Session.parse({ transport: 'cookie', ...base, accessToken: 'mat_x' });
    expect(cookie).not.toHaveProperty('accessToken');
    expect(Session.safeParse({ transport: 'bearer', ...base }).success).toBe(false);
  });

  it('use the domain’s VAT rates', () => {
    expect(vatRate(10)).toBe(10);
  });
});
