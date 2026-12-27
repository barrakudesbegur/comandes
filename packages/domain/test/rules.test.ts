import { describe, expect, it } from 'vitest';

import {
  ACTION_RULES,
  ACTIONS,
  approvalCovers,
  authorize,
  stockCountAction,
  canPayAtHandover,
  canWorkAt,
  cents,
  checkCustomerOrder,
  copyVenueMap,
  currentPurchasePrice,
  DEFAULT_TABLE_LINK_TEMPLATE,
  UNPAID_ORDER_CEILING,
  defaultTableLinkTemplate,
  deliveryAudience,
  ENTRY_AUDIENCES,
  EVENT_LOG_ENTRY_TYPES,
  FRESH_PIN_STATE,
  hasGap,
  isTableLinkTemplate,
  isWeakPin,
  LANDMARK_ICONS,
  landmarkIcon,
  type MemberAccess,
  mayChangeMenuEntry,
  mayReadOrders,
  needsApprovalOnSharedDevice,
  nextEventStatus,
  nextWebhookAttemptAt,
  parseWebhookSignatures,
  type PinState,
  planEventClose,
  recordPinAttempt,
  redactSecrets,
  replaceAssignments,
  scopeFieldOf,
  tableLink,
  validateProduct,
  validateVenueMap,
  type VenueMapContent,
  WEBHOOK_EVENT_TYPES,
  WEBHOOK_RETRY_DELAYS_MS,
  webhookSignedContent,
} from '../src/index.ts';
import { EVENT, id, MEMBER, OTHER_MEMBER, table } from './fixtures.ts';

const barrakudes: MemberAccess = { id: MEMBER, kind: 'barrakudes', status: 'active', admin: false };
const open = { id: EVENT, status: 'open' } as const;
const personal = { kind: 'personal' } as const;
const shared = { kind: 'shared' } as const;

describe('who may work at an event', () => {
  it('is any active barrakudes member, or an external member invited to it', () => {
    expect(canWorkAt(barrakudes, EVENT)).toBe(true);
    expect(canWorkAt({ ...barrakudes, status: 'disabled' }, EVENT)).toBe(false);
    const external: MemberAccess = {
      id: OTHER_MEMBER,
      kind: 'external',
      status: 'active',
      admin: false,
      invitedTo: [EVENT],
    };
    expect(canWorkAt(external, EVENT)).toBe(true);
    expect(canWorkAt(external, id('event'))).toBe(false);
    expect(canWorkAt({ ...external, invitedTo: 'permanent' }, id('event'))).toBe(true);
    const { invitedTo: _invitedTo, ...uninvited } = external;
    expect(canWorkAt(uninvited, EVENT)).toBe(false);
  });
});

describe('authorize', () => {
  it('lets the selected member correct a running count, even when sold out, only during service', () => {
    expect(stockCountAction('open', 0)).toBe('stock.count');
    expect(stockCountAction('open', undefined)).toBe('menu.edit');
    expect(stockCountAction('draft', 5)).toBe('menu.edit');
    expect(stockCountAction('closed', 5)).toBe('menu.edit');
    expect(stockCountAction(undefined, 5)).toBe('menu.edit');
    expect(
      authorize({ action: 'stock.count', member: barrakudes, device: shared, event: open, isManager: false }),
    ).toEqual({
      ok: true,
      value: { memberId: MEMBER, identification: 'selected' },
    });
  });

  it('lets any member do everyday work at an open event, identified by how they signed in', () => {
    expect(
      authorize({ action: 'order.place', member: barrakudes, device: personal, event: open, isManager: false }),
    ).toEqual({
      ok: true,
      value: { memberId: MEMBER, identification: 'session' },
    });
    expect(
      authorize({ action: 'payment.take', member: barrakudes, device: shared, event: open, isManager: false }),
    ).toEqual({
      ok: true,
      value: { memberId: MEMBER, identification: 'selected' },
    });
  });

  it('allows everyday work only while the event is open', () => {
    expect(
      authorize({
        action: 'order.place',
        member: barrakudes,
        device: personal,
        event: { id: EVENT, status: 'draft' },
        isManager: true,
      }),
    ).toEqual({
      ok: false,
      error: { code: 'eventNotOpen', eventStatus: 'draft' },
    });
    expect(
      authorize({
        action: 'menu.edit',
        member: barrakudes,
        device: personal,
        event: { id: EVENT, status: 'draft' },
        isManager: true,
      }).ok,
    ).toBe(true);
    expect(
      authorize({ action: 'event.open', member: barrakudes, device: personal, event: open, isManager: true }),
    ).toMatchObject({
      ok: false,
      error: { code: 'eventNotOpen' },
    });
  });

  it('lets a manager act directly on their own phone, and asks for a PIN on a shared device', () => {
    expect(
      authorize({ action: 'refund.create', member: barrakudes, device: personal, event: open, isManager: true }),
    ).toEqual({
      ok: true,
      value: { memberId: MEMBER, identification: 'session' },
    });
    expect(
      authorize({ action: 'refund.create', member: barrakudes, device: shared, event: open, isManager: true }),
    ).toEqual({
      ok: false,
      error: { code: 'approvalRequired', action: 'refund.create' },
    });
    expect(
      authorize({ action: 'refund.create', member: barrakudes, device: personal, event: open, isManager: false }),
    ).toEqual({
      ok: false,
      error: { code: 'approvalRequired', action: 'refund.create' },
    });
  });

  it('records the approver, and a manager approving their own action as verified by PIN', () => {
    const approval = { approverId: OTHER_MEMBER, approverIsManager: true, approverIsAdmin: false };
    expect(
      authorize({
        action: 'refund.create',
        member: barrakudes,
        device: shared,
        event: open,
        isManager: false,
        approval,
      }),
    ).toEqual({
      ok: true,
      value: { memberId: MEMBER, identification: 'selected', approverId: OTHER_MEMBER },
    });
    const own = { approverId: MEMBER, approverIsManager: true, approverIsAdmin: false };
    expect(
      authorize({
        action: 'refund.create',
        member: barrakudes,
        device: shared,
        event: open,
        isManager: true,
        approval: own,
      }),
    ).toEqual({
      ok: true,
      value: { memberId: MEMBER, identification: 'pin', approverId: MEMBER },
    });
    const notManager = { approverId: OTHER_MEMBER, approverIsManager: false, approverIsAdmin: false };
    expect(
      authorize({
        action: 'refund.create',
        member: barrakudes,
        device: shared,
        event: open,
        isManager: false,
        approval: notManager,
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
  });

  it('keeps admin actions for admins, at every event', () => {
    expect(authorize({ action: 'catalog.edit', member: barrakudes, device: personal, isManager: true })).toMatchObject({
      ok: false,
      error: { code: 'approvalRequired' },
    });
    const admin = { ...barrakudes, admin: true };
    expect(authorize({ action: 'catalog.edit', member: admin, device: personal, isManager: false }).ok).toBe(true);
    expect(
      authorize({ action: 'refund.create', member: admin, device: personal, event: open, isManager: false }).ok,
    ).toBe(true);
    const managerApproval = { approverId: OTHER_MEMBER, approverIsManager: true, approverIsAdmin: false };
    expect(
      authorize({
        action: 'catalog.edit',
        member: barrakudes,
        device: shared,
        isManager: false,
        approval: managerApproval,
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
  });

  it('refuses disabled members and members of other events', () => {
    expect(
      authorize({
        action: 'order.place',
        member: { ...barrakudes, status: 'disabled' },
        device: personal,
        event: open,
        isManager: false,
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
    const external: MemberAccess = {
      id: OTHER_MEMBER,
      kind: 'external',
      status: 'active',
      admin: false,
      invitedTo: [],
    };
    expect(
      authorize({ action: 'order.place', member: external, device: personal, event: open, isManager: false }),
    ).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
    expect(authorize({ action: 'order.place', member: barrakudes, device: personal, isManager: false })).toMatchObject({
      ok: false,
    });
  });

  it('asks a shared device for a PIN on every manager and admin action, and on no everyday one', () => {
    for (const action of ACTIONS) {
      expect(needsApprovalOnSharedDevice(action)).toBe(ACTION_RULES[action].level !== 'member');
    }
    expect(needsApprovalOnSharedDevice('order.removeLineIdCheckFailed')).toBe(false);
    expect(needsApprovalOnSharedDevice('cashBox.count')).toBe(true);
  });
});

describe('PINs and approvals', () => {
  it('lock after five wrong PINs, and clear on a right one', () => {
    let state: PinState = FRESH_PIN_STATE;
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const result = recordPinAttempt(state, false);
      expect(result.outcome).toEqual({ ok: false, error: { code: 'pinIncorrect', attemptsLeft: 5 - attempt } });
      state = result.state;
    }
    expect(recordPinAttempt(state, true).state).toEqual(FRESH_PIN_STATE);
    const locked = recordPinAttempt(state, false);
    expect(locked).toEqual({
      state: { failures: 5, locked: true },
      outcome: { ok: false, error: { code: 'pinLocked' } },
    });
    expect(recordPinAttempt(locked.state, true).outcome).toEqual({ ok: false, error: { code: 'pinLocked' } });
  });

  it('refuse trivial PINs', () => {
    for (const pin of ['0000', '1111', '1234', '6789', '4321', '0123', '123', '12345', 'abcd']) {
      expect(isWeakPin(pin)).toBe(true);
    }
    for (const pin of ['2580', '1357', '9024']) expect(isWeakPin(pin)).toBe(false);
  });

  it('cover one action, one target, once, for a short while', () => {
    const order = id('order');
    const approval = {
      approverId: OTHER_MEMBER,
      action: 'refund.create',
      eventId: EVENT,
      targetId: order,
      expiresAt: '2026-12-27T20:02:00.000Z',
    } as const;
    const now = '2026-12-27T20:01:00.000Z';
    expect(approvalCovers(approval, { action: 'refund.create', eventId: EVENT, targetId: order, now })).toBe(true);
    expect(approvalCovers(approval, { action: 'menu.edit', eventId: EVENT, targetId: order, now })).toBe(false);
    expect(approvalCovers(approval, { action: 'refund.create', eventId: EVENT, targetId: id('order'), now })).toBe(
      false,
    );
    expect(approvalCovers(approval, { action: 'refund.create', eventId: id('event'), targetId: order, now })).toBe(
      false,
    );
    expect(
      approvalCovers(approval, {
        action: 'refund.create',
        eventId: EVENT,
        targetId: order,
        now: '2026-12-27T20:02:00.000Z',
      }),
    ).toBe(false);
    expect(
      approvalCovers({ ...approval, usedAt: now }, { action: 'refund.create', eventId: EVENT, targetId: order, now }),
    ).toBe(false);
  });
});

describe('customer limits', () => {
  const base = {
    eventStatus: 'open',
    customerOrderingPaused: false,
    customerBlocked: false,
    limits: UNPAID_ORDER_CEILING,
    openUnpaidBalances: [],
    paymentChoice: 'atHandover',
    totalCents: cents(1200),
  } as const;

  it('let a customer order anything unpaid, up to a ceiling against abuse', () => {
    expect(checkCustomerOrder(base)).toEqual({ ok: true, value: undefined });
    expect(checkCustomerOrder({ ...base, totalCents: cents(30_000) }).ok).toBe(true);
    expect(checkCustomerOrder({ ...base, openUnpaidBalances: [cents(500), cents(4000)] }).ok).toBe(true);
    expect(checkCustomerOrder({ ...base, totalCents: cents(100_001) })).toEqual({
      ok: false,
      error: {
        code: 'unpaidLimitReached',
        maxOpenOrders: 10,
        maxTotalCents: 100_000,
        openOrders: 0,
        openTotalCents: 0,
      },
    });
    const ten = Array.from({ length: 10 }, () => cents(100));
    expect(checkCustomerOrder({ ...base, openUnpaidBalances: ten })).toMatchObject({
      ok: false,
      error: { openOrders: 10 },
    });
    expect(canPayAtHandover(UNPAID_ORDER_CEILING, [cents(9000)], cents(2999))).toBe(true);
    expect(canPayAtHandover(UNPAID_ORDER_CEILING, ten, cents(100))).toBe(false);
  });

  it('don’t count orders paid now', () => {
    expect(
      checkCustomerOrder({
        ...base,
        paymentChoice: 'payNow',
        openUnpaidBalances: [cents(2500)],
        totalCents: cents(9000),
      }).ok,
    ).toBe(true);
  });

  it('refuse while closed, paused or blocked, in that order', () => {
    expect(checkCustomerOrder({ ...base, eventStatus: 'closed', customerOrderingPaused: true })).toEqual({
      ok: false,
      error: { code: 'eventNotOpen', eventStatus: 'closed' },
    });
    expect(checkCustomerOrder({ ...base, customerOrderingPaused: true, customerBlocked: true })).toEqual({
      ok: false,
      error: { code: 'orderingPaused' },
    });
    expect(checkCustomerOrder({ ...base, customerBlocked: true, paymentChoice: 'payNow' })).toEqual({
      ok: false,
      error: { code: 'customerBlocked' },
    });
  });

  it('follow the limits given', () => {
    const limits = { maxOpenOrders: 2, maxTotalCents: cents(5000) };
    expect(checkCustomerOrder({ ...base, limits, openUnpaidBalances: [cents(2000)], totalCents: cents(3000) }).ok).toBe(
      true,
    );
    expect(checkCustomerOrder({ ...base, limits, openUnpaidBalances: [cents(2000)], totalCents: cents(3001) }).ok).toBe(
      false,
    );
  });
});

describe('the venue map', () => {
  const area = id('area');
  const map: VenueMapContent = {
    width: 400,
    height: 300,
    tables: [
      { id: table('k7m2q'), label: '🌵', shape: 'round', x: 10, y: 10, width: 8, height: 8, rotation: 0, areaId: area },
      { id: table('a1b2c'), label: '12', shape: 'rect', x: 30, y: 10, width: 12, height: 6, rotation: 90 },
    ],
    landmarks: [{ id: id('landmark'), label: 'Barra', x: 0, y: 0 }],
    areas: [{ id: area, label: 'Carpa', x: 0, y: 0, width: 200, height: 150 }],
  };

  it('accepts a sound map', () => {
    expect(validateVenueMap(map)).toEqual({ ok: true, value: undefined });
  });

  it('refuses duplicate ids and labels, empty or long labels, unknown areas and bad sizes', () => {
    const [first, second] = map.tables;
    if (first === undefined || second === undefined) throw new Error('tables');
    const broken: VenueMapContent = {
      ...map,
      tables: [
        first,
        { ...second, id: first.id },
        { ...second, id: table('zzzzz'), label: ' 12 ' },
        { ...second, id: table('yyyyy'), label: '' },
        { ...second, id: table('xxxxx'), label: 'x'.repeat(25), areaId: id('area'), width: 0 },
      ],
    };
    const result = validateVenueMap(broken);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.map((issue) => issue.message)).toEqual([
      'Duplicate table id',
      'Same label as table 1',
      'Empty label',
      'Longer than 24 characters',
      'Unknown area',
      'Size must be positive',
    ]);
  });

  it('treats labels the same whatever their case', () => {
    const [first, second] = map.tables;
    if (first === undefined || second === undefined) throw new Error('tables');
    const result = validateVenueMap({
      ...map,
      tables: [
        { ...first, label: 'Escenari' },
        { ...second, label: 'escenari' },
      ],
    });
    expect(result.ok).toBe(false);
  });

  it('takes a landmark’s size whole: a width and a height for a band, or neither for a label', () => {
    const landmark = { id: id('landmark'), label: 'Escenari', x: 268, y: 28 };
    const band = { ...landmark, width: 168, height: 40 };
    expect(validateVenueMap({ ...map, landmarks: [landmark, { ...band, id: id('landmark') }] }).ok).toBe(true);
    const result = validateVenueMap({
      ...map,
      landmarks: [
        { ...landmark, width: 168 },
        { ...landmark, id: id('landmark'), height: 40 },
        { ...band, id: id('landmark'), height: 0 },
      ],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toEqual([
      { path: ['landmarks', 0, 'height'], message: 'A landmark has both a width and a height, or neither' },
      { path: ['landmarks', 1, 'width'], message: 'A landmark has both a width and a height, or neither' },
      { path: ['landmarks', 2], message: 'Size must be positive' },
    ]);
  });

  it('shows a landmark’s icon from its name in English or Catalan, and a pin otherwise', () => {
    expect(
      ['bar', ' Barra ', 'escenari', 'stage', 'door', 'Entrada', 'porta', 'WC', 'lavabos'].map(landmarkIcon),
    ).toEqual(['bar', 'bar', 'stage', 'stage', 'entrance', 'entrance', 'entrance', 'wc', 'wc']);
    expect(['prizes', 'Premis', ' premi ', 'prize'].map(landmarkIcon)).toEqual(
      Array.from({ length: 4 }, () => 'prizes'),
    );
    expect([undefined, '', '  ', 'pin', 'guarda-roba', 'constructor'].map(landmarkIcon)).toEqual(
      Array.from({ length: 6 }, () => 'pin'),
    );
    for (const icon of LANDMARK_ICONS) expect(landmarkIcon(icon)).toBe(icon);
  });

  it('makes table links from the event’s template', () => {
    expect(DEFAULT_TABLE_LINK_TEMPLATE).toBe('https://comandes.barrakudesbegur.org/{eventSlug}/t/{tableId}');
    expect(defaultTableLinkTemplate('https://comandes-staging.barrakudesbegur.org/')).toBe(
      'https://comandes-staging.barrakudesbegur.org/{eventSlug}/t/{tableId}',
    );
    expect(tableLink(DEFAULT_TABLE_LINK_TEMPLATE, { tableId: table('k7m2q'), eventSlug: 'quina-2026' })).toBe(
      'https://comandes.barrakudesbegur.org/quina-2026/t/k7m2q',
    );
    expect(
      tableLink('https://quina.barrakudesbegur.org/?taula={tableId}&t2={tableId}', {
        tableId: table('a1b2c'),
        eventSlug: 'quina-2026',
      }),
    ).toBe('https://quina.barrakudesbegur.org/?taula=a1b2c&t2=a1b2c');
  });

  it('accepts only https table link templates that name the table', () => {
    for (const template of [
      DEFAULT_TABLE_LINK_TEMPLATE,
      'https://quina.barrakudesbegur.org/?taula={tableId}',
      'https://quina.barrakudesbegur.org:8443/{eventSlug}#{tableId}',
      'http://localhost:5173/{eventSlug}/t/{tableId}',
      'http://127.0.0.1/t/{tableId}',
    ]) {
      expect(isTableLinkTemplate(template)).toBe(true);
    }
    for (const template of [
      'https://comandes.barrakudesbegur.org/{eventSlug}/t/',
      'http://comandes.barrakudesbegur.org/t/{tableId}',
      'https://{eventSlug}.barrakudesbegur.org/t/{tableId}',
      'https://comandes.barrakudesbegur.org/t/{tableId}/{table}',
      'https://comandes.barrakudesbegur.org/t /{tableId}',
      'javascript:alert({tableId})',
      'https://comandes.barrakudesbegur.org',
      `https://comandes.barrakudesbegur.org/${'x'.repeat(300)}/{tableId}`,
      42,
    ]) {
      expect(isTableLinkTemplate(template)).toBe(false);
    }
  });

  it('keeps every table id when copied to another event', () => {
    const copy = copyVenueMap(map);
    expect(copy.version).toBe(1);
    expect(copy.tables.map((t) => t.id)).toEqual(['k7m2q', 'a1b2c']);
  });

  it('replaces one member’s assigned tables, and tells their members about ready deliveries', () => {
    const one = replaceAssignments([], MEMBER, [table('k7m2q'), table('a1b2c'), table('k7m2q')]);
    expect(one).toEqual([
      { memberId: MEMBER, tableId: 'k7m2q' },
      { memberId: MEMBER, tableId: 'a1b2c' },
    ]);
    const two = replaceAssignments(one, OTHER_MEMBER, [table('a1b2c')]);
    expect(deliveryAudience(two, table('a1b2c'))).toEqual({ kind: 'assigned', memberIds: [MEMBER, OTHER_MEMBER] });
    expect(deliveryAudience(two, table('zzzzz'))).toEqual({ kind: 'everyone' });
    expect(deliveryAudience(two, undefined)).toEqual({ kind: 'everyone' });
    expect(replaceAssignments(two, MEMBER, [])).toEqual([{ memberId: OTHER_MEMBER, tableId: 'a1b2c' }]);
  });
});

describe('the event lifecycle', () => {
  it('goes draft → open → closed, and closed → open to fix a mistake', () => {
    expect(nextEventStatus('draft', 'open')).toEqual({ ok: true, value: 'open' });
    expect(nextEventStatus('open', 'close')).toEqual({ ok: true, value: 'closed' });
    expect(nextEventStatus('closed', 'reopen')).toEqual({ ok: true, value: 'open' });
    expect(nextEventStatus('draft', 'close').ok).toBe(false);
    expect(nextEventStatus('open', 'open').ok).toBe(false);
  });

  it('closes leftover orders, lists the unpaid ones, and expires orders still waiting for their payment', () => {
    const [a, b, c, d] = [id('order'), id('order'), id('order'), id('order')];
    expect(
      planEventClose([
        { id: a, status: 'placed', balanceCents: 0 },
        { id: b, status: 'ready', balanceCents: 300 },
        { id: c, status: 'awaitingPayment', balanceCents: 600 },
        { id: d, status: 'handedOver', balanceCents: 0 },
      ]),
    ).toEqual({ autoClose: [a, b], autoClosedUnpaid: [b], expire: [c] });
  });
});

describe('the event log', () => {
  it('gives every entry type an audience', () => {
    for (const type of EVENT_LOG_ENTRY_TYPES) expect(ENTRY_AUDIENCES[type]).toBeDefined();
  });

  it('keeps orders awaiting payment from members, and maps entries to webhooks', () => {
    expect(ENTRY_AUDIENCES['order.created']).toEqual({ members: false, customer: true, public: false });
    expect(ENTRY_AUDIENCES['order.ready'].webhook).toBe('order.ready');
    expect(ENTRY_AUDIENCES['order.unready'].webhook).toBe('order.updated');
    expect(ENTRY_AUDIENCES['menu.entry_created'].webhook).toBe('menu.entry_updated');
    expect(ENTRY_AUDIENCES['payment.created'].webhook).toBeUndefined();
    expect(ENTRY_AUDIENCES['menu.category_updated']).toEqual({ members: true, customer: false, public: true });
    const webhooks = new Set(
      Object.values(ENTRY_AUDIENCES).flatMap((audience) => (audience.webhook === undefined ? [] : [audience.webhook])),
    );
    for (const type of WEBHOOK_EVENT_TYPES.filter((t) => t !== 'webhook.test')) expect(webhooks.has(type)).toBe(true);
  });

  it('spots gaps in seq', () => {
    expect(hasGap(5, 6)).toBe(false);
    expect(hasGap(5, 7)).toBe(true);
    expect(hasGap(5, 5)).toBe(false);
  });
});

describe('API clients and webhooks', () => {
  const cards = id('product');
  const scopes = [
    { kind: 'menuEntries', productIds: [cards], fields: ['prices', 'availability'] },
    { kind: 'orders', eventIds: [EVENT] },
  ] as const;

  it('let a secret key change only the fields and products its scopes name', () => {
    expect(mayChangeMenuEntry(scopes, { eventId: EVENT, productId: cards }, ['prices', 'availability'])).toBe(true);
    expect(mayChangeMenuEntry(scopes, { eventId: id('event'), productId: cards }, ['prices'])).toBe(true);
    expect(mayChangeMenuEntry(scopes, { eventId: EVENT, productId: cards }, ['soldOutOptionIds'])).toBe(false);
    expect(mayChangeMenuEntry(scopes, { eventId: EVENT, productId: id('product') }, ['prices'])).toBe(false);
    const limited = [{ kind: 'menuEntries', productIds: [cards], fields: ['prices'], eventIds: [EVENT] }] as const;
    expect(mayChangeMenuEntry(limited, { eventId: id('event'), productId: cards }, ['prices'])).toBe(false);
    expect(mayReadOrders(scopes, EVENT)).toBe(true);
    expect(mayReadOrders(scopes, id('event'))).toBe(false);
  });

  it('let whoever may change prices set the price label, with no scope of its own (ADR 0013)', () => {
    expect(scopeFieldOf('prices')).toBe('prices');
    expect(scopeFieldOf('availability')).toBe('availability');
    expect(scopeFieldOf('priceLabel')).toBe('prices');
    expect(scopeFieldOf('stockLinks')).toBeUndefined();
    expect(scopeFieldOf('toString')).toBeUndefined();
    const label = scopeFieldOf('priceLabel');
    if (label === undefined) throw new Error('priceLabel rides on prices');
    expect(mayChangeMenuEntry(scopes, { eventId: EVENT, productId: cards }, [label])).toBe(true);
    const availabilityOnly = [{ kind: 'menuEntries', productIds: [cards], fields: ['availability'] }] as const;
    expect(mayChangeMenuEntry(availabilityOnly, { eventId: EVENT, productId: cards }, [label])).toBe(false);
  });

  it('retry webhooks with backoff for about 24 h', () => {
    const total = WEBHOOK_RETRY_DELAYS_MS.reduce((sum, delay) => sum + delay, 0);
    expect(total).toBeLessThanOrEqual(24 * 3_600_000);
    expect(total).toBeGreaterThan(23 * 3_600_000);
    expect(nextWebhookAttemptAt(0, 1)).toBe(5000);
    expect(nextWebhookAttemptAt(0, 2)).toBe(305_000);
    expect(nextWebhookAttemptAt(0, WEBHOOK_RETRY_DELAYS_MS.length + 1)).toBeUndefined();
    expect(nextWebhookAttemptAt(0, 0)).toBeUndefined();
  });

  it('sign `{id}.{timestamp}.{body}`, and read several signatures', () => {
    expect(webhookSignedContent('msg_1', 1_798_401_600, '{"a":1}')).toBe('msg_1.1798401600.{"a":1}');
    expect(parseWebhookSignatures('v1,abc= v1,def= v2,ignored')).toEqual(['abc=', 'def=']);
  });
});

describe('audit and catalog', () => {
  it('never keeps secrets in snapshots', () => {
    expect(
      redactSecrets({ name: 'Laia', pin: '2580', nested: [{ token: 'ct_x', ok: true }], secretKeyHash: 'h' }),
    ).toEqual({
      name: 'Laia',
      nested: [{ ok: true }],
    });
    expect(redactSecrets('plain')).toBe('plain');
  });

  it('takes the latest purchase price', () => {
    const history = [
      { id: id('purchasePrice'), amountCents: cents(80), from: '2026-01-01T00:00:00.000Z', setBy: MEMBER },
      { id: id('purchasePrice'), amountCents: cents(95), from: '2026-11-01T00:00:00.000Z', setBy: MEMBER },
    ];
    expect(currentPurchasePrice(history)?.amountCents).toBe(95);
    expect(currentPurchasePrice(history, '2026-06-01T00:00:00.000Z')?.amountCents).toBe(80);
    expect(currentPurchasePrice([])).toBeUndefined();
  });

  it('checks a product’s option groups and combinations', () => {
    const variant = { id: id('variant'), name: 'Gin', defaultPriceCents: cents(700) };
    const option = { id: id('option'), name: 'Tònica', defaultPriceDeltaCents: cents(0) };
    const ok = validateProduct({
      variants: [variant],
      optionGroups: [{ id: id('optionGroup'), name: 'Amb què?', min: 1, max: 1, options: [option] }],
      combinations: [
        {
          id: id('combination'),
          variantId: variant.id,
          optionIds: [option.id],
          illustration: { url: 'https://x/y.svg', mediaType: 'image/svg+xml' },
        },
      ],
    });
    expect(ok.ok).toBe(true);
    const bad = validateProduct({
      variants: [],
      optionGroups: [{ id: id('optionGroup'), name: 'x', min: 2, max: 1, options: [option, option] }],
      combinations: [
        { id: id('combination'), optionIds: [], illustration: { url: 'https://x/y.svg', mediaType: 'image/svg+xml' } },
      ],
    });
    expect(bad.ok ? [] : bad.error.map((issue) => issue.message)).toEqual([
      'At least one variant',
      'More than max',
      `Option ${option.id} twice`,
      'Needs a variant or options',
    ]);
  });
});
