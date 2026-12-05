import type { PushConfig } from '../../env.ts';
import { ApnsClient } from './apns.ts';
import type { CredentialStore } from './credentials.ts';
import {
  type ApnsEnvironment,
  DIRECT_CONCURRENCY,
  type DirectMessage,
  type DirectOutcome,
  eachLimited,
  type NativeToken,
} from './direct.ts';
import { FcmClient } from './fcm.ts';
import { deleteNativeTokens, moveApnsEnvironment } from './recipients.ts';

/**
 * Member pushes straight to Apple (APNs) and Google (FCM) (ADR 0016), for the outbox (./outbox.ts, the room's alarm)
 * and the test push (./test-push.ts): at most 6 requests at a time; then the tokens they call dead go, and a token
 * another APNs host took is noted. The credentials come from the caller's store: the room's, or the isolate's.
 */

export interface DirectSend {
  readonly native: NativeToken;
  readonly message: DirectMessage;
}

/** Sends each push, and answers what came of each, in order. A provider not set up here is `failed` (callers check). */
export async function sendDirect(
  db: D1Database,
  store: CredentialStore,
  push: PushConfig,
  sends: readonly DirectSend[],
  nowMs: number,
): Promise<DirectOutcome[]> {
  const apns = push.apns === undefined ? undefined : new ApnsClient(push.apns, store, nowMs);
  const fcm = push.fcm === undefined ? undefined : new FcmClient(push.fcm, store, nowMs);
  const outcomes: DirectOutcome[] = sends.map(() => ({ kind: 'failed' }));
  const gone: { readonly token: string; readonly at?: number }[] = [];
  const moved: { readonly token: string; readonly environment: ApnsEnvironment }[] = [];
  const indexed = sends.map((send, index) => ({ ...send, index }));
  await eachLimited(indexed, DIRECT_CONCURRENCY, async ({ native, message, index }) => {
    const client = native.provider === 'apns' ? apns : fcm;
    if (client === undefined) return;
    const outcome = await client.send(native, message);
    outcomes[index] = outcome;
    if (outcome.kind === 'gone') {
      gone.push(outcome.at === undefined ? { token: native.token } : { token: native.token, at: outcome.at });
    } else if (outcome.kind === 'sent' && outcome.apnsEnvironment !== undefined) {
      moved.push({ token: native.token, environment: outcome.apnsEnvironment });
    }
  });
  await deleteNativeTokens(db, gone);
  await moveApnsEnvironment(db, moved);
  return outcomes;
}
