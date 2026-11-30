import { createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { isToken } from '@comandes/domain';

import {
  CUSTOMER_PROOF_PATTERN,
  CustomerIdentity,
  customerProof,
  exampleId,
  IssuedCustomer,
  verifyCustomerProof,
} from '../src/index.ts';

/**
 * Test vectors, for anyone checking proofs with their own code: `base64url(HMAC-SHA256(proofKey,
 * "${eventId}.${customerId}"))`, no padding, keyed with the UTF-8 bytes of the whole `cpr_…` string.
 */
const CUSTOMER_PROOF_VECTORS = [
  {
    proofKey: 'cpr_0123456789abcdefghjkmnpqrstvwxyz',
    eventId: 'evt_01mawhdag10000000000000001',
    customerId: 'cus_01mawhdag12000000000000001',
    customerProof: 'JQQzlrCbqG426jfYIugCbXZ80UmNcHx2SxZ6pcDbIx8',
  },
  {
    proofKey: 'cpr_0123456789abcdefghjkmnpqrstvwxyz',
    eventId: 'evt_01mawhdag20000000000000002',
    customerId: 'cus_01mawhdag22000000000000002',
    customerProof: 'vvw6NzAI1CeCRZeOF4uZCO2gC8vNev2sWgx54zWlUvo',
  },
  {
    proofKey: 'cpr_zyxwvtsrqpnmkjhgfedcba9876543210',
    eventId: 'evt_01mawhdag10000000000000001',
    customerId: 'cus_01mawhdag12000000000000001',
    customerProof: 'ndMnUlalQOdzpFwOTYd5qSMJiz8leuEeyYE4izkhd0g',
  },
] as const;

describe('customer proofs', () => {
  it('match the test vectors', async () => {
    for (const vector of CUSTOMER_PROOF_VECTORS) {
      expect(isToken('proofKey', vector.proofKey)).toBe(true);
      expect(await customerProof(vector.proofKey, vector.eventId, vector.customerId)).toBe(vector.customerProof);
      expect(CUSTOMER_PROOF_PATTERN.test(vector.customerProof)).toBe(true);
    }
    const [first] = CUSTOMER_PROOF_VECTORS;
    expect(exampleId('event')).toBe(first.eventId);
    expect(exampleId('customer')).toBe(first.customerId);
  });

  it('are HMAC-SHA256 in base64url without padding, for any ids', async () => {
    const cases = [
      ['cpr_0123456789abcdefghjkmnpqrstvwxyz', exampleId('event', 7), exampleId('customer', 9)],
      ['k', '', ''],
      ['clau amb accents: àéïòü 🍺', 'evt.amb.punts', 'cus/amb/barres'],
      ['x'.repeat(200), 'e', 'c'.repeat(300)],
    ] as const;
    for (const [key, eventId, customerId] of cases) {
      const expected = createHmac('sha256', key).update(`${eventId}.${customerId}`).digest('base64url');
      expect(await customerProof(key, eventId, customerId)).toBe(expected);
    }
  });

  it('verify only the right customer, event and key', async () => {
    const [vector, other] = CUSTOMER_PROOF_VECTORS;
    const { proofKey, eventId, customerId, customerProof: proof } = vector;
    expect(await verifyCustomerProof(proofKey, eventId, customerId, proof)).toBe(true);
    expect(await verifyCustomerProof(proofKey, other.eventId, customerId, proof)).toBe(false);
    expect(await verifyCustomerProof(proofKey, eventId, other.customerId, proof)).toBe(false);
    expect(await verifyCustomerProof(CUSTOMER_PROOF_VECTORS[2].proofKey, eventId, customerId, proof)).toBe(false);
    for (const bad of ['', `${proof}=`, proof.slice(1), `${proof.slice(0, -1)}+`, proof.toUpperCase()]) {
      expect(await verifyCustomerProof(proofKey, eventId, customerId, bad)).toBe(false);
    }
  });

  it('come with every issued customer, and from customers/me', () => {
    const [vector] = CUSTOMER_PROOF_VECTORS;
    const identity = { customerId: vector.customerId, customerProof: vector.customerProof };
    expect(CustomerIdentity.safeParse(identity).success).toBe(true);
    const token = 'ct_0123456789abcdefghjkmnpqrstvwxyz';
    expect(IssuedCustomer.safeParse({ ...identity, token }).success).toBe(true);
    expect(IssuedCustomer.safeParse({ customerId: vector.customerId, token }).success).toBe(false);
    expect(CustomerIdentity.safeParse({ ...identity, customerProof: `${vector.customerProof}=` }).success).toBe(false);
  });
});
