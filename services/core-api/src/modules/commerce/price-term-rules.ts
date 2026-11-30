// The price-variation term's rules (docs/design/price-watch.md §3, V2; TP-07). Pure: a line's
// variation from its base price, the index now and the band, in integer paise; and the problems of
// a proposed term. A variation is a figure both sides see; it moves no money (V3).

export interface TermLine {
  label: string;
  variantId: string;
  /** Whole units still to buy at the contract's price. */
  quantity: number;
  unit: string;
  /** The agreed unit price before GST. */
  basePaise: bigint;
}

/** Most lines a term names, and the widest band. */
export const MAX_TERM_LINES = 20;
export const MAX_BAND_BPS = 2000;

/** Half-up division, sign kept (toward the nearer paisa, halves away from zero). */
const divHalfUp = (n: bigint, d: bigint): bigint => {
  const negative = n < 0n;
  const a = negative ? -n : n;
  const q = (a * 2n + d) / (2n * d);
  return negative ? -q : q;
};

/**
 * V2: 0 while the index is within ±band of the base; outside, (index − the nearer band edge) ×
 * quantity, positive when the price rose (owed to the vendor), negative when it fell.
 */
export function variationOf(
  line: Pick<TermLine, 'quantity' | 'basePaise'>,
  indexPaise: bigint,
  bandBps: number,
): { perUnitPaise: bigint; totalPaise: bigint; edgePaise: bigint | null } {
  const band = divHalfUp(line.basePaise * BigInt(bandBps), 10_000n);
  const upper = line.basePaise + band;
  const lower = line.basePaise - band;
  const perUnit =
    indexPaise > upper ? indexPaise - upper : indexPaise < lower ? indexPaise - lower : 0n;
  const edge = indexPaise > upper ? upper : indexPaise < lower ? lower : null;
  return { perUnitPaise: perUnit, totalPaise: perUnit * BigInt(line.quantity), edgePaise: edge };
}

export type TermProblem =
  | { line: number; problem: 'label' | 'quantity' | 'base' | 'unit' | 'repeated' }
  | { line: null; problem: 'lines' | 'band' };

/** The problems of a proposed term; none means it may be proposed. */
export function termProblems(lines: readonly TermLine[], bandBps: number): TermProblem[] {
  const out: TermProblem[] = [];
  if (lines.length === 0 || lines.length > MAX_TERM_LINES)
    out.push({ line: null, problem: 'lines' });
  if (!Number.isInteger(bandBps) || bandBps < 0 || bandBps > MAX_BAND_BPS) {
    out.push({ line: null, problem: 'band' });
  }
  const seen = new Set<string>();
  lines.forEach((l, i) => {
    const line = i + 1;
    if (l.label.trim().length < 2 || l.label.length > 80) out.push({ line, problem: 'label' });
    if (!Number.isInteger(l.quantity) || l.quantity < 1) out.push({ line, problem: 'quantity' });
    if (l.basePaise <= 0n) out.push({ line, problem: 'base' });
    if (!/^[A-Z]{3}$/.test(l.unit)) out.push({ line, problem: 'unit' });
    if (seen.has(l.variantId)) out.push({ line, problem: 'repeated' });
    seen.add(l.variantId);
  });
  return out;
}
