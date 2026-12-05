import { constantTimeEqual } from '../../auth/crypto.ts';
import type { PaycometConfig } from '../../env.ts';

/**
 * PAYCOMET's notification signature (https://docs.paycomet.com/en/inicio/seguimiento), as its own plugins check it
 * (PAYCOMET/prestashop › controllers/front/url.php), all hex in lower case:
 *
 *   NotificationHash = SHA512(AccountCode + TpvID + TransactionType + Order + Amount + Currency + md5(password)
 *                             + BankDateTime + Response)
 *
 * and for a tokenization (TransactionType 107) SHA512(AccountCode + TpvID + TransactionType + Order + DateTime +
 * md5(password)). The account code, terminal and password are ours (the config), not the notification's.
 *
 * MD5: Workers' `crypto.subtle.digest('MD5', …)` is a non-standard extension; test/paycomet.test.ts proves it here.
 */

const encoder = new TextEncoder();

async function digestHex(algorithm: 'MD5' | 'SHA-512', value: string): Promise<string> {
  const digest = await crypto.subtle.digest(algorithm, encoder.encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function md5Hex(value: string): Promise<string> {
  return digestHex('MD5', value);
}

export function sha512Hex(value: string): Promise<string> {
  return digestHex('SHA-512', value);
}

/** The fields the hash covers. A tokenization's has `dateTime` in place of the amount, currency, time and response. */
export type SignedFields =
  | {
      readonly transactionType: string;
      readonly order: string;
      readonly amount: string;
      readonly currency: string;
      readonly bankDateTime: string;
      readonly response: string;
    }
  | { readonly transactionType: '107'; readonly order: string; readonly dateTime: string };

export async function notificationHash(
  paycomet: Pick<PaycometConfig, 'accountCode' | 'terminal' | 'password'>,
  fields: SignedFields,
): Promise<string> {
  const head = `${paycomet.accountCode}${String(paycomet.terminal)}${fields.transactionType}${fields.order}`;
  const password = await md5Hex(paycomet.password);
  return 'dateTime' in fields
    ? sha512Hex(`${head}${fields.dateTime}${password}`)
    : sha512Hex(`${head}${fields.amount}${fields.currency}${password}${fields.bankDateTime}${fields.response}`);
}

/** Whether a notification's hash is ours, in constant time. */
export async function verifyNotificationHash(
  paycomet: Pick<PaycometConfig, 'accountCode' | 'terminal' | 'password'>,
  fields: SignedFields,
  given: string,
): Promise<boolean> {
  return constantTimeEqual(await notificationHash(paycomet, fields), given.trim().toLowerCase());
}
