// The fair-price band in quotes (docs/design/fair-price-band.md F1–F5): which market bands a
// customer sees, how big their sample is said to be, and where each quote's rate sits. Pure:
// integer paise, no I/O; the position rule itself is shared with Pro (`@platform/contracts`).
import { bandPosition, type BandPosition } from '@platform/contracts/price-bands';
import { QUANTITY } from './compute';
import { contractRate, guidanceRound } from './market-rate-rules';

/** F5: the steps a sample's size is rounded down to before anyone outside Ops sees it. */
export const CONTRACT_STEPS = [10, 20, 50, 100, 200, 500, 1000] as const;
export const BUSINESS_STEPS = [3, 5, 10, 20, 50, 100] as const;

/** F5: the largest step at or under `count`; null under the first step. */
export function sampleFloor(count: number, steps: readonly number[]): number | null {
  let floor: number | null = null;
  for (const step of steps) if (step <= count) floor = step;
  return floor;
}

/** A shown band as the bands table keeps it (exact values, real sample). */
export interface StoredBand {
  workItemId: string;
  unit: string;
  cityName: string;
  contracts: number;
  vendors: number;
  p25Paise: bigint;
  p50Paise: bigint;
  p75Paise: bigint;
}

/** A band as anyone outside Ops sees it: rounded values (F2), the sample as floors (F5). */
export interface PublicBand {
  workItemId: string;
  unit: string;
  cityName: string;
  p25Paise: bigint;
  p50Paise: bigint;
  p75Paise: bigint;
  contractsAtLeast: number;
  businessesAtLeast: number;
}

/** F2, F5: what a vendor or customer is shown of a stored band. */
export function publicBand(band: StoredBand): PublicBand {
  return {
    workItemId: band.workItemId,
    unit: band.unit,
    cityName: band.cityName,
    p25Paise: guidanceRound(band.p25Paise),
    p50Paise: guidanceRound(band.p50Paise),
    p75Paise: guidanceRound(band.p75Paise),
    // A shown band always meets the market floor (10 contracts, 3 vendors), so a step is found;
    // the first step is the fallback only for a band stored under an older, lower floor.
    contractsAtLeast: sampleFloor(band.contracts, CONTRACT_STEPS) ?? CONTRACT_STEPS[0],
    businessesAtLeast: sampleFloor(band.vendors, BUSINESS_STEPS) ?? BUSINESS_STEPS[0],
  };
}

/** F1: a band reaches customers only with at least `minContracts` contracts behind it. */
export const shownToCustomers = (band: Pick<StoredBand, 'contracts'>, minContracts: number) =>
  band.contracts >= minContracts;

export const bandKey = (workItemId: string, unit: string) => `${workItemId}|${unit}`;

/** A released quote's priced lines, as its frozen document has them. */
export interface QuoteLines {
  quoteId: string;
  lines: readonly { workItemId: string; unit: string; quantity: string; ratePaise: bigint }[];
}

export interface QuotePosition {
  quoteId: string;
  workItemId: string;
  unit: string;
  /** F3: the quote's quantity-weighted rate for this work item and unit. */
  ratePaise: bigint;
  position: BandPosition;
}

/**
 * F3: per quote, per work item and unit with a band, one weighted rate (as each contract gives
 * the band one, K5) placed against the band's shown values. Lines without a usable quantity or
 * rate are left out; a work item left with none has no position.
 */
export function quotePositions(
  quotes: readonly QuoteLines[],
  bands: readonly Pick<PublicBand, 'workItemId' | 'unit' | 'p25Paise' | 'p75Paise'>[],
): QuotePosition[] {
  const byKey = new Map(bands.map((b) => [bandKey(b.workItemId, b.unit), b]));
  const out: QuotePosition[] = [];
  for (const quote of quotes) {
    const groups = new Map<
      string,
      { workItemId: string; unit: string; lines: QuoteLines['lines'][number][] }
    >();
    for (const line of quote.lines) {
      if (!QUANTITY.test(line.quantity)) continue;
      const key = bandKey(line.workItemId, line.unit);
      if (!byKey.has(key)) continue;
      const group = groups.get(key) ?? { workItemId: line.workItemId, unit: line.unit, lines: [] };
      groups.set(key, { ...group, lines: [...group.lines, line] });
    }
    for (const [key, group] of groups) {
      const rate = contractRate(group.lines);
      if (rate === null) continue;
      out.push({
        quoteId: quote.quoteId,
        workItemId: group.workItemId,
        unit: group.unit,
        ratePaise: rate,
        position: bandPosition(rate, byKey.get(key)!),
      });
    }
  }
  return out;
}
