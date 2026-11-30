// Network's settings (docs/design/configuration.md §10 S3): background checks' life and limits, the
// size of a vendor's trades, service area and portfolio, the trade tiers' spend window and the KYC
// turnaround the apps promise. Each default is the constant it replaced (C10); the routes' bounds
// stay the hard bounds a setting moves within. Warning reasons stay code: their codes are stored.
import { defineSetting, int } from '../settings';
import { directorySettings } from './directory-settings';
import { idTypeSettings } from './id-types';
import { licenceSettings } from './licence-settings';
import { PINCODES_BOUND, TRADES_BOUND } from './rules';

const limit = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'network:manage',
  scopes: ['default'],
  public: false,
} as const;

const checks = { ...limit, group: 'Network › Background checks', unit: 'days' } as const;

export const CHECK_VALID_DAYS = defineSetting({
  ...checks,
  key: 'network.checks.valid_days',
  type: int({ min: 30, max: 1095 }),
  default: 365,
  label: 'A clear check lasts',
  help: 'Days a clear background check stays valid; a vendor who visits homes needs one in force.',
});

export const CHECK_RECHECK_DAYS = defineSetting({
  ...checks,
  key: 'network.checks.recheck_window_days',
  type: int({ min: 1, max: 180 }),
  default: 30,
  label: 'Recheck from',
  help: 'Days before a valid check ends from which the vendor may start the next one.',
});

export const CHECK_LOST_DAYS = defineSetting({
  ...checks,
  key: 'network.checks.lost_after_days',
  // Read when the sweep runs, so it applies to checks already pending: never shorter than shipped.
  type: int({ min: 30, max: 180 }),
  default: 30,
  label: 'An unanswered check is lost after',
  help: 'Days the provider may take; a check still pending after that is marked lost.',
});

export const CHECKS_PER_YEAR = defineSetting({
  ...checks,
  key: 'network.checks.max_per_year',
  type: int({ min: 1, max: 12 }),
  unit: 'count',
  default: 3,
  label: 'Checks a vendor may start in a year',
  help: 'Checks sent to the provider for one vendor in any twelve months; withdrawing one does not give it back.',
});

export const MAX_TRADES = defineSetting({
  ...limit,
  key: 'network.vendors.max_trades',
  type: int({ min: 1, max: TRADES_BOUND }),
  unit: 'count',
  default: TRADES_BOUND,
  group: 'Network › Vendors',
  label: 'Trades a vendor may offer',
  help: 'The most trades on one vendor’s application.',
});

export const MAX_SERVICE_PINCODES = defineSetting({
  ...limit,
  key: 'network.vendors.max_service_pincodes',
  type: int({ min: 1, max: PINCODES_BOUND }),
  unit: 'count',
  default: PINCODES_BOUND,
  group: 'Network › Vendors',
  label: 'PIN codes in a service area',
  help: 'The most PIN codes a vendor may serve.',
});

export const MAX_PORTFOLIO = defineSetting({
  ...limit,
  key: 'network.profiles.max_portfolio',
  type: int({ min: 1, max: 100 }),
  unit: 'count',
  default: 24,
  group: 'Network › Profiles',
  label: 'Photos in a portfolio',
  help: 'The most photos on a vendor’s public portfolio.',
});

/**
 * A promise only: the apps' "reviewed within two working days" (web's trade account, Seller Hub's
 * and Pro's verification pages read it from the public settings). Nothing enforces it.
 */
export const KYC_TURNAROUND = defineSetting({
  ...limit,
  key: 'network.kyc.turnaround_working_days',
  type: int({ min: 1, max: 30 }),
  unit: 'days',
  default: 2,
  public: true,
  group: 'Network › Verification',
  label: 'Applications reviewed within',
  help: 'Working days the apps promise for a vendor’s, seller’s or trade buyer’s verification.',
});

/** Trade tiers by volume (trade-accounts.md): the spend that counts, dated as a price term. */
export const SPEND_WINDOW_DAYS = defineSetting({
  kind: 'commercial',
  timing: 'dated',
  approval: 'two',
  edit: 'pricing:manage',
  scopes: ['default'],
  public: false,
  key: 'pricing.trade.volume_window_days',
  type: int({ min: 7, max: 365 }),
  unit: 'days',
  default: 90,
  group: 'Pricing › Trade tiers',
  label: 'Spend counted for a tier',
  help: 'Days of a trade account’s spend that decide its volume tier.',
});

/** A vendor's crew roster (crew-attendance.md §7). */
export const CREW_MAX_ACTIVE = defineSetting({
  ...limit,
  key: 'network.crew.max_active',
  type: int({ min: 1, max: 1000 }),
  unit: 'count',
  default: 200,
  group: 'Network › Crew',
  label: 'Crew on a roster',
  help: 'Most active crew members one business keeps; archived ones do not count.',
});

/** FG-13 (buyer-extras.md DL8): how long after issue a brand's letter may run. */
export const BRAND_LETTER_MAX_MONTHS = defineSetting({
  ...limit,
  key: 'network.brand_letters.max_months',
  type: int({ min: 1, max: 120 }),
  unit: 'count',
  default: 36,
  group: 'Network › Brand letters',
  label: 'Months a brand’s letter may run',
  help: 'Months after its issue a brand-authorisation letter a seller uploads may stay in force; a longer letter is refused.',
});

export const networkSettings = [
  CHECK_VALID_DAYS,
  CHECK_RECHECK_DAYS,
  CHECK_LOST_DAYS,
  CHECKS_PER_YEAR,
  MAX_TRADES,
  MAX_SERVICE_PINCODES,
  MAX_PORTFOLIO,
  KYC_TURNAROUND,
  SPEND_WINDOW_DAYS,
  CREW_MAX_ACTIVE,
  // TC-04 (network.md I1a): the IDs a background check takes; never a full Aadhaar number.
  ...idTypeSettings,
  // TC-06 (service-licences.md SL2): the licences each service line requires of its vendors.
  ...licenceSettings,
  // TV-04 (public-directory.md §8): the public directory.
  ...directorySettings,
  // FG-13 (buyer-extras.md §7): brand-authorisation letters.
  BRAND_LETTER_MAX_MONTHS,
] as const;
