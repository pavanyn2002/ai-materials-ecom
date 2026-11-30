// The listing checks' thresholds (docs/design/listing-extraction.md §6, Q6), as settings Ops tune
// without a release. Each is read when a check runs, so a change applies to the next save.
import { boolean, defineSetting, int } from '../settings';

const CHECK = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'catalogue:manage',
  scopes: ['default'],
  public: false,
  group: 'Catalogue › Listing checks',
} as const;

export const PRICE_RATIO = defineSetting({
  ...CHECK,
  key: 'listings.price_check.ratio',
  type: int({ min: 2, max: 10 }),
  unit: 'count',
  default: 3,
  label: 'Flag a price this many times the median',
  help: 'An offer at or above this many times the median of similar offers, or at or below the median divided by it, is flagged for Ops.',
});

export const PRICE_MIN_SELLERS = defineSetting({
  ...CHECK,
  key: 'listings.price_check.min_sellers',
  type: int({ min: 1, max: 20 }),
  unit: 'count',
  default: 3,
  label: 'Other sellers a price is compared with, at least',
  help: 'Below this many other sellers with a similar offer, a price is not checked.',
});

export const PHOTO_MIN_SHORT_SIDE = defineSetting({
  ...CHECK,
  key: 'listings.photo_check.min_short_side_px',
  type: int({ min: 200, max: 2000 }),
  unit: 'count',
  default: 600,
  label: 'A product photo’s shorter side, at least (pixels)',
  help: 'A seller’s product photo smaller than this is flagged as low resolution.',
});

export const PHOTO_MIN_SHARPNESS = defineSetting({
  ...CHECK,
  key: 'listings.photo_check.min_sharpness',
  type: int({ min: 0, max: 500 }),
  unit: 'count',
  default: 40,
  label: 'A product photo’s sharpness, at least',
  help: 'The variance of the photo’s edges at 512 px wide; a blurred photo scores near 0, a crisp one in the hundreds.',
});

/** TD-20 (grounded-assistance.md §3.3): the catalogue draft's own switch for its evidence rule. */
export const EXTRACTION_REQUIRE_EVIDENCE = defineSetting({
  ...CHECK,
  key: 'listings.extraction.require_evidence',
  type: boolean(),
  unit: 'flag',
  default: true,
  label: 'Leave a drafted attribute blank without its evidence',
  // Owner to confirm the default.
  help: 'On: a value the AI gives without the words it read it from in the seller’s material is listed as not used and never offered as a value. Off: such a value is offered like the others.',
});

export const listingSettings = [
  PRICE_RATIO,
  PRICE_MIN_SELLERS,
  PHOTO_MIN_SHORT_SIDE,
  PHOTO_MIN_SHARPNESS,
  EXTRACTION_REQUIRE_EVIDENCE,
] as const;
