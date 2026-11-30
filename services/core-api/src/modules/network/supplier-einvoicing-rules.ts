// A supplier's e-invoicing (docs/design/seller-invoicing.md §3.1; FG-06). E-invoicing applies to a
// registered person whose aggregate turnover in any financial year since 2017-18 exceeds the
// notified threshold (CGST Rules r.48(4)). The seller declares the band of its highest such turnover;
// the bands' edges are every threshold the law has had, and the threshold setting takes only an
// edge, so a band is always wholly above or below it. Pure.

/** The bands a supplier declares, lowest first: "more than the first figure, up to the second". */
export const TURNOVER_BANDS = [
  'upto_5cr',
  '5cr_to_10cr',
  '10cr_to_20cr',
  '20cr_to_50cr',
  '50cr_to_100cr',
  '100cr_to_500cr',
  'above_500cr',
] as const;
export type TurnoverBand = (typeof TURNOVER_BANDS)[number];

/** ₹1 crore in paise. */
export const CRORE_PAISE = 1_000_000_000;

/** Each band's floor: the turnover it is more than, in paise. */
export const BAND_FLOOR_PAISE: Readonly<Record<TurnoverBand, number>> = {
  upto_5cr: 0,
  '5cr_to_10cr': 5 * CRORE_PAISE,
  '10cr_to_20cr': 10 * CRORE_PAISE,
  '20cr_to_50cr': 20 * CRORE_PAISE,
  '50cr_to_100cr': 50 * CRORE_PAISE,
  '100cr_to_500cr': 100 * CRORE_PAISE,
  above_500cr: 500 * CRORE_PAISE,
};

/**
 * The band edges above nothing: the thresholds `tax.einvoice.supplier_threshold_paise` may hold
 * (Pricing's `SUPPLIER_THRESHOLD_EDGES`, which a test holds equal).
 */
export const THRESHOLD_EDGES_PAISE: readonly number[] = TURNOVER_BANDS.map(
  (b) => BAND_FLOOR_PAISE[b],
).filter((floor) => floor > 0);

/**
 * Whether the supplier's documents to a business buyer need an IRN: declared, and its band wholly
 * above the threshold. Undeclared: no (the banner asks; an IRN for a supplier the IRP has not
 * enabled is refused anyway).
 */
export function einvoicingApplies(band: TurnoverBand | null, thresholdPaise: number): boolean {
  return band !== null && BAND_FLOOR_PAISE[band] >= thresholdPaise;
}
