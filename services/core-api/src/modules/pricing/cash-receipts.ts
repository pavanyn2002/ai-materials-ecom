// Cash received from one person (TC-02; Income-tax Act 2025 s.186, the 1961 Act's s.269ST): nobody
// may receive ₹2 lakh or more in cash from a person in a day, for one transaction, or for the
// transactions of one event or occasion. The platform itself takes no cash: customers pay through
// Payments' checkout, a virtual account for a bank transfer or the escrow bank, never in cash. What
// it records is cash a business took itself and enters by hand (an offline receipt, such as a
// vendor's receipt in the toolkit, K8): every such entry passes `assertCashReceiptAllowed` with the
// cash that person already paid, and one that would reach the limit is refused. Whether the guard
// applies, the limit, which of the three it checks and the section named are statutory settings,
// dated and two-person like every tax key, the shipped values for the CA to confirm.
import { AppError } from '@platform/kernel';
import {
  boolean,
  defineSetting,
  enumOf,
  listOf,
  paise,
  text,
  type SettingsReader,
} from '../settings';

/** What the limit is counted over (s.186 (a), (b) and (c); the 1961 Act's s.269ST). */
export const CASH_SCOPES = ['day', 'transaction', 'event'] as const;
export type CashScope = (typeof CASH_SCOPES)[number];

const statutory = {
  kind: 'statutory',
  timing: 'dated',
  approval: 'two',
  edit: 'config:tax:manage',
  scopes: ['default'],
  public: true,
  group: 'Tax and invoices › Cash receipts',
} as const;

export const CASH_RECEIPTS_ENABLED = defineSetting({
  ...statutory,
  key: 'tax.cash_receipts.enabled',
  type: boolean(),
  unit: 'flag',
  default: true,
  label: 'Refuse cash at the limit',
  help: 'On: a cash receipt entered by hand that would reach the limit from one person is refused (Income-tax Act 2025 s.186, the 1961 Act’s s.269ST). Off: cash is recorded whatever its amount. CA to confirm.',
});

export const CASH_RECEIPTS_LIMIT = defineSetting({
  ...statutory,
  key: 'tax.cash_receipts.limit_paise',
  type: paise({ min: 1, max: 1_000_000_000_000 }),
  unit: 'paise',
  default: 20_000_000,
  label: 'Cash limit',
  help: 'Cash from one person reaching this is refused: ₹2,00,000 (Income-tax Act 2025 s.186; the 1961 Act’s s.269ST). CA to confirm.',
});

export const CASH_RECEIPTS_SCOPES = defineSetting({
  ...statutory,
  key: 'tax.cash_receipts.scopes',
  type: listOf(enumOf(CASH_SCOPES), CASH_SCOPES.length),
  unit: 'choice',
  default: [...CASH_SCOPES],
  label: 'Cash counted per',
  help: 'day: a person’s cash on one day; transaction: the cash for one transaction (an invoice, its instalments together); event: the cash for one event or occasion. All three as shipped. CA to confirm.',
});

export const CASH_RECEIPTS_SECTION = defineSetting({
  ...statutory,
  key: 'tax.cash_receipts.section_label',
  type: text(40),
  unit: 'text',
  default: 's.186 (ex 269ST)',
  label: 'Cash section shown',
  help: 'How a refusal and the pages name the provision: s.186 of the Income-tax Act 2025 (the 1961 Act’s 269ST, which a dated row can name again). CA to confirm.',
});

export const cashReceiptSettings = [
  CASH_RECEIPTS_ENABLED,
  CASH_RECEIPTS_LIMIT,
  CASH_RECEIPTS_SCOPES,
  CASH_RECEIPTS_SECTION,
] as const;

export interface CashReceiptRule {
  enabled: boolean;
  limitPaise: bigint;
  scopes: readonly CashScope[];
  section: string;
}

/** The cash a receipt adds to, each total excluding the receipt itself. */
export interface CashSoFar {
  /** The receipt's own amount. */
  amountPaise: bigint;
  /** Cash already received from the same person on the same day (IST). */
  sameDayPaise: bigint;
  /** Cash already received for the same transaction (its earlier instalments). */
  sameTransactionPaise: bigint;
  /** Cash already received from the person for the same event or occasion. */
  sameEventPaise: bigint;
}

/** The rule in force at `at`; SETTING_MISSING when a key has no row then (C6). */
export function cashReceiptRuleAt(settings: SettingsReader, at: Date): CashReceiptRule {
  return {
    enabled: settings.at(CASH_RECEIPTS_ENABLED, at),
    limitPaise: BigInt(settings.at(CASH_RECEIPTS_LIMIT, at)),
    scopes: settings.at(CASH_RECEIPTS_SCOPES, at),
    section: settings.at(CASH_RECEIPTS_SECTION, at),
  };
}

/**
 * The first scope (in CASH_SCOPES order) in which the receipt would bring the cash to the limit or
 * past it ("two lakh rupees or more"); null when it may be recorded, or when the guard is off.
 */
export function cashLimitReached(rule: CashReceiptRule, cash: CashSoFar): CashScope | null {
  if (!rule.enabled) return null;
  const total: Record<CashScope, bigint> = {
    day: cash.sameDayPaise + cash.amountPaise,
    transaction: cash.sameTransactionPaise + cash.amountPaise,
    event: cash.sameEventPaise + cash.amountPaise,
  };
  return CASH_SCOPES.find((s) => rule.scopes.includes(s) && total[s] >= rule.limitPaise) ?? null;
}

const RUPEES = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const rupees = (amount: bigint) => `₹${RUPEES.format(Number(amount) / 100)}`;
const IN_WORDS: Record<CashScope, string> = {
  day: 'from one person in a day',
  transaction: 'for one transaction',
  event: 'for one event or occasion',
};

/**
 * The offline-receipt check every hand-entered cash receipt passes (TC-02): CASH_RECEIPT_LIMIT
 * (422) naming the scope, the limit and the section when the receipt would reach the limit.
 */
export function assertCashReceiptAllowed(
  settings: SettingsReader,
  at: Date,
  cash: CashSoFar,
): void {
  const rule = cashReceiptRuleAt(settings, at);
  const scope = cashLimitReached(rule, cash);
  if (!scope) return;
  throw new AppError(
    'CASH_RECEIPT_LIMIT',
    422,
    `Cash of ${rupees(rule.limitPaise)} or more ${IN_WORDS[scope]} cannot be taken (${rule.section}); take it by bank transfer, UPI or an account-payee cheque.`,
    { scope, limitPaise: rule.limitPaise.toString(), section: rule.section },
  );
}
