// Where a quoted rate sits against the market band (docs/design/fair-price-band.md F3, F4): one
// rule for core-api (the customer's comparison) and Pro (the vendor's quote preview), so the two
// never disagree. Pure: integer paise as bigint, both ends of the band inclusive.

export const BAND_POSITIONS = ['below', 'within', 'above'] as const;
export type BandPosition = (typeof BAND_POSITIONS)[number];

/** `below` p25, `above` p75, otherwise `within`; the band's values are the ones shown (rounded). */
export function bandPosition(
  ratePaise: bigint,
  band: { p25Paise: bigint; p75Paise: bigint },
): BandPosition {
  if (ratePaise < band.p25Paise) return 'below';
  if (ratePaise > band.p75Paise) return 'above';
  return 'within';
}
