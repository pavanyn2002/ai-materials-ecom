// Trade credit in the customer area (docs/design/trade-credit.md §5, compliance note §2.9): the
// line's state in words, the lender's key fact statement for a credit line, its own figures and
// statements as rows, and whether a checkout can be paid with it. The line is the lender's: these
// words never call it ours, and every amount owed is the lender's figure.
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { libAccountFinancing } from '../../i18n/messages/lib-account-financing';
import { applicationStatusText, percentText, type Kfs } from './financing';
import { rupees } from './format';

const t = (locale: Locale) => translator(locale, libAccountFinancing);

/** The checkout's choice that has the business's lender pay the order (TC3). */
export const TRADE_CREDIT_CHOICE = 'trade_credit';

/** A credit line application's state in words; undefined for a state we do not know. */
export function creditApplicationStatusText(status: string, locale: Locale): string | undefined {
  return status === 'accepted'
    ? t(locale)('creditAccepted')
    : applicationStatusText(status, locale);
}

/** A lender's payment of an order in words; undefined for a state we do not know. */
export function drawdownStatusText(status: string, locale: Locale): string | undefined {
  const key = `drawdown.${status}`;
  return hasKey(libAccountFinancing, key) ? t(locale)(key) : undefined;
}

/** A credit line's key facts: the KFS with its interest-free days, in the Directions' order. */
export function creditKfsRows(
  kfs: Kfs & { interestFreeDays?: number | undefined },
  locale: Locale,
): { label: string; value: string }[] {
  const say = t(locale);
  return [
    { label: say('kfsLender'), value: kfs.lender },
    { label: say('creditLimit'), value: rupees(kfs.sanctionedPaise) },
    { label: say('kfsTerm'), value: say('creditTermValue', { months: kfs.tenureMonths }) },
    ...(kfs.interestFreeDays !== undefined
      ? [
          {
            label: say('creditInterestFree'),
            value: say('creditInterestFreeValue', { days: kfs.interestFreeDays }),
          },
        ]
      : []),
    {
      label: say('creditInterestAfter'),
      value: say('kfsRateValue', { rate: percentText(kfs.annualRateBps) }),
    },
    { label: say('kfsApr'), value: percentText(kfs.aprBps) },
    { label: say('creditInstalment'), value: rupees(kfs.instalmentPaise) },
    {
      label: say('kfsProcessingFee'),
      value: say('kfsFeeValue', {
        fee: rupees(kfs.processingFeePaise),
        gst: rupees(kfs.processingFeeGstPaise),
      }),
    },
    { label: say('creditTotal'), value: rupees(kfs.totalRepayablePaise) },
    {
      label: say('kfsCoolingOff'),
      value: say('kfsCoolingOffValue', { days: kfs.coolingOffDays }),
    },
    { label: say('kfsGrievances'), value: kfs.grievanceOfficer },
  ];
}

export interface CreditLineView {
  limitPaise: string;
  outstandingPaise: string;
  availablePaise: string;
  onTheWayPaise: string;
  leftToUsePaise: string;
  nextDue: { amountPaise: string; dueOn: string } | null;
}

/** The lender's figures for the line as label and value; what is on its way is said apart. */
export function lineRows(line: CreditLineView, locale: Locale): { label: string; value: string }[] {
  const say = t(locale);
  return [
    { label: say('lineLimit'), value: rupees(line.limitPaise) },
    { label: say('lineOwe'), value: rupees(line.outstandingPaise) },
    ...(BigInt(line.onTheWayPaise) > 0n
      ? [{ label: say('lineOnTheWay'), value: rupees(line.onTheWayPaise) }]
      : []),
    { label: say('lineLeft'), value: rupees(line.leftToUsePaise) },
    ...(line.nextDue
      ? [
          {
            label: say('lineNextDue'),
            value: say('lineNextDueValue', {
              amount: rupees(line.nextDue.amountPaise),
              date: dayText(line.nextDue.dueOn),
            }),
          },
        ]
      : []),
  ];
}

// i18n-ignore: month abbreviations of a date, which reads the same in every language (U7)
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/** A lender's YYYY-MM-DD date as "16 Nov 2026"; anything else as given. */
export function dayText(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const month = match ? MONTHS[Number(match[2]) - 1] : undefined;
  if (!match || !month) return value;
  return `${Number(match[3])} ${month} ${match[1]}`;
}

/** The cart's trade credit, as `GET /v1/cart/trade-credit` answers it. */
export interface CartCredit {
  status: 'no_business' | 'not_owner' | 'none' | 'unavailable' | 'ready';
  lender: string | null;
  availablePaise: string | null;
}

/**
 * Whether the checkout offers paying with trade credit: a line ready that covers what the order
 * costs. A line too small is said so; one that cannot be read is not offered.
 */
export function creditChoice(
  credit: CartCredit | null | undefined,
  payPaise: string | null | undefined,
): { kind: 'offer' | 'short'; lender: string; availablePaise: string } | null {
  if (!credit || credit.status !== 'ready' || !credit.lender || !credit.availablePaise) return null;
  if (!payPaise) return null;
  const kind = BigInt(credit.availablePaise) >= BigInt(payPaise) ? 'offer' : 'short';
  return { kind, lender: credit.lender, availablePaise: credit.availablePaise };
}
