import { z } from 'zod';

import {
  CategoryId as CategoryIdSchema,
  CombinationId as CombinationIdSchema,
  LineName as LineNameSchema,
  MemberId as MemberIdSchema,
  OptionGroupId as OptionGroupIdSchema,
  OptionId as OptionIdSchema,
  ProductId as ProductIdSchema,
  PurchasePriceId as PurchasePriceIdSchema,
  VariantId as VariantIdSchema,
  VatRate,
} from '@comandes/contract';
import {
  CATEGORY_TONES,
  type CategoryId,
  type CombinationId,
  DEFAULT_VAT_RATE,
  type LineName,
  type MemberId,
  type OptionGroupId,
  type OptionId,
  type ProductId,
  type VariantId,
} from '@comandes/domain';

import { newId } from '../auth/crypto.ts';
import { illustrationFor } from '../files/illustrations.ts';
import {
  all,
  batch,
  bool,
  first,
  json,
  nullableInt,
  nullableJson,
  nullableText,
  orNull,
  placeholders,
  run,
  statement,
  toBool,
} from './sql.ts';

/**
 * The catalog (D1): categories, products, variants, option groups, options, combination illustrations and the
 * purchase-price history. Products, variants, options and combinations may have a line name (ADR 0011), stored as
 * JSON `{"one","other"}` in `line_name` (NULL: none). Products, variants and options are archived, never deleted: orders keep snapshots, and
 * a menu entry keeps its copy.
 */

export type CategoryTone = (typeof CATEGORY_TONES)[number];

// Categories -------------------------------------------------------------------------------------------------

/** A `tone` column: a category tone, NULL for none. */
const toneColumn = z
  .enum(CATEGORY_TONES)
  .nullable()
  .transform((value) => value ?? undefined);

const CategoryRow = z.object({
  id: CategoryIdSchema,
  name: z.string(),
  sort_order: z.int(),
  icon_key: nullableText,
  tone: toneColumn,
  archived: bool,
});

export interface CategoryView {
  readonly id: CategoryId;
  readonly name: string;
  readonly sortOrder: number;
  readonly icon?: { readonly url: string; readonly mediaType: 'image/svg+xml' | 'image/png' | 'image/webp' };
  readonly tone?: CategoryTone;
}

function categoryView(row: z.output<typeof CategoryRow>, origin: string): CategoryView {
  const icon = illustrationFor(origin, row.icon_key);
  return {
    id: row.id,
    name: row.name,
    sortOrder: row.sort_order,
    ...(icon === undefined ? {} : { icon }),
    ...(row.tone === undefined ? {} : { tone: row.tone }),
  };
}

export async function listCategories(db: D1Database, origin: string): Promise<CategoryView[]> {
  const rows = await all(db, CategoryRow, 'SELECT * FROM categories WHERE archived = 0 ORDER BY sort_order, name');
  return rows.map((row) => categoryView(row, origin));
}

export async function getCategory(db: D1Database, id: CategoryId, origin: string): Promise<CategoryView | undefined> {
  const row = await first(db, CategoryRow, 'SELECT * FROM categories WHERE id = ? AND archived = 0', [id]);
  return row === undefined ? undefined : categoryView(row, origin);
}

export interface CategoryInput {
  readonly name: string;
  readonly sortOrder?: number;
  readonly tone?: CategoryTone;
  readonly iconKey?: string;
}

export async function createCategory(
  db: D1Database,
  input: CategoryInput,
  now: string,
  id: CategoryId = newId('category'),
): Promise<CategoryId> {
  await run(
    db,
    'INSERT INTO categories (id, name, sort_order, icon_key, icon_media_type, tone, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, ?, ?, ?)',
    [id, input.name, input.sortOrder ?? 0, orNull(input.iconKey), orNull(input.tone), now, now],
  );
  return id;
}

export async function updateCategory(
  db: D1Database,
  id: CategoryId,
  input: CategoryInput,
  now: string,
): Promise<boolean> {
  const changes = await run(
    db,
    'UPDATE categories SET name = ?, sort_order = ?, icon_key = ?, tone = ?, updated_at = ? WHERE id = ? AND archived = 0',
    [input.name, input.sortOrder ?? 0, orNull(input.iconKey), orNull(input.tone), now, id],
  );
  return changes === 1;
}

/** Moves every product in a category (archived ones too) into another: the seed's merge of retired categories. */
export async function moveCategoryProducts(
  db: D1Database,
  from: CategoryId,
  to: CategoryId,
  now: string,
): Promise<number> {
  return run(db, 'UPDATE products SET category_id = ?, updated_at = ? WHERE category_id = ?', [to, now, from]);
}

/** Deletes a category, only while no product (archived or not) is in it. */
export async function deleteCategory(db: D1Database, id: CategoryId): Promise<'deleted' | 'inUse' | 'notFound'> {
  const inUse = await first(db, z.object({ n: z.int() }), 'SELECT count(*) AS n FROM products WHERE category_id = ?', [
    id,
  ]);
  if ((inUse?.n ?? 0) > 0) return 'inUse';
  const changes = await run(db, 'DELETE FROM categories WHERE id = ?', [id]);
  return changes === 1 ? 'deleted' : 'notFound';
}

// Products ---------------------------------------------------------------------------------------------------

/** A `line_name` column: JSON `{"one","other"}`, NULL for none. */
const lineNameColumn = nullableJson(LineNameSchema);

/** A line name as its column stores it. */
function lineNameValue(lineName: LineName | undefined): string | null {
  return lineName === undefined ? null : JSON.stringify({ one: lineName.one, other: lineName.other });
}

function withLineName<T extends object>(value: T, lineName: LineName | undefined): T & { lineName?: LineName } {
  return lineName === undefined ? value : { ...value, lineName };
}

/** A variant or an option carries `customerVisible` only when it's members only (ADR 0019). */
function withVisibility<T extends object>(value: T, customerVisible: boolean): T & { customerVisible?: false } {
  return customerVisible ? value : { ...value, customerVisible: false };
}

const ProductRow = z.object({
  id: ProductIdSchema,
  name: z.string(),
  description: nullableText,
  category_id: CategoryIdSchema,
  alcohol: bool,
  default_vat_rate: VatRate,
  customer_visible: bool,
  allow_notes: bool,
  illustration_key: nullableText,
  line_name: lineNameColumn,
  tone: toneColumn,
  sort_order: z.int(),
  archived: bool,
  created_at: z.string(),
  updated_at: z.string(),
});

const VariantRow = z.object({
  id: VariantIdSchema,
  product_id: ProductIdSchema,
  name: z.string(),
  default_price_cents: z.int().min(0),
  sort_order: z.int(),
  illustration_key: nullableText,
  line_name: lineNameColumn,
  customer_visible: bool,
  archived: bool,
});

const GroupRow = z.object({
  id: OptionGroupIdSchema,
  product_id: ProductIdSchema,
  name: z.string(),
  min_picks: z.int().min(0),
  max_picks: nullableInt,
  sort_order: z.int(),
  archived: bool,
});

const OptionRow = z.object({
  id: OptionIdSchema,
  group_id: OptionGroupIdSchema,
  name: z.string(),
  default_price_delta_cents: z.int(),
  sort_order: z.int(),
  illustration_key: nullableText,
  line_name: lineNameColumn,
  customer_visible: bool,
  archived: bool,
});

const CombinationRow = z.object({
  id: CombinationIdSchema,
  product_id: ProductIdSchema,
  variant_id: VariantIdSchema.nullable().transform((value) => value ?? undefined),
  option_ids: json(z.array(OptionIdSchema)),
  illustration_key: z.string(),
  // `name` (0006) is kept, unused, for a Worker rolled back to before line names (migration 0007).
  line_name: lineNameColumn,
});

const PurchasePriceRow = z
  .object({
    id: PurchasePriceIdSchema,
    product_id: ProductIdSchema,
    amount_cents: z.int().min(0),
    from_at: z.string(),
    set_by: MemberIdSchema,
  })
  .transform((row) => ({
    id: row.id,
    productId: row.product_id,
    amountCents: row.amount_cents,
    from: row.from_at,
    setBy: row.set_by,
  }));

type Illustration = NonNullable<ReturnType<typeof illustrationFor>>;

export interface ProductView {
  readonly id: ProductId;
  readonly name: string;
  readonly description?: string;
  readonly categoryId: CategoryId;
  readonly alcohol: boolean;
  readonly defaultVatRate: number;
  readonly customerVisible: boolean;
  readonly allowNotes: boolean;
  readonly archived: boolean;
  readonly variants: {
    readonly id: VariantId;
    readonly name: string;
    readonly defaultPriceCents: number;
    readonly illustration?: Illustration;
    readonly lineName?: LineName;
    /** `false`: members only (ADR 0019); the catalog sends it only then. */
    readonly customerVisible?: boolean;
  }[];
  readonly optionGroups: {
    readonly id: OptionGroupId;
    readonly name: string;
    readonly min: number;
    readonly max?: number;
    readonly options: {
      readonly id: OptionId;
      readonly name: string;
      readonly defaultPriceDeltaCents: number;
      readonly illustration?: Illustration;
      readonly lineName?: LineName;
      /** `false`: members only (ADR 0019); the catalog sends it only then. */
      readonly customerVisible?: boolean;
    }[];
  }[];
  readonly combinations: {
    readonly id: CombinationId;
    readonly variantId?: VariantId;
    readonly optionIds: OptionId[];
    readonly illustration: Illustration;
    readonly lineName?: LineName;
  }[];
  readonly illustration?: Illustration;
  readonly lineName?: LineName;
  /** Its card's colour family, when not its category's. */
  readonly tone?: CategoryTone;
  readonly purchasePriceCents?: number;
  readonly sortOrder: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

function withIllustration<T extends object>(
  value: T,
  origin: string,
  key: string | undefined,
): T & { illustration?: Illustration } {
  const illustration = illustrationFor(origin, key);
  return illustration === undefined ? value : { ...value, illustration };
}

/** The current purchase price: the latest entry by `from` (as the domain's `currentPurchasePrice`). */
function latestPurchasePrice<T extends { readonly from: string }>(history: readonly T[]): T | undefined {
  let latest: T | undefined;
  for (const entry of history) if (latest === undefined || entry.from > latest.from) latest = entry;
  return latest;
}

async function loadProducts(
  db: D1Database,
  rows: z.output<typeof ProductRow>[],
  origin: string,
): Promise<ProductView[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const inList = placeholders(ids.length);
  const [variants, groups, combinations, prices] = await Promise.all([
    all(
      db,
      VariantRow,
      `SELECT * FROM variants WHERE product_id IN (${inList}) AND archived = 0 ORDER BY sort_order, id`,
      ids,
    ),
    all(
      db,
      GroupRow,
      `SELECT * FROM option_groups WHERE product_id IN (${inList}) AND archived = 0 ORDER BY sort_order, id`,
      ids,
    ),
    all(db, CombinationRow, `SELECT * FROM combinations WHERE product_id IN (${inList}) ORDER BY sort_order, id`, ids),
    all(db, PurchasePriceRow, `SELECT * FROM purchase_prices WHERE product_id IN (${inList})`, ids),
  ]);
  const groupIds = groups.map((group) => group.id);
  const options =
    groupIds.length === 0
      ? []
      : await all(
          db,
          OptionRow,
          `SELECT * FROM options WHERE group_id IN (${placeholders(groupIds.length)}) AND archived = 0 ORDER BY sort_order, id`,
          groupIds,
        );
  return rows.map((row): ProductView => {
    const current = latestPurchasePrice(prices.filter((price) => price.productId === row.id));
    const base = {
      id: row.id,
      name: row.name,
      ...(row.description === undefined ? {} : { description: row.description }),
      categoryId: row.category_id,
      alcohol: row.alcohol,
      defaultVatRate: row.default_vat_rate,
      customerVisible: row.customer_visible,
      allowNotes: row.allow_notes,
      archived: row.archived,
      sortOrder: row.sort_order,
      variants: variants
        .filter((variant) => variant.product_id === row.id)
        .map((variant) =>
          withVisibility(
            withLineName(
              withIllustration(
                { id: variant.id, name: variant.name, defaultPriceCents: variant.default_price_cents },
                origin,
                variant.illustration_key,
              ),
              variant.line_name,
            ),
            variant.customer_visible,
          ),
        ),
      optionGroups: groups
        .filter((group) => group.product_id === row.id)
        .map((group) => ({
          id: group.id,
          name: group.name,
          min: group.min_picks,
          ...(group.max_picks === undefined ? {} : { max: group.max_picks }),
          options: options
            .filter((option) => option.group_id === group.id)
            .map((option) =>
              withVisibility(
                withLineName(
                  withIllustration(
                    { id: option.id, name: option.name, defaultPriceDeltaCents: option.default_price_delta_cents },
                    origin,
                    option.illustration_key,
                  ),
                  option.line_name,
                ),
                option.customer_visible,
              ),
            ),
        })),
      combinations: combinations
        .filter((combination) => combination.product_id === row.id)
        .flatMap((combination) => {
          const illustration = illustrationFor(origin, combination.illustration_key);
          if (illustration === undefined) return [];
          return [
            {
              id: combination.id,
              ...(combination.variant_id === undefined ? {} : { variantId: combination.variant_id }),
              optionIds: combination.option_ids,
              illustration,
              ...(combination.line_name === undefined ? {} : { lineName: combination.line_name }),
            },
          ];
        }),
      ...(row.tone === undefined ? {} : { tone: row.tone }),
      ...(current === undefined ? {} : { purchasePriceCents: current.amountCents }),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
    return withLineName(withIllustration(base, origin, row.illustration_key), row.line_name);
  });
}

export async function getProduct(db: D1Database, id: ProductId, origin: string): Promise<ProductView | undefined> {
  const row = await first(db, ProductRow, 'SELECT * FROM products WHERE id = ?', [id]);
  if (row === undefined) return undefined;
  const [product] = await loadProducts(db, [row], origin);
  return product;
}

export async function getProducts(db: D1Database, ids: readonly ProductId[], origin: string): Promise<ProductView[]> {
  if (ids.length === 0) return [];
  const rows = await all(db, ProductRow, `SELECT * FROM products WHERE id IN (${placeholders(ids.length)})`, ids);
  return loadProducts(db, rows, origin);
}

export async function listProducts(
  db: D1Database,
  filter: {
    readonly archived?: boolean;
    readonly categoryId?: CategoryId;
    readonly cursor?: string;
    readonly limit: number;
  },
  origin: string,
): Promise<{ readonly items: ProductView[]; readonly nextCursor?: string }> {
  const where = ['archived = ?'];
  const params: (string | number)[] = [toBool(filter.archived ?? false)];
  if (filter.categoryId !== undefined) {
    where.push('category_id = ?');
    params.push(filter.categoryId);
  }
  if (filter.cursor !== undefined) {
    where.push('id > ?');
    params.push(filter.cursor);
  }
  const rows = await all(db, ProductRow, `SELECT * FROM products WHERE ${where.join(' AND ')} ORDER BY id LIMIT ?`, [
    ...params,
    filter.limit + 1,
  ]);
  const page = rows.slice(0, filter.limit);
  const items = await loadProducts(db, page, origin);
  const last = page.at(-1);
  return rows.length > filter.limit && last !== undefined ? { items, nextCursor: last.id } : { items };
}

export interface ProductInput {
  readonly name: string;
  readonly description?: string;
  readonly categoryId: CategoryId;
  readonly alcohol: boolean;
  readonly defaultVatRate?: number;
  readonly customerVisible?: boolean;
  readonly allowNotes?: boolean;
  readonly illustrationKey?: string;
  readonly lineName?: LineName;
  readonly tone?: CategoryTone;
  readonly sortOrder?: number;
  readonly variants: {
    readonly id?: VariantId;
    readonly name: string;
    readonly defaultPriceCents: number;
    readonly illustrationKey?: string;
    readonly lineName?: LineName;
    /** Default true. */
    readonly customerVisible?: boolean;
  }[];
  readonly optionGroups: {
    readonly id?: OptionGroupId;
    readonly name: string;
    readonly min: number;
    readonly max?: number;
    readonly options: {
      readonly id?: OptionId;
      readonly name: string;
      readonly defaultPriceDeltaCents: number;
      readonly illustrationKey?: string;
      readonly lineName?: LineName;
      /** Default true. */
      readonly customerVisible?: boolean;
    }[];
  }[];
  readonly combinations: readonly {
    readonly id?: CombinationId;
    readonly variantId?: VariantId;
    readonly optionIds: readonly OptionId[];
    readonly illustrationKey: string;
    readonly lineName?: LineName;
  }[];
}

/**
 * Writes a whole product in one batch: new variants, groups and options get ids, the ones sent with an id keep it,
 * and the ones left out are archived. Combinations are replaced. Returns the product's id. An id that doesn't exist
 * yet is created with that id, so a caller can make a product and its combinations in one call (the seed does).
 */
export async function saveProduct(
  db: D1Database,
  input: ProductInput,
  now: string,
  existingId?: ProductId,
): Promise<ProductId> {
  const id = existingId ?? newId('product');
  const statements: D1PreparedStatement[] = [];
  const productValues = [
    input.name,
    orNull(input.description),
    input.categoryId,
    toBool(input.alcohol),
    input.defaultVatRate ?? DEFAULT_VAT_RATE,
    toBool(input.customerVisible ?? true),
    toBool(input.allowNotes ?? false),
    orNull(input.illustrationKey),
    lineNameValue(input.lineName),
    orNull(input.tone),
    input.sortOrder ?? 0,
  ];
  statements.push(
    existingId === undefined
      ? statement(
          db,
          `INSERT INTO products (id, name, description, category_id, alcohol, default_vat_rate, customer_visible, allow_notes,
             illustration_key, line_name, tone, illustration_media_type, sort_order, archived, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0, ?, ?)`,
          [id, ...productValues, now, now],
        )
      : statement(
          db,
          `UPDATE products SET name = ?, description = ?, category_id = ?, alcohol = ?, default_vat_rate = ?, customer_visible = ?,
             allow_notes = ?, illustration_key = ?, line_name = ?, tone = ?, sort_order = ?, updated_at = ? WHERE id = ?`,
          [...productValues, now, id],
        ),
  );

  const variantIds: VariantId[] = [];
  for (const [index, variant] of input.variants.entries()) {
    const variantId = variant.id ?? newId('variant');
    variantIds.push(variantId);
    statements.push(
      statement(
        db,
        `INSERT INTO variants (id, product_id, name, default_price_cents, sort_order, illustration_key, line_name,
           customer_visible, archived)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, default_price_cents = excluded.default_price_cents,
           sort_order = excluded.sort_order, illustration_key = excluded.illustration_key,
           line_name = excluded.line_name, customer_visible = excluded.customer_visible, archived = 0`,
        [
          variantId,
          id,
          variant.name,
          variant.defaultPriceCents,
          index,
          orNull(variant.illustrationKey),
          lineNameValue(variant.lineName),
          toBool(variant.customerVisible ?? true),
        ],
      ),
    );
  }
  const groupIds: OptionGroupId[] = [];
  const optionIds: OptionId[][] = [];
  for (const [groupIndex, group] of input.optionGroups.entries()) {
    const groupId = group.id ?? newId('optionGroup');
    groupIds.push(groupId);
    statements.push(
      statement(
        db,
        `INSERT INTO option_groups (id, product_id, name, min_picks, max_picks, sort_order, archived) VALUES (?, ?, ?, ?, ?, ?, 0)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, min_picks = excluded.min_picks, max_picks = excluded.max_picks,
           sort_order = excluded.sort_order, archived = 0`,
        [groupId, id, group.name, group.min, orNull(group.max), groupIndex],
      ),
    );
    const ids: OptionId[] = [];
    for (const [optionIndex, option] of group.options.entries()) {
      const optionId = option.id ?? newId('option');
      ids.push(optionId);
      statements.push(
        statement(
          db,
          `INSERT INTO options (id, group_id, name, default_price_delta_cents, sort_order, illustration_key, line_name,
             customer_visible, archived)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
           ON CONFLICT (id) DO UPDATE SET group_id = excluded.group_id, name = excluded.name,
             default_price_delta_cents = excluded.default_price_delta_cents, sort_order = excluded.sort_order,
             illustration_key = excluded.illustration_key, line_name = excluded.line_name,
             customer_visible = excluded.customer_visible, archived = 0`,
          [
            optionId,
            groupId,
            option.name,
            option.defaultPriceDeltaCents,
            optionIndex,
            orNull(option.illustrationKey),
            lineNameValue(option.lineName),
            toBool(option.customerVisible ?? true),
          ],
        ),
      );
    }
    optionIds.push(ids);
  }
  if (existingId !== undefined) {
    statements.push(
      statement(
        db,
        `UPDATE variants SET archived = 1 WHERE product_id = ? AND id NOT IN (${placeholders(variantIds.length)})`,
        [id, ...variantIds],
      ),
      statement(
        db,
        `UPDATE option_groups SET archived = 1 WHERE product_id = ?${groupIds.length === 0 ? '' : ` AND id NOT IN (${placeholders(groupIds.length)})`}`,
        [id, ...groupIds],
      ),
      statement(db, 'DELETE FROM combinations WHERE product_id = ?', [id]),
    );
    const allOptionIds = optionIds.flat();
    if (groupIds.length > 0) {
      statements.push(
        statement(
          db,
          `UPDATE options SET archived = 1 WHERE group_id IN (${placeholders(groupIds.length)})${
            allOptionIds.length === 0 ? '' : ` AND id NOT IN (${placeholders(allOptionIds.length)})`
          }`,
          [...groupIds, ...allOptionIds],
        ),
      );
    }
  }
  for (const [index, combination] of input.combinations.entries()) {
    statements.push(
      statement(
        db,
        // `name` (0006) is written too, with the singular, for a Worker rolled back to before line names (0007).
        'INSERT INTO combinations (id, product_id, variant_id, option_ids, illustration_key, illustration_media_type, name, line_name, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          combination.id ?? newId('combination'),
          id,
          orNull(combination.variantId),
          JSON.stringify(combination.optionIds),
          combination.illustrationKey,
          'image/svg+xml',
          orNull(combination.lineName?.one),
          lineNameValue(combination.lineName),
          index,
        ],
      ),
    );
  }
  await batch(db, statements);
  return id;
}

export async function setProductArchived(
  db: D1Database,
  id: ProductId,
  patch: { readonly archived?: boolean; readonly categoryId?: CategoryId },
  now: string,
): Promise<boolean> {
  const sets: string[] = [];
  const params: (string | number)[] = [];
  if (patch.archived !== undefined) {
    sets.push('archived = ?');
    params.push(toBool(patch.archived));
  }
  if (patch.categoryId !== undefined) {
    sets.push('category_id = ?');
    params.push(patch.categoryId);
  }
  sets.push('updated_at = ?');
  params.push(now);
  return (await run(db, `UPDATE products SET ${sets.join(', ')} WHERE id = ?`, [...params, id])) === 1;
}

// Purchase prices ----------------------------------------------------------------------------------------------

export function listPurchasePrices(db: D1Database, productId: ProductId): Promise<z.output<typeof PurchasePriceRow>[]> {
  return all(
    db,
    PurchasePriceRow,
    'SELECT * FROM purchase_prices WHERE product_id = ? ORDER BY from_at DESC, id DESC',
    [productId],
  );
}

export async function addPurchasePrice(
  db: D1Database,
  input: {
    readonly productId: ProductId;
    readonly amountCents: number;
    readonly from: string;
    readonly setBy: MemberId;
  },
  now: string,
): Promise<z.output<typeof PurchasePriceRow>> {
  const id = newId('purchasePrice');
  await run(
    db,
    'INSERT INTO purchase_prices (id, product_id, amount_cents, from_at, set_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [id, input.productId, input.amountCents, input.from, input.setBy, now],
  );
  return { id, productId: input.productId, amountCents: input.amountCents, from: input.from, setBy: input.setBy };
}
