// Supplier price levels' wire shapes (docs/design/price-levels.md §4; TD-28): a seller's
// ladders and what it may set them for, and, on a cart or an order line, why the line costs what
// it does and the next level by quantity.
import { Paise } from '@platform/http';
import { z } from 'zod';
import {
  FROZEN_BASIS_KINDS,
  LADDER_SCOPES,
  MAX_BRAND_NAME,
  MAX_MIN_QUANTITY,
  MAX_SLAB_NAME,
  PRICE_BASIS_KINDS,
  SLABS_CEILING,
  DISCOUNT_CEILING_BPS,
  type NextLevel,
  type PriceBasis,
} from './price-level-rules';
import type { Offered } from './price-levels';
import type { PriceLadder } from './schema-price-levels';

const Bps = z.number().int().min(0).max(10_000);

export const SlabDto = z.object({
  name: z.string(),
  minQuantity: z.number().int(),
  /** The buyer's spend with the seller from which it applies (L5); "0" for any. */
  minSpendPaise: Paise,
  discountBps: z.number().int(),
});

export const LadderDto = z.object({
  id: z.string(),
  scope: z.enum(LADDER_SCOPES).describe('What the ladder prices: one product, or one brand'),
  /** The product's id for a product ladder; null for a brand's. */
  productId: z.string().nullable(),
  /** The product's page and title; null for a brand's, or a product no longer offered. */
  productSlug: z.string().nullable(),
  productTitle: z.string().nullable(),
  /** The brand as the catalogue names it; null for a product's. */
  brand: z.string().nullable(),
  slabs: z.array(SlabDto),
  version: z.number().int(),
  updatedAt: z.iso.datetime(),
});

export const PriceLevelsDto = z.object({
  ladders: z.array(LadderDto),
  /** What the seller may set ladders for: the products and brands of its offers. */
  offered: z.object({
    products: z.array(
      z.object({ productId: z.string(), slug: z.string(), title: z.string(), brand: z.string() }),
    ),
    brands: z.array(z.object({ key: z.string(), name: z.string() })),
  }),
  settings: z.object({
    enabled: z.boolean(),
    spendDays: z.number().int(),
    maxSlabs: z.number().int(),
    maxLadders: z.number().int(),
    maxDiscountBps: z.number().int(),
  }),
});

const SlabBody = z.object({
  name: z.string().trim().min(1).max(MAX_SLAB_NAME),
  minQuantity: z.number().int().min(1).max(MAX_MIN_QUANTITY),
  minSpendPaise: z
    .string()
    .regex(/^\d{1,14}$/, 'paise as whole digits')
    .default('0'),
  discountBps: z.number().int().min(1).max(DISCOUNT_CEILING_BPS),
});

export const LadderBody = z.discriminatedUnion('scope', [
  z.object({
    scope: z.literal('product'),
    productId: z.string().regex(/^prd_[0-9A-HJKMNP-TV-Z]{26}$/),
    slabs: z.array(SlabBody).min(1).max(SLABS_CEILING),
    version: z.number().int().min(0),
  }),
  z.object({
    scope: z.literal('brand'),
    brand: z.string().trim().min(1).max(MAX_BRAND_NAME),
    slabs: z.array(SlabBody).min(1).max(SLABS_CEILING),
    version: z.number().int().min(0),
  }),
]);

/** L4: why a cart line costs what it does. */
export const PriceBasisDto = z.object({
  kind: z
    .enum(PRICE_BASIS_KINDS)
    .describe(
      "Why the line costs what it does: the list price, the buyer's trade tier, a distributor's B2B list, the seller's price level, an agreed price, or a sample",
    ),
  /** The slab's name, or the tier's; null at list price. */
  name: z.string().nullable(),
  discountBps: Bps,
  /** For a level with spend slabs: the buyer's spend with the seller it read, and the window. */
  spend: z.object({ spendPaise: Paise, days: z.number().int() }).nullable(),
});

/** L7: the next level by quantity and what it saves. */
export const NextLevelDto = z.object({
  quantity: z.number().int(),
  moreQuantity: z.number().int(),
  name: z.string(),
  discountBps: Bps,
  /** The line's total with GST at that quantity at today's discount, less at the slab's. */
  savingPaise: Paise,
});

/** L6: the basis an order line kept. */
export const FrozenBasisDto = z.object({
  kind: z
    .enum(FROZEN_BASIS_KINDS)
    .describe("What discounted the line: the seller's price level, the trade tier or a B2B list"),
  name: z.string().nullable(),
  discountBps: Bps,
});

export const priceBasisOut = (
  basis: PriceBasis,
  spend?: { spendPaise: bigint; days: number },
): z.infer<typeof PriceBasisDto> => ({
  kind: basis.kind,
  name: basis.name,
  discountBps: basis.discountBps,
  spend:
    spend && basis.kind === 'price_level'
      ? { spendPaise: String(spend.spendPaise), days: spend.days }
      : null,
});

export const nextLevelOut = (next: NextLevel | null): z.infer<typeof NextLevelDto> | null =>
  next && { ...next, savingPaise: String(next.savingPaise) };

export const frozenBasisOut = (basis: {
  kind: (typeof FROZEN_BASIS_KINDS)[number];
  name: string | null;
  discountBps: number;
}): z.infer<typeof FrozenBasisDto> => ({
  kind: basis.kind,
  name: basis.name,
  discountBps: basis.discountBps,
});

export function ladderOut(row: PriceLadder, offered: Offered): z.infer<typeof LadderDto> {
  const product =
    row.scope === 'product' ? offered.products.find((p) => p.productId === row.target) : undefined;
  return {
    id: row.id,
    scope: row.scope,
    productId: row.scope === 'product' ? row.target : null,
    productSlug: product?.slug ?? null,
    productTitle: product?.title ?? null,
    brand: row.brandName,
    slabs: row.slabs.map((s) => ({ ...s })),
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
  };
}
