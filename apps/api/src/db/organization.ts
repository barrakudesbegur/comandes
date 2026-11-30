import { z } from 'zod';

import type { MemberId } from '@comandes/domain';

import { first, nullableText, orNull, run } from './sql.ts';

/**
 * The association's legal identity (one row), shown on the customer legal pages and as each event's seller. Edited by
 * admins; never seeded from the repo, which is public (CLAUDE.md › Rules).
 */

const OrganizationRow = z
  .object({
    name: z.string(),
    tax_id: z.string(),
    address: z.string(),
    email: z.string(),
    phone: nullableText,
    privacy_url: nullableText,
    legal_url: nullableText,
    updated_at: z.string(),
  })
  .transform((row) => ({
    name: row.name,
    taxId: row.tax_id,
    address: row.address,
    email: row.email,
    phone: row.phone,
    privacyUrl: row.privacy_url,
    legalUrl: row.legal_url,
    updatedAt: row.updated_at,
  }));
export type OrganizationRecord = z.output<typeof OrganizationRow>;

export function getOrganization(db: D1Database): Promise<OrganizationRecord | undefined> {
  return first(db, OrganizationRow, 'SELECT * FROM organization WHERE id = 1');
}

export interface OrganizationInput {
  readonly name: string;
  readonly taxId: string;
  readonly address: string;
  readonly email: string;
  readonly phone?: string;
  readonly privacyUrl?: string;
  readonly legalUrl?: string;
}

export async function putOrganization(
  db: D1Database,
  input: OrganizationInput,
  by: MemberId | undefined,
  now: string,
): Promise<void> {
  await run(
    db,
    `INSERT INTO organization (id, name, tax_id, address, email, phone, privacy_url, legal_url, updated_at, updated_by)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET name = excluded.name, tax_id = excluded.tax_id, address = excluded.address,
       email = excluded.email, phone = excluded.phone, privacy_url = excluded.privacy_url, legal_url = excluded.legal_url,
       updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    [
      input.name,
      input.taxId,
      input.address,
      input.email,
      orNull(input.phone),
      orNull(input.privacyUrl),
      orNull(input.legalUrl),
      now,
      orNull(by),
    ],
  );
}
