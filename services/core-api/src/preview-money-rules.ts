// What a preview's open documents share (docs/design/adaptability.md §10.2; R3-37): prices taken
// with and without the drafts at one instant, a document's figures both ways, and an effect over
// documents placed in cities. Pure.
import { pickSamples, type PreviewEffect, type PreviewSample } from './modules/customise';
import { pct, platformFee, type FeeRule } from './modules/pricing';

/** Documents of each kind looked at, newest first; more are counted as `truncated`. */
export const MONEY_EXAMINED = 500;

/** Prices with and without the drafts, at one instant: what each document's figures come from. */
export interface MoneyPricer {
  at: Date;
  /** The commission rate for these scopes (most specific first); null when no rule is in force. */
  commissionBps(scopes: readonly string[], drafts: boolean): bigint | null;
  feeRule(scopes: readonly string[], drafts: boolean): FeeRule | undefined;
  feeGstBps(drafts: boolean): bigint;
  /** What the drafts touch: an effect is left out when nothing it shows can change. */
  commissionChanges: boolean;
  feeChanges: boolean;
}

/** Commission and the GST on it, as a release takes them; null without a rate. */
export function commissionWithGst(
  taxablePaise: bigint,
  bps: bigint | null,
  gstBps: bigint,
): bigint | null {
  if (bps === null) return null;
  const commission = pct(taxablePaise, bps);
  return commission + pct(commission, gstBps);
}

/** A platform fee and its GST on a taxable value, as funding takes them. */
export function feeWithGst(taxablePaise: bigint, rule: FeeRule | undefined, gstBps: bigint) {
  const fee = platformFee(rule, taxablePaise, gstBps);
  return fee.feePaise + fee.feeGstPaise;
}

/** Two figures as a sample shows them: paise as text, and the change. */
export const both = (inForce: bigint | null, withDrafts: bigint | null) => ({
  inForcePaise: inForce?.toString() ?? null,
  withDraftsPaise: withDrafts?.toString() ?? null,
  changePaise: inForce !== null && withDrafts !== null ? (withDrafts - inForce).toString() : null,
});

/** One document as an effect counts it. */
export interface PricedDocument {
  changed: boolean;
  /** No rule is in force for it, with or without the drafts: it cannot be priced. */
  unpriced: boolean;
  sample: PreviewSample;
}

/** An effect over documents in cities, its samples changed first. */
export function documentEffect(
  effect: string,
  label: string,
  rows: readonly PricedDocument[],
  truncated: boolean,
  notes: string[] = [],
): PreviewEffect {
  const changed = rows.filter((r) => r.changed).length;
  const unpriced = rows.filter((r) => r.unpriced).length;
  return {
    effect,
    draft: null,
    label,
    placed: true,
    counts: {
      examined: rows.length,
      changed,
      unchanged: rows.length - changed - unpriced,
      unpriced,
    },
    samples: pickSamples(rows, (r) => r.changed).map((r) => r.sample),
    truncated,
    notes,
  };
}
