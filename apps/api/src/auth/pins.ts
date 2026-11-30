import { type DeviceId, MAX_PIN_FAILURES, recordPinAttempt, type RequestId } from '@comandes/domain';

import { audit } from '../db/audit.ts';
import { type MemberRecord, setPinState } from '../db/members.ts';
import { ApiProblem } from '../http/problem.ts';
import { constantTimeEqual, hashPin } from './crypto.ts';

/**
 * Manager PINs (docs/plan.md › Decisions log). Workers Free gives a request 10 ms of CPU, so no slow password hash:
 * the PIN is stored as HMAC-SHA256(PIN_PEPPER, memberId:PIN). With 10⁴ PINs no hash would resist an offline search
 * anyway; what protects a PIN is that the pepper is a Worker secret (a copy of D1 alone can't be searched) and that
 * guessing online is throttled:
 * - after each wrong PIN the next try waits (`PIN_BACKOFF_MS`), however the requests are sent;
 * - five wrong PINs in a row lock the PIN until the member signs in again on their own phone (domain › permissions).
 */

/** The wait before the next attempt, after 1, 2, 3 and 4 wrong PINs in a row. */
export const PIN_BACKOFF_MS: readonly number[] = [0, 2_000, 5_000, 15_000];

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
  if (member.pinRetryAt !== undefined && member.pinRetryAt > nowIso) {
    const seconds = Math.max(1, Math.ceil((Date.parse(member.pinRetryAt) - context.now.getTime()) / 1000));
    throw new ApiProblem('rateLimited', { retryAfterSeconds: seconds }, 'Wait a moment before trying the PIN again.');
  }
  const correct = constantTimeEqual(await hashPin(pepper, member.id, pin), member.pinHash);
  const { state, outcome } = recordPinAttempt({ failures: member.pinFailures, locked: member.pinLocked }, correct);
  if (outcome.ok) {
    if (member.pinFailures > 0 || member.pinRetryAt !== undefined) {
      await setPinState(db, member.id, { failures: 0, locked: false });
    }
    return;
  }
  const wait = PIN_BACKOFF_MS[Math.min(state.failures, PIN_BACKOFF_MS.length) - 1] ?? 0;
  await setPinState(db, member.id, {
    failures: state.failures,
    locked: state.locked,
    ...(wait > 0 && !state.locked ? { retryAt: new Date(context.now.getTime() + wait).toISOString() } : {}),
  });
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
