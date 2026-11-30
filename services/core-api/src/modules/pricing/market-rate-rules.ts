// Market-rate guidance (docs/design/market-rates.md §4, K1–K6): the 25th, 50th and 75th
// percentile rates per city, work item and unit from signed contracts' quote lines. Pure, integer
// paise throughout, so the bands equal a direct calculation on the same contracts.
import { z } from 'zod';
import { QUANTITY } from './compute';

const FULL_BPS = 10_000;

/** The settings (§2), as an admin sets them. */
export interface MarketRateSettings {
  /** Signed contracts a band needs before it is shown (K2). */
  minContracts: number;
  /** Distinct vendors among them (K2). */
  minVendors: number;
  /** The most of a band's contracts one vendor may have signed, in basis points (K3). */
  maxVendorShareBps: number;
  /** Contracts signed this many days before the refresh, or more recently, count (K4). */
  lookbackDays: number;
}

/** The defaults until an admin changes them: the plan's 10 contracts from 3 vendors (§9 Q1–Q3). */
export const DEFAULT_MARKET_RATE_SETTINGS: MarketRateSettings = {
  minContracts: 10,
  minVendors: 3,
  maxVendorShareBps: 5000,
  lookbackDays: 730,
};

/**
 * The bounds keep the privacy floor (K2, K3): never fewer than 3 vendors or 10 contracts, never
 * one vendor above half. Checked here, in the API, and in the table's CHECKs.
 */
export const MarketRateSettingsInput = z.object({
  minContracts: z.number().int().min(10).max(1000),
  minVendors: z.number().int().min(3).max(100),
  maxVendorShareBps: z.number().int().min(1000).max(5000),
  lookbackDays: z.number().int().min(30).max(1825),
});

/** What is inconsistent in a set of settings; empty when they may be saved. */
export function marketRateSettingsProblems(settings: MarketRateSettings): string[] {
  const problems: string[] = [];
  if (settings.minVendors > settings.minContracts) {
    problems.push('A band cannot need more vendors than contracts.');
  }
  return problems;
}

/** The three percentiles every band carries, in basis points. */
export const BAND_PERCENTILES = { p25: 2500, p50: 5000, p75: 7500 } as const;

/** A city as bands are keyed: trimmed, lower case, single spaces (the projects' `sameCity`). */
export const cityKey = (city: string) => city.trim().replace(/\s+/g, ' ').toLowerCase();

/** One signed contract's quote line, as Projects hands it over (§6). */
export interface SignedLine {
  contractId: string;
  vendorOrgId: string;
  city: string;
  workItemId: string;
  unit: string;
  /** A decimal string with up to three places, e.g. "82.5". */
  quantity: string;
  ratePaise: bigint;
}

const thousandths = (quantity: string): bigint => {
  const [whole = '0', fraction = ''] = quantity.split('.');
  return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'));
};

/** `numerator / denominator`, half-up to the integer; both non-negative, the denominator > 0. */
const divideHalfUp = (numerator: bigint, denominator: bigint) =>
  (numerator * 2n + denominator) / (denominator * 2n);

/**
 * K5: a contract's one rate for a work item: its lines' quantity-weighted mean,
 * `Σ(rate × quantity) / Σ quantity`, half-up to the paisa. Lines with no quantity are left out;
 * null when nothing is left.
 */
export function contractRate(lines: readonly Pick<SignedLine, 'quantity' | 'ratePaise'>[]) {
  let amount = 0n;
  let quantity = 0n;
  for (const line of lines) {
    const q = thousandths(line.quantity);
    // A free line (complimentary or bundled) is no rate for the work.
    if (q === 0n || line.ratePaise <= 0n) continue;
    amount += line.ratePaise * q;
    quantity += q;
  }
  return quantity === 0n ? null : divideHalfUp(amount, quantity);
}

/**
 * K1: what a vendor is shown of a band value: whole rupees to two significant figures (₹123.45 →
 * ₹120, ₹48,250 → ₹48,000), half-up. Exact percentiles can be one contract's own rate, or let a
 * vendor that knows its own prices work out a neighbour's; the rounding blurs both. Ops see the
 * exact values.
 */
export function guidanceRound(paise: bigint): bigint {
  const rupees = divideHalfUp(paise, 100n);
  if (rupees < 100n) return rupees * 100n;
  const step = 10n ** BigInt(rupees.toString().length - 2);
  return divideHalfUp(rupees, step) * step * 100n;
}

/**
 * K6: the percentile of sorted values by linear interpolation between closest ranks (Hyndman and
 * Fan's type 7, as Postgres' `percentile_cont` and Excel's `PERCENTILE.INC`): the position is
 * `(n − 1) × p`; between two values the result is `lo + (hi − lo) × fraction`, half-up to the
 * paisa. Exact in integers: `p` is in basis points.
 */
export function percentile(sorted: readonly bigint[], pBps: number): bigint {
  if (sorted.length === 0) throw new Error('no values');
  if (!Number.isInteger(pBps) || pBps < 0 || pBps > FULL_BPS) throw new Error('p out of range');
  const position = BigInt(sorted.length - 1) * BigInt(pBps);
  const index = Number(position / BigInt(FULL_BPS));
  const fraction = position % BigInt(FULL_BPS);
  const lo = sorted[index]!;
  if (fraction === 0n) return lo;
  const hi = sorted[index + 1]!;
  return divideHalfUp(lo * BigInt(FULL_BPS) + (hi - lo) * fraction, BigInt(FULL_BPS));
}

export type WithheldReason = 'too_few_contracts' | 'too_few_vendors' | 'vendor_dominates';

/** A band, shown or withheld; a withheld one carries no rate at all (K1). */
export interface MarketBand {
  cityKey: string;
  /** The spelling most of its contracts used (ties: the first alphabetically). */
  cityName: string;
  workItemId: string;
  unit: string;
  contracts: number;
  vendors: number;
  status: 'shown' | 'withheld';
  withheldReason: WithheldReason | null;
  p25Paise: bigint | null;
  p50Paise: bigint | null;
  p75Paise: bigint | null;
}

/** The spelling used most often; ties go to the first alphabetically. */
function commonest(spellings: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const s of spellings) counts.set(s, (counts.get(s) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]![0];
}

/** K2, K3: why a group with these counts is withheld, or null when it may be shown. */
export function withheldReason(
  perVendor: readonly number[],
  settings: MarketRateSettings,
): WithheldReason | null {
  const contracts = perVendor.reduce((a, b) => a + b, 0);
  if (contracts < settings.minContracts) return 'too_few_contracts';
  if (perVendor.length < settings.minVendors) return 'too_few_vendors';
  const top = Math.max(...perVendor);
  if (top * FULL_BPS > contracts * settings.maxVendorShareBps) return 'vendor_dominates';
  return null;
}

/**
 * The bands for a set of signed lines (§4): lines grouped per city, work item and unit; within a
 * group each contract gives one rate (K5); a group meeting K2 and K3 gets its percentiles (K6).
 * Sorted by city, then work item, then unit, so the result does not depend on the input's order.
 */
export function marketBands(
  lines: readonly SignedLine[],
  settings: MarketRateSettings,
): MarketBand[] {
  const groups = new Map<
    string,
    { key: string; workItemId: string; unit: string; contracts: Map<string, SignedLine[]> }
  >();
  const spellings = new Map<string, string[]>();
  for (const line of lines) {
    if (!QUANTITY.test(line.quantity)) continue;
    const key = cityKey(line.city);
    if (key.length === 0) continue;
    const id = JSON.stringify([key, line.workItemId, line.unit]);
    const group = groups.get(id) ?? {
      key,
      workItemId: line.workItemId,
      unit: line.unit,
      contracts: new Map<string, SignedLine[]>(),
    };
    groups.set(id, group);
    group.contracts.set(line.contractId, [...(group.contracts.get(line.contractId) ?? []), line]);
  }
  // A city's name: each contract's spelling counted once (a contract has one city).
  const seen = new Set<string>();
  for (const line of lines) {
    const key = cityKey(line.city);
    const spelling = line.city.trim().replace(/\s+/g, ' ');
    const id = JSON.stringify([key, line.contractId, spelling]);
    if (seen.has(id)) continue;
    seen.add(id);
    spellings.set(key, [...(spellings.get(key) ?? []), spelling]);
  }
  const bands: MarketBand[] = [];
  for (const group of groups.values()) {
    const rates: bigint[] = [];
    const perVendor = new Map<string, number>();
    for (const contractLines of group.contracts.values()) {
      const rate = contractRate(contractLines);
      if (rate === null) continue;
      rates.push(rate);
      const vendor = contractLines[0]!.vendorOrgId;
      perVendor.set(vendor, (perVendor.get(vendor) ?? 0) + 1);
    }
    if (rates.length === 0) continue;
    const reason = withheldReason([...perVendor.values()], settings);
    const sorted = [...rates].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    bands.push({
      cityKey: group.key,
      cityName: commonest(spellings.get(group.key) ?? [group.key]),
      workItemId: group.workItemId,
      unit: group.unit,
      contracts: rates.length,
      vendors: perVendor.size,
      status: reason === null ? 'shown' : 'withheld',
      withheldReason: reason,
      p25Paise: reason === null ? percentile(sorted, BAND_PERCENTILES.p25) : null,
      p50Paise: reason === null ? percentile(sorted, BAND_PERCENTILES.p50) : null,
      p75Paise: reason === null ? percentile(sorted, BAND_PERCENTILES.p75) : null,
    });
  }
  const order = (b: MarketBand) => [b.cityKey, b.workItemId, b.unit].join('\u0000');
  return bands.sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0));
}
