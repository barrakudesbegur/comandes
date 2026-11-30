import { customerProof } from '@comandes/contract';
import { type ApiClientId, type CustomerId, type EventId, isToken, type ProofKey } from '@comandes/domain';

import { sealedProofKey, setSealedProofKey } from '../db/api-clients.ts';
import { token } from './crypto.ts';
import { seal, unseal } from './sealed.ts';

/**
 * Customer proofs (packages/contract/src/customer-proof.ts): how an app's server (quina's cloud) tells which customer
 * a phone is without ever seeing its `ct_` token. Every issued customer and `GET …/customers/me` carry
 * `customerProof = HMAC(proofKey, "${eventId}.${customerId}")`, signed with the proof key of the app that made the
 * request: its `Comandes-Client` key, or the built-in `customer-web` for same-origin requests.
 *
 * Proof keys are sealed in D1 (src/auth/sealed.ts), shown in clear only when made by an admin (create, rotate). A
 * client made before proofs gets one on first use; its admin sees it by rotating `proof`.
 */

const purposeOf = (clientId: ApiClientId): string => `apiClient:${clientId}:proofKey`;

/** A fresh proof key, sealed for this client: store `sealed`, show `proofKey` once. */
export async function newProofKey(
  pepper: string,
  clientId: ApiClientId,
): Promise<{ readonly proofKey: ProofKey; readonly sealed: string }> {
  const proofKey = token('proofKey');
  return { proofKey, sealed: await seal(pepper, purposeOf(clientId), proofKey) };
}

/** Makes the client a new proof key and stores it sealed, replacing any it had: the clear key is shown this once. */
export async function issueProofKey(db: D1Database, pepper: string, clientId: ApiClientId): Promise<ProofKey> {
  const made = await newProofKey(pepper, clientId);
  await setSealedProofKey(db, clientId, made.sealed, { onlyIfMissing: false });
  return made.proofKey;
}

/** The client's proof key, made now if it has none yet. */
export async function proofKeyOf(db: D1Database, pepper: string, clientId: ApiClientId): Promise<ProofKey> {
  const stored = await sealedProofKey(db, clientId);
  if (stored !== undefined) {
    const value = await unseal(pepper, purposeOf(clientId), stored);
    if (value !== undefined && isToken('proofKey', value)) return value;
    throw new Error(`The proof key of ${clientId} can't be opened: was SESSION_PEPPER changed?`);
  }
  const made = await newProofKey(pepper, clientId);
  if (await setSealedProofKey(db, clientId, made.sealed, { onlyIfMissing: true })) return made.proofKey;
  // Another request made one at the same moment: use that one.
  return proofKeyOf(db, pepper, clientId);
}

/** The proof the client gives this customer of this event. */
export async function proofFor(
  db: D1Database,
  pepper: string,
  clientId: ApiClientId,
  eventId: EventId,
  customerId: CustomerId,
): Promise<string> {
  return customerProof(await proofKeyOf(db, pepper, clientId), eventId, customerId);
}
