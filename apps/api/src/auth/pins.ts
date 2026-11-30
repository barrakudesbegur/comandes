import { type DeviceId, MAX_PIN_FAILURES, recordPinAttempt, type RequestId } from '@comandes/domain';

import { audit } from '../db/audit.ts';
import { claimPinAttempt, getMember, type MemberRecord, setPinState } from '../db/members.ts';
import { ApiProblem } from '../http/problem.ts';
import { constantTimeEqual, hashPin } from './crypto.ts';

/**
 * Manager PINs (docs/plan.md › Decisions log). Workers Free gives a request 10 ms of CPU, so no slow password hash:
 * the PIN is stored as HMAC-SHA256(PIN_PEPPER, memberId:PIN). With 10⁴ PINs no hash would resist an offline search
 * anyway; what protects a PIN is that the pepper is a Worker secret (a copy of D1 alone can't be searched) and that
 * guessing online is throttled:
 * - each attempt is claimed in D1 before the PIN is checked (`claimPinAttempt`): one atomic update counts it and
 *   starts the wait before the next, so attempts sent at once are refused (`rateLimited`) instead of each being
 *   checked against a count read before the others were written;
 * - after the n-th attempt in a row the next waits `PIN_BACKOFF_MS[n - 1]`; a right PIN ends the wait and the count;
 * - five wrong PINs in a row lock the PIN until the member signs in again on their own phone (domain › permissions).
 */

/** The wait before the next attempt, after 1, 2, 3 and 4 (or more) attempts in a row. Never 0: see above. */
export const PIN_BACKOFF_MS = [1_000, 2_000, 5_000, 15_000] as const;

function retryAfterSeconds(retryAt: string | undefined, now: Date): number {
  return retryAt === undefined ? 1 : Math.max(1, Math.ceil((Date.parse(retryAt) - now.getTime()) / 1000));
}

export async function verifyPin(
  db: D1Database,
  pepper: string,
  member: MemberRecord,
  pin: string,
  context: { readonly now: Date; readonly requestId: RequestId; readonly deviceId?: DeviceId },
): Promise<void> {
  if (member.pinHash === undefined) throw new ApiProblem('pinNotSet');
  if (member.pinLocked) throw new ApiProblem('pinLocked');
  const nowIso = context.now.toISOString();
  const at = (ms: number) => new Date(context.now.getTime() + ms).toISOString();
  const attempts = await claimPinAttempt(db, member.id, nowIso, [
    at(PIN_BACKOFF_MS[0]),
    at(PIN_BACKOFF_MS[1]),
    at(PIN_BACKOFF_MS[2]),
    at(PIN_BACKOFF_MS[3]),
  ]);
  if (attempts === undefined) {
    // Locked, or another attempt's wait is running (maybe one sent at the same moment): say which.
    const current = await getMember(db, member.id);
    if (current?.pinHash === undefined) throw new ApiProblem('pinNotSet');
    if (current.pinLocked) throw new ApiProblem('pinLocked');
    throw new ApiProblem(
      'rateLimited',
      { retryAfterSeconds: retryAfterSeconds(current.pinRetryAt, context.now) },
      'Wait a moment before trying the PIN again.',
    );
  }
  const correct = constantTimeEqual(await hashPin(pepper, member.id, pin), member.pinHash);
  const { state, outcome } = recordPinAttempt({ failures: attempts - 1, locked: false }, correct);
  if (outcome.ok) {
    await setPinState(db, member.id, { failures: 0, locked: false });
    return;
  }
  // The wrong attempt is already counted and its wait running; only the lock is left to write.
  if (state.locked) await setPinState(db, member.id, { failures: state.failures, locked: true });
  await audit(
    db,
    {
      action: state.locked ? 'pin.locked' : 'pin.failed',
      outcome: 'denied',
      actor: { kind: 'member', memberId: member.id, identification: 'pin' },
      requestId: context.requestId,
      ...(context.deviceId === undefined ? {} : { deviceId: context.deviceId }),
      after: { failures: state.failures, maxFailures: MAX_PIN_FAILURES },
    },
    nowIso,
  );
  const { code, ...data } = outcome.error;
  throw new ApiProblem(code, data);
}
