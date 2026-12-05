import { z } from 'zod';

/**
 * Expo Push (API v2) for the member app: `POST /--/api/v2/push/send` with at most 100 messages per request, each
 * answered with a ticket; then, at least 15 minutes later, `POST /--/api/v2/push/getReceipts` with at most 1000
 * ticket ids. `DeviceNotRegistered`, in a ticket or a receipt, means the app was uninstalled or the token changed:
 * the token is deleted. With Enhanced Push Security on, the project's access token goes in `Authorization`.
 *
 * Since ADR 0016 it carries only devices without their own token, or every device with `PUSH_SENDER=expo` (the kill
 * switch), until the cut on 28 Dec.
 */

export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
export const EXPO_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';
export const EXPO_SEND_BATCH = 100;
export const EXPO_RECEIPTS_BATCH = 1000;
/** Expo keeps receipts a day, and has them after about 15 minutes. */
export const RECEIPT_DELAY_MS = 15 * 60 * 1000;
const TIMEOUT_MS = 10_000;

export interface ExpoMessage {
  readonly to: string;
  readonly title?: string;
  readonly body?: string;
  readonly data?: Record<string, unknown>;
  readonly sound?: 'default';
  readonly priority?: 'default' | 'normal' | 'high';
  /** Seconds Expo and the platforms keep trying to deliver it. */
  readonly ttl?: number;
}

const ErrorDetails = z.object({ error: z.string().optional() }).loose().optional();

const Ticket = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), id: z.string() }),
  z.object({ status: z.literal('error'), message: z.string().optional(), details: ErrorDetails }),
]);

const SendResponse = z.object({ data: z.array(Ticket) });

const Receipt = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok') }),
  z.object({ status: z.literal('error'), message: z.string().optional(), details: ErrorDetails }),
]);
const ReceiptsResponse = z.object({ data: z.record(z.string(), Receipt) });

export interface SendOutcome {
  /** Tickets to check for receipts later: ticket id → token. */
  readonly tickets: readonly { readonly id: string; readonly token: string }[];
  /** Tokens Expo says are gone. */
  readonly invalidTokens: readonly string[];
}

function headers(accessToken: string | undefined): Record<string, string> {
  return {
    accept: 'application/json',
    'accept-encoding': 'gzip, deflate',
    'content-type': 'application/json',
    ...(accessToken === undefined ? {} : { authorization: `Bearer ${accessToken}` }),
  };
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

/** Sends messages in batches of 100. Never throws: a failed batch is logged (pushes are best effort). */
export async function sendExpo(
  messages: readonly ExpoMessage[],
  accessToken: string | undefined,
): Promise<SendOutcome> {
  const tickets: { id: string; token: string }[] = [];
  const invalidTokens: string[] = [];
  for (const batch of chunk(messages, EXPO_SEND_BATCH)) {
    try {
      const response = await fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers: headers(accessToken),
        body: JSON.stringify(batch),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const parsed = SendResponse.safeParse(await response.json().catch(() => undefined));
      if (!response.ok || !parsed.success) {
        console.error('Expo Push refused a batch', { status: response.status });
        continue;
      }
      parsed.data.data.forEach((ticket, index) => {
        const token = batch[index]?.to;
        if (token === undefined) return;
        if (ticket.status === 'ok') tickets.push({ id: ticket.id, token });
        else if (ticket.details?.error === 'DeviceNotRegistered') invalidTokens.push(token);
        else console.warn('Expo Push ticket error', { error: ticket.details?.error, message: ticket.message });
      });
    } catch (error) {
      console.error('Expo Push unreachable', error);
    }
  }
  return { tickets, invalidTokens };
}

/** Reads receipts. Returns the tokens whose device is gone. Never throws. */
export async function checkReceipts(
  tickets: readonly { readonly id: string; readonly token: string }[],
  accessToken: string | undefined,
): Promise<readonly string[]> {
  const invalid: string[] = [];
  for (const batch of chunk(tickets, EXPO_RECEIPTS_BATCH)) {
    try {
      const response = await fetch(EXPO_RECEIPTS_URL, {
        method: 'POST',
        headers: headers(accessToken),
        body: JSON.stringify({ ids: batch.map((ticket) => ticket.id) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const parsed = ReceiptsResponse.safeParse(await response.json().catch(() => undefined));
      if (!response.ok || !parsed.success) {
        console.error('Expo Push receipts refused', { status: response.status });
        continue;
      }
      for (const ticket of batch) {
        const receipt = parsed.data.data[ticket.id];
        if (receipt?.status === 'error' && receipt.details?.error === 'DeviceNotRegistered') invalid.push(ticket.token);
      }
    } catch (error) {
      console.error('Expo Push receipts unreachable', error);
    }
  }
  return invalid;
}
