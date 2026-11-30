import { seal, unseal } from '../../auth/sealed.ts';

/**
 * Webhook signing secrets (`whsec_…`) are kept sealed in D1 (src/auth/sealed.ts), like the API clients' proof keys:
 * a copy of D1 alone can't sign messages that quina's cloud would trust. Endpoints made before this keep a clear
 * `whsec_` value until their secret is rotated; both read the same.
 */

const purposeOf = (endpointId: string): string => `webhookEndpoint:${endpointId}:signingSecret`;

export function sealWebhookSecret(pepper: string, endpointId: string, secret: string): Promise<string> {
  return seal(pepper, purposeOf(endpointId), secret);
}

/** The secret in clear, or `undefined` if a stored value can't be opened (it's then left out, and logged). */
export async function openWebhookSecret(
  pepper: string,
  endpointId: string,
  stored: string,
): Promise<string | undefined> {
  if (stored.startsWith('whsec_')) return stored;
  const secret = await unseal(pepper, purposeOf(endpointId), stored);
  if (secret === undefined) console.error(`The signing secret of webhook endpoint ${endpointId} can't be opened`);
  return secret;
}

/** An endpoint's signing secrets in clear: the current one, then the previous one while it's still valid. */
export async function signingSecretsOf(
  pepper: string,
  endpoint: {
    readonly id: string;
    readonly secret: string;
    readonly previousSecret?: string | undefined;
    readonly previousSecretExpiresAt?: string | undefined;
  },
  nowMs: number,
): Promise<string[]> {
  const stored = [
    endpoint.secret,
    ...(endpoint.previousSecret !== undefined &&
    endpoint.previousSecretExpiresAt !== undefined &&
    Date.parse(endpoint.previousSecretExpiresAt) > nowMs
      ? [endpoint.previousSecret]
      : []),
  ];
  const opened = await Promise.all(stored.map((value) => openWebhookSecret(pepper, endpoint.id, value)));
  return opened.filter((secret) => secret !== undefined);
}
