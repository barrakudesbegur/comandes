/**
 * Stripe objects as Stripe sends them (API version 2026-11-18.endive), recorded from the API reference's examples
 * and trimmed only of ids that would carry an account id. Tests override what they need.
 */

export function paymentIntent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'pi_3SdFhK2eZvKYlo2C0aBcDeFg',
    object: 'payment_intent',
    amount: 1250,
    amount_capturable: 0,
    amount_details: { tip: {} },
    amount_received: 1250,
    application: null,
    application_fee_amount: null,
    automatic_payment_methods: { allow_redirects: 'always', enabled: true },
    canceled_at: null,
    cancellation_reason: null,
    capture_method: 'automatic_async',
    client_secret: 'pi_3SdFhK2eZvKYlo2C0aBcDeFg_secret_9vQyTz8LmNoPqRsTuVwXyZ012',
    confirmation_method: 'automatic',
    created: 1766865600,
    currency: 'eur',
    customer: null,
    description: 'Comanda 12 · Quina Musical 2026',
    excluded_payment_method_types: null,
    last_payment_error: null,
    latest_charge: 'ch_3SdFhK2eZvKYlo2C0xYzAbCd',
    livemode: false,
    metadata: {},
    next_action: null,
    on_behalf_of: null,
    payment_method: 'pm_1SdFhK2eZvKYlo2CqWeRtYuI',
    payment_method_configuration_details: { id: 'pmc_1QxAbC2eZvKYlo2CaBcDeFgH', parent: null },
    payment_method_options: {
      card: { installments: null, mandate_options: null, network: null, request_three_d_secure: 'automatic' },
    },
    payment_method_types: ['card', 'link'],
    processing: null,
    receipt_email: null,
    review: null,
    setup_future_usage: null,
    shipping: null,
    source: null,
    statement_descriptor: null,
    statement_descriptor_suffix: null,
    status: 'succeeded',
    transfer_data: null,
    transfer_group: null,
    ...overrides,
  };
}

/** A Tap to Pay payment as Stripe's own Terminal app makes it: `card_present`, its note in the metadata. */
export function terminalAppIntent(note: string | undefined, overrides: Record<string, unknown> = {}) {
  return paymentIntent({
    id: 'pi_3SdTermK2eZvKYlo2C1TeRmInL',
    amount: 300,
    amount_received: 300,
    capture_method: 'automatic',
    client_secret: 'pi_3SdTermK2eZvKYlo2C1TeRmInL_secret_aBcDeFgHiJkLmNoPqRsTuV',
    description: null,
    latest_charge: 'ch_3SdTermK2eZvKYlo2C1ChArGe',
    payment_method: 'pm_1SdTermK2eZvKYlo2CcArDpR',
    payment_method_types: ['card_present'],
    payment_method_options: { card_present: { request_extended_authorization: false } },
    metadata: note === undefined ? {} : { x_terminal_standalone_note: note },
    ...overrides,
  });
}

export function cardPresentCharge(location: string, overrides: Record<string, unknown> = {}) {
  return {
    id: 'ch_3SdTermK2eZvKYlo2C1ChArGe',
    object: 'charge',
    amount: 300,
    amount_captured: 300,
    amount_refunded: 0,
    balance_transaction: 'txn_3SdTermK2eZvKYlo2C1BaLaNc',
    captured: true,
    created: 1766866200,
    currency: 'eur',
    livemode: false,
    metadata: {},
    paid: true,
    payment_intent: 'pi_3SdTermK2eZvKYlo2C1TeRmInL',
    payment_method: 'pm_1SdTermK2eZvKYlo2CcArDpR',
    payment_method_details: {
      card_present: {
        amount_authorized: 300,
        brand: 'visa',
        brand_product: null,
        cardholder_name: null,
        country: 'ES',
        exp_month: 12,
        exp_year: 2028,
        fingerprint: 'Xt5EWLLDS7FJjR1c',
        funding: 'debit',
        generated_card: null,
        incremental_authorization_supported: false,
        last4: '4242',
        location,
        network: 'visa',
        network_transaction_id: '123456789012345',
        offline: null,
        overcapture_supported: false,
        preferred_locales: ['es', 'en'],
        read_method: 'contactless_emv',
        reader: 'tmr_FDOt2wlRZEdpd7',
        receipt: { account_type: 'checking', application_cryptogram: 'EFA1B2C3D4E5F6A7' },
        wallet: { type: 'apple_pay' },
      },
      type: 'card_present',
    },
    refunded: false,
    status: 'succeeded',
    ...overrides,
  };
}

export function refund(overrides: Record<string, unknown> = {}) {
  return {
    id: 're_3SdFhK2eZvKYlo2C0ReFuNd1',
    object: 'refund',
    amount: 300,
    balance_transaction: null,
    charge: 'ch_3SdFhK2eZvKYlo2C0xYzAbCd',
    created: 1766869200,
    currency: 'eur',
    destination_details: {
      card: { reference_status: 'pending', reference_type: 'acquirer_reference_number', type: 'refund' },
      type: 'card',
    },
    metadata: {},
    payment_intent: 'pi_3SdFhK2eZvKYlo2C0aBcDeFg',
    reason: 'requested_by_customer',
    receipt_number: null,
    source_transfer_reversal: null,
    status: 'succeeded',
    transfer_reversal: null,
    ...overrides,
  };
}

export function stripeEvent(type: string, object: unknown, overrides: Record<string, unknown> = {}) {
  return {
    id: `evt_3SdFhK2eZvKYlo2C${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`,
    object: 'event',
    api_version: '2026-11-18.endive',
    created: Math.floor(Date.now() / 1000),
    data: { object },
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    type,
    ...overrides,
  };
}
