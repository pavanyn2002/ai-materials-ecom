// Invoice discounting's settings (docs/design/lender-financing.md §7, TX-05): the switch, off by
// default and set per business with the scope `party:<org id>`, the business's limits, how long a
// consent stands, the least cooling-off a lender's terms may give, and how many writes a person
// may make an hour. Each is the lane's default for the owner to confirm (§10).
import {
  boolean,
  defineSetting,
  int,
  paise,
  type SettingDefinition,
  type SettingsReader,
  type SettingType,
} from '../settings';
import type { DiscountLimits } from './invoice-rules';
import type { MilestoneLimits } from './milestone-rules';

type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  'key' | 'type' | 'unit' | 'default' | 'scopes' | 'label' | 'help'
>;

/** Finance edits them alone, in force once saved; none is shown to the public. */
const setting = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'config:manage',
    public: false,
    group: 'Financing › Invoice discounting',
    ...d,
  });

const PER_BUSINESS = ['default', 'party'] as const;
const GLOBAL = ['default'] as const;

export const INVOICE_DISCOUNTING_ENABLED = setting({
  key: 'financing.invoice_discounting.enabled',
  type: boolean(),
  unit: 'flag',
  default: false,
  scopes: PER_BUSINESS,
  label: 'A supplier may offer its invoices to the lender',
  // Owner to confirm the default.
  help: `Off: nothing is offered or sent; requests already made can still be read, accepted, withdrawn and settled, and consents revoked. On, per business (scope party:<org id>), once a lender is configured. Off until its gate passes.`,
});

export const INVOICE_DISCOUNTING_MIN_INVOICE = setting({
  key: 'financing.invoice_discounting.min_invoice_paise',
  type: paise({ min: 100, max: 100_000_000_00 }),
  unit: 'paise',
  default: 10_000_00,
  scopes: PER_BUSINESS,
  label: 'Least invoice offered',
  // Owner to confirm the default.
  help: `A smaller invoice is not offered to the lender.`,
});

export const INVOICE_DISCOUNTING_MAX_INVOICE = setting({
  key: 'financing.invoice_discounting.max_invoice_paise',
  type: paise({ min: 100, max: 100_000_000_00 }),
  unit: 'paise',
  default: 50_00_000_00,
  scopes: PER_BUSINESS,
  label: 'Most invoice offered',
  // Owner to confirm the default.
  help: `A larger invoice is not offered to the lender.`,
});

export const INVOICE_DISCOUNTING_MAX_OPEN = setting({
  key: 'financing.invoice_discounting.max_open_requests',
  type: int({ min: 1, max: 500 }),
  unit: 'count',
  default: 20,
  scopes: PER_BUSINESS,
  label: 'Requests a business may have open',
  // Owner to confirm the default.
  help: `Asked, offered, accepted or advanced and not yet settled.`,
});

export const INVOICE_DISCOUNTING_MAX_OPEN_PAISE = setting({
  key: 'financing.invoice_discounting.max_open_paise',
  type: paise({ min: 100, max: 1_000_000_000_00 }),
  unit: 'paise',
  default: 1_00_00_000_00,
  scopes: PER_BUSINESS,
  label: 'Most of a business’s invoices open at once',
  // Owner to confirm the default.
  help: `The total of the invoices in its open requests. Never shared with supplier credit's limits.`,
});

export const INVOICE_DISCOUNTING_MIN_DAYS = setting({
  key: 'financing.invoice_discounting.min_days_to_release',
  type: int({ min: 0, max: 60 }),
  unit: 'days',
  default: 1,
  scopes: PER_BUSINESS,
  label: 'Least days before the payout',
  // Owner to confirm the default.
  help: `An invoice whose escrowed payment is paid out sooner is not offered.`,
});

export const INVOICE_DISCOUNTING_CONSENT_DAYS = setting({
  key: 'financing.invoice_discounting.consent_days',
  type: int({ min: 7, max: 730 }),
  unit: 'days',
  default: 180,
  scopes: PER_BUSINESS,
  label: 'How long a consent to share stands',
  // Owner to confirm the default.
  help: `From the day it is given; an owner may revoke it sooner. Counsel to confirm with the consent text.`,
});

export const INVOICE_DISCOUNTING_MIN_COOLING_OFF = setting({
  key: 'financing.invoice_discounting.min_cooling_off_days',
  type: int({ min: 1, max: 30 }),
  unit: 'days',
  default: 1,
  scopes: GLOBAL,
  label: 'Least cooling-off a lender’s terms may give',
  help: 'Terms with a shorter cooling-off (look-up) period are never shown (RBI Digital Lending Directions). Counsel to confirm.',
});

export const INVOICE_DISCOUNTING_WRITES_PER_HOUR = setting({
  key: 'financing.invoice_discounting.writes_per_hour',
  type: int({ min: 5, max: 1_000 }),
  unit: 'count',
  default: 60,
  scopes: GLOBAL,
  label: 'Discounting changes a person may make an hour',
  // Owner to confirm the default.
  help: `Requests, acceptances, withdrawals and revocations.`,
});

/**
 * TP-09 (milestone-discounting.md MD1, U5): a contractor offers a completed, funded milestone to
 * the same lender. Its own switch (a money term: off) and amounts; the open count and total, the
 * days to release, the consent's life and the cooling-off are invoice discounting's (one book).
 */
const milestoneSetting = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'config:manage',
    public: false,
    group: 'Financing › Milestone discounting',
    ...d,
  });

export const MILESTONE_DISCOUNTING_ENABLED = milestoneSetting({
  key: 'financing.milestone_discounting.enabled',
  type: boolean(),
  unit: 'flag',
  default: false,
  scopes: PER_BUSINESS,
  label: 'A contractor may offer a completed milestone to the lender',
  // Owner to confirm the default.
  help: `Off: nothing is offered or sent; requests already made can still be read, accepted, withdrawn and settled, and consents revoked. On, per business (scope party:<org id>), once a lender is configured. A money term: off until the lawyer and CA confirm.`,
});

export const MILESTONE_DISCOUNTING_MIN = milestoneSetting({
  key: 'financing.milestone_discounting.min_milestone_paise',
  type: paise({ min: 100, max: 100_000_000_00 }),
  unit: 'paise',
  default: 10_000_00,
  scopes: PER_BUSINESS,
  label: 'Least milestone offered',
  // Owner to confirm the default.
  help: `A smaller milestone is not offered to the lender.`,
});

export const MILESTONE_DISCOUNTING_MAX = milestoneSetting({
  key: 'financing.milestone_discounting.max_milestone_paise',
  type: paise({ min: 100, max: 100_000_000_00 }),
  unit: 'paise',
  default: 25_00_000_00,
  scopes: PER_BUSINESS,
  label: 'Most milestone offered',
  // Owner to confirm the default.
  help: `A larger milestone is not offered to the lender.`,
});

export const invoiceDiscountingSettings = [
  INVOICE_DISCOUNTING_ENABLED,
  INVOICE_DISCOUNTING_MIN_INVOICE,
  INVOICE_DISCOUNTING_MAX_INVOICE,
  INVOICE_DISCOUNTING_MAX_OPEN,
  INVOICE_DISCOUNTING_MAX_OPEN_PAISE,
  INVOICE_DISCOUNTING_MIN_DAYS,
  INVOICE_DISCOUNTING_CONSENT_DAYS,
  INVOICE_DISCOUNTING_MIN_COOLING_OFF,
  INVOICE_DISCOUNTING_WRITES_PER_HOUR,
  MILESTONE_DISCOUNTING_ENABLED,
  MILESTONE_DISCOUNTING_MIN,
  MILESTONE_DISCOUNTING_MAX,
] as const;

export const businessScope = (orgId: string) => `party:${orgId}`;

/** The business's limits in force at `at` (§7). */
export function discountLimits(settings: SettingsReader, orgId: string, at: Date): DiscountLimits {
  const scope = businessScope(orgId);
  return {
    minInvoicePaise: BigInt(settings.at(INVOICE_DISCOUNTING_MIN_INVOICE, at, scope)),
    maxInvoicePaise: BigInt(settings.at(INVOICE_DISCOUNTING_MAX_INVOICE, at, scope)),
    maxOpenRequests: settings.at(INVOICE_DISCOUNTING_MAX_OPEN, at, scope),
    maxOpenPaise: BigInt(settings.at(INVOICE_DISCOUNTING_MAX_OPEN_PAISE, at, scope)),
    minDaysToRelease: settings.at(INVOICE_DISCOUNTING_MIN_DAYS, at, scope),
  };
}

/** TP-09 (MD3, MD7): the milestone amounts, with invoice discounting's count, total and days. */
export function milestoneLimits(
  settings: SettingsReader,
  orgId: string,
  at: Date,
): MilestoneLimits {
  const scope = businessScope(orgId);
  const shared = discountLimits(settings, orgId, at);
  return {
    minMilestonePaise: BigInt(settings.at(MILESTONE_DISCOUNTING_MIN, at, scope)),
    maxMilestonePaise: BigInt(settings.at(MILESTONE_DISCOUNTING_MAX, at, scope)),
    maxOpenRequests: shared.maxOpenRequests,
    maxOpenPaise: shared.maxOpenPaise,
    minDaysToRelease: shared.minDaysToRelease,
  };
}
