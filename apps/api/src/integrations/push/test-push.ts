import type { z } from 'zod';

import type { PushTestResult as PushTestResultSchema } from '@comandes/contract';

import type { PushConfig } from '../../env.ts';
import { isolateCredentials } from './credentials.ts';
import type { DirectMessage, DirectOutcome, NativeToken } from './direct.ts';
import { deviceToken } from './recipients.ts';
import { sendDirect } from './send.ts';
import { memberTexts } from './texts.ts';

/**
 * The test push (`POST /me/push-test`): one visible notice to the asking device's own token, through the same APNs and
 * FCM senders as the outbox (./send.ts), so a member can check that pushes reach their phone end to end. A dead token
 * goes, as in the outbox. Outside any room, the providers' tokens live in the isolate's memory (./credentials.ts ›
 * isolateCredentials).
 */

type PushTestResult = z.output<typeof PushTestResultSchema>;

/** Seconds Apple and Google keep trying: a test that arrives minutes later would only confuse. */
export const TEST_PUSH_TTL_S = 60;
/** A later test replaces an earlier one still on the phone. Not `order:…`, so the app never clears it as stale. */
export const TEST_COLLAPSE_ID = 'test';

export function testMessage(): DirectMessage {
  const text = memberTexts.test();
  return {
    title: text.title,
    body: text.body,
    data: { kind: 'test' },
    ttlSeconds: TEST_PUSH_TTL_S,
    collapseId: TEST_COLLAPSE_ID,
  };
}

function configured(push: PushConfig, provider: NativeToken['provider']): boolean {
  return (provider === 'apns' ? push.apns : push.fcm) !== undefined;
}

function resultOf(outcome: DirectOutcome | undefined): PushTestResult['outcome'] {
  switch (outcome?.kind) {
    case 'sent':
      return 'sent';
    case 'gone':
      return 'tokenGone';
    case 'failed':
    case undefined:
      return 'failed';
  }
}

/**
 * Sends the test push to `deviceId`'s token. `beforeSend` runs only when a push is about to go out (the rate limit:
 * a device without a token, or a provider not set up, costs nothing).
 */
export async function sendTestPush(
  db: D1Database,
  push: PushConfig,
  deviceId: string,
  nowMs: number,
  beforeSend: () => Promise<void>,
): Promise<PushTestResult> {
  const native = await deviceToken(db, deviceId);
  if (native === undefined) return { outcome: 'noToken' };
  const provider = native.provider;
  if (!configured(push, provider)) return { outcome: 'notConfigured', provider };
  await beforeSend();
  const [outcome] = await sendDirect(db, isolateCredentials(push), push, [{ native, message: testMessage() }], nowMs);
  return { outcome: resultOf(outcome), provider };
}
