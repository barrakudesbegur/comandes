import { z } from 'zod';

/**
 * The one thing this Worker does: add an email to, or remove one from, the Zero Trust list `comandes-external`
 * (the Access policy «Is in comandes-external list», ADR 0005), with Cloudflare's API:
 * `PATCH /accounts/{account_id}/gateway/lists/{list_id}` with `append` or `remove`.
 *
 * The token needs Zero Trust Edit, which also edits every Access app, so it lives only here, behind a service
 * binding (docs/plan.md › Decisions log). A missing value, or the word `disabled`, switches it off (staging shares
 * the list with production, so it stays off there: docs/ops/secrets.md).
 */

export const CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4';
const TIMEOUT_MS = 10_000;

const DISABLED = 'disabled';
const optional = z
  .string()
  .optional()
  .transform((value) => (value === undefined || value.trim() === '' || value === DISABLED ? undefined : value.trim()));

const ConfigSchema = z.object({
  ZERO_TRUST_API_TOKEN: optional,
  ZERO_TRUST_ACCOUNT_ID: optional.pipe(
    z
      .string()
      .regex(/^[0-9a-f]{32}$/u)
      .optional(),
  ),
  ZERO_TRUST_LIST_ID: optional.pipe(z.uuid().optional()),
});

export interface ListConfig {
  readonly token: string;
  readonly accountId: string;
  readonly listId: string;
}

/** The list's config from the env, or `undefined` while it's switched off (or set wrongly: logged). */
export function listConfig(env: Record<string, unknown>): ListConfig | undefined {
  const parsed = ConfigSchema.safeParse(env);
  if (!parsed.success) {
    console.error(
      'The Zero Trust list config is not valid',
      parsed.error.issues.map((issue) => issue.path.join('.')),
    );
    return undefined;
  }
  const { ZERO_TRUST_API_TOKEN: token, ZERO_TRUST_ACCOUNT_ID: accountId, ZERO_TRUST_LIST_ID: listId } = parsed.data;
  return token === undefined || accountId === undefined || listId === undefined
    ? undefined
    : { token, accountId, listId };
}

export type ListResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: 'disabled' | 'invalidEmail' | 'refused' | 'unreachable';
      readonly status?: number;
    };

const Email = z.email().max(254);

/** Emails are compared lowercased, as Access compares them. */
export function normalizeEmail(email: string): string | undefined {
  const parsed = Email.safeParse(email.trim().toLowerCase());
  return parsed.success ? parsed.data : undefined;
}

const CloudflareResponse = z.object({
  success: z.boolean(),
  errors: z.array(z.object({ code: z.int(), message: z.string() })).default([]),
});

/** Adding an address that's there, or removing one that isn't, is what was wanted. */
function alreadyDone(errors: readonly { readonly message: string }[]): boolean {
  return errors.length > 0 && errors.every((error) => /already|duplicate|exist|not found/iu.test(error.message));
}

export async function editList(
  config: ListConfig | undefined,
  op: 'add' | 'remove',
  email: string,
): Promise<ListResult> {
  if (config === undefined) {
    // Staging's Worker has no token on purpose: a safe no-op, logged so the dashboard shows why nothing changed.
    console.warn(`comandes-access-sync is switched off: nothing to ${op} (no Zero Trust token or list)`);
    return { ok: false, reason: 'disabled' };
  }
  const value = normalizeEmail(email);
  if (value === undefined) return { ok: false, reason: 'invalidEmail' };
  const body = op === 'add' ? { append: [{ value, description: 'comandes' }] } : { remove: [value] };
  let response: Response;
  try {
    response = await fetch(`${CLOUDFLARE_API}/accounts/${config.accountId}/gateway/lists/${config.listId}`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${config.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    console.error('Cloudflare unreachable', error);
    return { ok: false, reason: 'unreachable' };
  }
  const parsed = CloudflareResponse.safeParse(await response.json().catch(() => undefined));
  if (response.ok && parsed.success && parsed.data.success) return { ok: true };
  if (parsed.success && alreadyDone(parsed.data.errors)) return { ok: true };
  console.error('Cloudflare refused the list change', {
    op,
    status: response.status,
    codes: parsed.success ? parsed.data.errors.map((error) => error.code) : [],
  });
  return { ok: false, reason: response.status >= 500 ? 'unreachable' : 'refused', status: response.status };
}
