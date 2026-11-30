import { describe, expect, it } from 'vitest';

import { customerProof, verifyCustomerProof } from '../src/index.ts';

/** The contract's first test vector (packages/contract/test/customer-proof.test.ts). */
const VECTOR = {
  proofKey: 'cpr_0123456789abcdefghjkmnpqrstvwxyz',
  eventId: 'evt_01mawhdag10000000000000001',
  customerId: 'cus_01mawhdag12000000000000001',
  customerProof: 'JQQzlrCbqG426jfYIugCbXZ80UmNcHx2SxZ6pcDbIx8',
} as const;

describe('customer proofs, for an API client’s server', () => {
  it('verify the proof a phone sends with its customer id', async () => {
    const { proofKey, eventId, customerId } = VECTOR;
    expect(await verifyCustomerProof(proofKey, eventId, customerId, VECTOR.customerProof)).toBe(true);
    expect(await customerProof(proofKey, eventId, customerId)).toBe(VECTOR.customerProof);
  });

  it('refuse another customer’s id, another key, and anything malformed', async () => {
    const { proofKey, eventId, customerId } = VECTOR;
    const proof = VECTOR.customerProof;
    expect(await verifyCustomerProof(proofKey, eventId, 'cus_01mawhdag22000000000000002', proof)).toBe(false);
    expect(await verifyCustomerProof('cpr_zyxwvtsrqpnmkjhgfedcba9876543210', eventId, customerId, proof)).toBe(false);
    expect(await verifyCustomerProof(proofKey, eventId, customerId, 'not a proof')).toBe(false);
  });
});
