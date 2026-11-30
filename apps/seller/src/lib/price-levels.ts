// Price levels in Seller Hub (docs/design/price-levels.md §6; TD-28): a seller's own
// ladders for a product or a brand, each slab a discount from a quantity and from what the buyer
// bought from it lately. The slabs are typed one per line, "name, from quantity, from spend ₹,
// percent", and read back the same way. core-api decides; these only shape the form and the words.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { count, rupees, rupeesField } from './format';

type Json<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type PriceLevelsView = Json<'/v1/orgs/{orgId}/price-levels', 'get'>;
export type LadderView = PriceLevelsView['ladders'][number];
export type LadderBody = NonNullable<
  CoreApiPaths['/v1/orgs/{orgId}/price-levels']['put']['requestBody']
>['content']['application/json'];
export type SlabBody = LadderBody['slabs'][number];

/** The most slabs a form line may carry, as core-api's ceiling. */
const MOST_SLABS = 20;

/** "1,500" or "2,00,000.50" in rupees as paise; null when it is not an amount (0 is any). */
function spendPaise(text: string): string | null {
  const clean = text.replace(/[₹,\s]/g, '');
  if (clean === '') return '0';
  const match = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(clean);
  if (!match) return null;
  return (BigInt(match[1]!) * 100n + BigInt((match[2] ?? '').padEnd(2, '0') || '0')).toString();
}

/** "5" or "12.5%" as basis points, more than 0 and at most 90%; null otherwise. */
function percentBps(text: string): number | null {
  const value = text.trim().replace(/%$/, '').trim();
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(value)) return null;
  const bps = Math.round(Number(value) * 100);
  return bps >= 1 && bps <= 9000 ? bps : null;
}

/**
 * The slabs typed one per line: "Bulk 100+, 100, 0, 5" (name, from quantity, from spend in
 * rupees, percent off). A name may not hold a comma. Null when a line cannot be read.
 */
export function slabsFrom(text: unknown): SlabBody[] | null {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0 || lines.length > MOST_SLABS) return null;
  const slabs: SlabBody[] = [];
  for (const line of lines) {
    const parts = line.split(',').map((p) => p.trim());
    // Indian grouping puts commas in a spend: everything between the quantity and the percent.
    if (parts.length < 4) return null;
    const name = parts[0]!;
    const quantity = parts[1]!;
    const percent = parts[parts.length - 1]!;
    const spend = spendPaise(parts.slice(2, -1).join(''));
    const discountBps = percentBps(percent);
    if (name.length < 1 || name.length > 40) return null;
    if (!/^\d{1,7}$/.test(quantity) || Number(quantity) < 1) return null;
    if (spend === null || discountBps === null) return null;
    slabs.push({ name, minQuantity: Number(quantity), minSpendPaise: spend, discountBps });
  }
  return slabs;
}

const percentOf = (bps: number) => `${Number((bps / 100).toFixed(2))}`;

/** A ladder's slabs as the form's lines, to edit them. */
export const slabLines = (ladder: Pick<LadderView, 'slabs'>): string =>
  ladder.slabs
    .map(
      (s) =>
        `${s.name}, ${s.minQuantity}, ${rupeesField(s.minSpendPaise)}, ${percentOf(s.discountBps)}`,
    )
    .join('\n');

/** One slab in words: "Bulk 100+: from 100 units and ₹2,00,000 bought in 90 days, 5% off". */
export function slabText(slab: LadderView['slabs'][number], spendDays: number): string {
  const spend = BigInt(slab.minSpendPaise);
  const from = [
    slab.minQuantity > 1 ? `from ${count(slab.minQuantity)} units` : 'any quantity',
    spend > 0n ? `${rupees(spend)} bought from you in ${spendDays} days` : null,
  ]
    .filter(Boolean)
    .join(' and ');
  return `${slab.name}: ${from}, ${percentOf(slab.discountBps)}% off`;
}

/** What a ladder prices, in words. */
export const ladderTitle = (ladder: LadderView): string =>
  ladder.scope === 'product'
    ? (ladder.productTitle ?? 'A product you no longer offer')
    : `All of ${ladder.brand ?? 'a brand'}`;

/** A target chosen on the form: "product:prd_…" or "brand:Kajaria". */
export function targetFrom(
  value: unknown,
): { scope: 'product'; productId: string } | { scope: 'brand'; brand: string } | null {
  const text = String(value ?? '');
  const product = /^product:(prd_[0-9A-HJKMNP-TV-Z]{26})$/.exec(text);
  if (product) return { scope: 'product', productId: product[1]! };
  const brand = /^brand:(.{1,80})$/.exec(text);
  return brand ? { scope: 'brand', brand: brand[1]!.trim() } : null;
}

/** The form's value for an existing ladder's target. */
export const targetOf = (ladder: LadderView): string =>
  ladder.scope === 'product' ? `product:${ladder.productId}` : `brand:${ladder.brand}`;

/** A version read on the page, as whole digits only. */
export function versionFrom(value: unknown): number | null {
  const text = String(value ?? '');
  return /^\d{1,9}$/.test(text) ? Number(text) : null;
}
