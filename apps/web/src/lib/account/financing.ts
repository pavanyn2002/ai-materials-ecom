// Project financing in the customer area (docs/design/financing.md §5, compliance note §2.9): the
// amount typed in rupees, the application's state in words, and the lender's key fact statement
// as rows to read before accepting. The loan is the lender's: these words never call it ours.
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { libAccountFinancing } from '../../i18n/messages/lib-account-financing';
import { rupees } from './format';

const t = (locale: Locale) => translator(locale, libAccountFinancing);

/** "1,50,000" or "₹1,50,000.50" typed as rupees, to whole paise; null when it is not an amount. */
export function rupeesToPaise(value: unknown): bigint | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[₹,\s]/g, '');
  const match = /^(\d{1,11})(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) return null;
  const paise = BigInt(match[1]!) * 100n + BigInt((match[2] ?? '').padEnd(2, '0') || '0');
  return paise > 0n ? paise : null;
}

/** The months a loan may run, as core-api's financing view says (`financing.tenure.*`). */
export interface TenureRange {
  min: number;
  max: number;
}

/**
 * The months typed, as a whole number within the range in force; null when it is not. Without a
 * range (core-api did not answer) any whole number of months passes and core-api decides.
 */
export function tenureMonthsIn(value: unknown, range: TenureRange | null): number | null {
  if (typeof value !== 'string' || !/^\d{1,4}$/.test(value.trim())) return null;
  const months = Number(value.trim());
  if (months < 1) return null;
  if (range && (months < range.min || months > range.max)) return null;
  return months;
}

/** The lender's own journey, only as an https link (never `javascript:` or the like). */
export function lenderUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** A financing application's state in words; undefined for a state we do not know. */
export function applicationStatusText(status: string, locale: Locale): string | undefined {
  const key = `app.${status}`;
  return hasKey(libAccountFinancing, key) ? t(locale)(key) : undefined;
}

/** A lender's payment of a milestone in words; undefined for a state we do not know. */
export function disbursalStatusText(status: string, locale: Locale): string | undefined {
  const key = `disbursal.${status}`;
  return hasKey(libAccountFinancing, key) ? t(locale)(key) : undefined;
}

export interface Kfs {
  lender: string;
  sanctionedPaise: string;
  tenureMonths: number;
  annualRateBps: number;
  aprBps: number;
  instalmentPaise: string;
  processingFeePaise: string;
  processingFeeGstPaise: string;
  totalRepayablePaise: string;
  coolingOffDays: number;
  grievanceOfficer: string;
}

/** Basis points as "13.5%". */
export function percentText(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const part = bps % 100;
  return part === 0 ? `${whole}%` : `${whole}.${String(part).padStart(2, '0').replace(/0$/, '')}%`;
}

/** The key fact statement as label and value, in the order the Directions lay it out. */
export function kfsRows(kfs: Kfs, locale: Locale): { label: string; value: string }[] {
  const say = t(locale);
  return [
    { label: say('kfsLender'), value: kfs.lender },
    { label: say('kfsLoanAmount'), value: rupees(kfs.sanctionedPaise) },
    { label: say('kfsTerm'), value: say('kfsTermValue', { months: kfs.tenureMonths }) },
    {
      label: say('kfsInterest'),
      value: say('kfsRateValue', { rate: percentText(kfs.annualRateBps) }),
    },
    { label: say('kfsApr'), value: percentText(kfs.aprBps) },
    { label: say('kfsInstalment'), value: rupees(kfs.instalmentPaise) },
    {
      label: say('kfsProcessingFee'),
      value: say('kfsFeeValue', {
        fee: rupees(kfs.processingFeePaise),
        gst: rupees(kfs.processingFeeGstPaise),
      }),
    },
    { label: say('kfsTotalRepay'), value: rupees(kfs.totalRepayablePaise) },
    {
      label: say('kfsCoolingOff'),
      value: say('kfsCoolingOffValue', { days: kfs.coolingOffDays }),
    },
    { label: say('kfsGrievances'), value: kfs.grievanceOfficer },
  ];
}

/** Milestones whose money is on its way in, held or on its way out: one at a time (M2). */
const IN_MONEY = new Set(['funding', 'funded', 'completed', 'approved', 'issue', 'settling']);

/**
 * The milestone a lender can pay next: the first not yet paid, when none is in money and the loan
 * covers it.
 */
export function nextForLender(
  milestones: readonly { id: string; title: string; status: string; amountPaise: string }[],
  leftToUsePaise: bigint,
): { id: string; title: string; amountPaise: string } | null {
  if (milestones.some((m) => IN_MONEY.has(m.status))) return null;
  const next = milestones.find((m) => m.status === 'pending');
  if (!next) return null;
  return BigInt(next.amountPaise) <= leftToUsePaise ? next : null;
}
