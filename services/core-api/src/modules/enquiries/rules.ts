// Enquiry rules (docs/design/adaptability.md §5.2, D-ADAPT-8; R3-22): the fixed enquiry machine, a
// booking's money states, the amount a booking takes, the refund a cancellation earns by the
// line's rule, and the GST-inclusive split a release is priced from. Pure, so tested without a
// database. Money itself never moves here: Payments' holds, links, releases and refunds move it.
import { ENQUIRY_STATES } from '@platform/contracts';
import { stateMachine } from '@platform/kernel';

export { ENQUIRY_STATES };
export type EnquiryStatus = (typeof ENQUIRY_STATES)[number];

/**
 * §5.2: `new → contacted → visit_scheduled → visited → booking_requested → booked → closed`, with
 * `lost` and `cancelled` from any open state. A visit may be booked straight from `new`, a booking
 * asked for without a visit (an event venue), another visit booked after one, and a lapsed payment
 * takes the enquiry back to where it was asked from. A booked enquiry is closed or cancelled
 * (with the line's refund), never lost.
 */
export const ENQUIRY = stateMachine<EnquiryStatus>('enquiry', {
  new: ['contacted', 'visit_scheduled', 'booking_requested', 'lost', 'cancelled'],
  contacted: ['visit_scheduled', 'booking_requested', 'lost', 'cancelled'],
  visit_scheduled: ['visited', 'contacted', 'lost', 'cancelled'],
  visited: ['visit_scheduled', 'booking_requested', 'lost', 'cancelled'],
  booking_requested: ['booked', 'new', 'contacted', 'visited', 'lost', 'cancelled'],
  booked: ['closed', 'cancelled'],
  closed: [],
  lost: [],
  cancelled: [],
});

export const CLOSED_STATES: readonly EnquiryStatus[] = ['closed', 'lost', 'cancelled'];
export const isOpen = (status: EnquiryStatus): boolean => !CLOSED_STATES.includes(status);
/** Where a booking may be asked for from. */
export const BOOKABLE_FROM: readonly EnquiryStatus[] = ['new', 'contacted', 'visited'];
/** Where a visit may be booked from (and moved, while one is scheduled). */
export const VISIT_FROM: readonly EnquiryStatus[] = [
  'new',
  'contacted',
  'visited',
  'visit_scheduled',
];

/** The three money modes (D-ADAPT-8). */
export const MONEY_MODES = ['none', 'partner_link', 'hold'] as const;
export type MoneyMode = (typeof MONEY_MODES)[number];
export const AMOUNT_RULES = ['fixed', 'offering_price', 'entered'] as const;
export type AmountRule = (typeof AMOUNT_RULES)[number];

/**
 * A booking's money: `recorded` (mode `none`: nothing moves), `opening` (asked of Payments, not yet
 * answered), `awaiting_payment` (an intent or a link is out), `held` (Payments holds it; released
 * once `release_after` passes), `refund_due` → `refunding` (by the cancellation rule), `released`
 * and `refunded` (done), `void` (lapsed or given up before any money came).
 */
export const BOOKING_STATUSES = [
  'recorded',
  'opening',
  'awaiting_payment',
  'held',
  'refund_due',
  'refunding',
  'released',
  'refunded',
  'void',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];
/**
 * A booking still in play: one per enquiry at a time, exactly the states `enquiry_bookings_live_uq`
 * holds unique. A refund under way is not in play: a payment that came after its booking was given
 * up is refunded while a new booking may be open, and the enquiry's moves act on the new one.
 */
export const LIVE_BOOKINGS: readonly BookingStatus[] = [
  'recorded',
  'opening',
  'awaiting_payment',
  'held',
];

/** Who acts on an enquiry, by kind. */
export type EnquiryParty = 'customer' | 'partner' | 'staff' | 'system';

/** A problem a rule refuses with: the code and words a route answers. */
export interface Refusal {
  code: string;
  message: string;
}

const PROPERTY_MONEY: Refusal = {
  code: 'ENQUIRY_MONEY_MODE_REFUSED',
  message:
    'A property sale takes no money here: booking money belongs to the developer’s RERA account.',
};

/**
 * D40, §5.2: a property sale line records its booking only. Any money mode is refused for it, and
 * an amount sent for it too; `hold` is what the design names, `partner_link` would take the
 * buyer's money all the same.
 */
export function moneyRefusal(line: { propertySale: boolean; money: MoneyMode }): Refusal | null {
  return line.propertySale && line.money !== 'none' ? PROPERTY_MONEY : null;
}

/** The amount a booking takes by the line's rule; mode `none` takes none (null). */
export function bookingAmount(input: {
  propertySale: boolean;
  money: MoneyMode;
  rule: AmountRule;
  fixedPaise: number | null;
  offeringPricePaise: bigint | null;
  enteredPaise: bigint | null;
}): { ok: true; amountPaise: bigint | null } | { ok: false; refusal: Refusal } {
  const refused = moneyRefusal(input);
  if (refused) return { ok: false, refusal: refused };
  if (input.money === 'none') {
    if (input.enteredPaise !== null) {
      const refusal = input.propertySale
        ? PROPERTY_MONEY
        : { code: 'ENQUIRY_AMOUNT_REFUSED', message: 'This line’s bookings take no money.' };
      return { ok: false, refusal };
    }
    return { ok: true, amountPaise: null };
  }
  const amount =
    input.rule === 'fixed'
      ? input.fixedPaise === null
        ? null
        : BigInt(input.fixedPaise)
      : input.rule === 'offering_price'
        ? input.offeringPricePaise
        : input.enteredPaise;
  if (input.rule !== 'entered' && input.enteredPaise !== null) {
    const message = 'This line sets the booking’s amount itself.';
    return { ok: false, refusal: { code: 'ENQUIRY_AMOUNT_REFUSED', message } };
  }
  if (amount === null || amount <= 0n) {
    const message =
      input.rule === 'entered'
        ? 'Enter the booking’s amount.'
        : input.rule === 'offering_price'
          ? 'This offering has no price to book at.'
          : 'This line has no booking amount.';
    return { ok: false, refusal: { code: 'ENQUIRY_AMOUNT_REQUIRED', message } };
  }
  return { ok: true, amountPaise: amount };
}

/** A line's cancellation rule (§5.2): free until this many hours before the event, then this share. */
export interface CancellationRule {
  freeUntilHours: number;
  refundBps: number;
}

const HOUR = 3_600_000;
/** A booking's date is at most a year (and a day) ahead (R3-11 ENQ-1). */
export const MAX_EVENT_AHEAD_HOURS = 366 * 24;

/**
 * Why a booking's date is refused (R3-11 ENQ-1), or null. Only the partner or Ops date a booking
 * (the customer accepts the date by paying); the date is still to come, at most a year ahead, and,
 * when the booking takes money, at least the line's free window ahead: whoever pays can still
 * cancel for a full refund, so a date set the day before cannot keep the money from the start.
 */
export function eventRefusal(input: {
  eventAt: Date;
  now: Date;
  takesMoney: boolean;
  freeUntilHours: number;
}): Refusal | null {
  const ahead = input.eventAt.getTime() - input.now.getTime();
  if (ahead <= 0) return { code: 'EVENT_DATE_INVALID', message: 'Choose a date still to come.' };
  if (ahead > MAX_EVENT_AHEAD_HOURS * HOUR) {
    return { code: 'ENQUIRY_EVENT_TOO_FAR', message: 'Choose a date within a year from now.' };
  }
  if (input.takesMoney && ahead < input.freeUntilHours * HOUR) {
    return {
      code: 'ENQUIRY_EVENT_TOO_SOON',
      message: `A booking that takes money is dated at least ${input.freeUntilHours} hours ahead, so it can still be cancelled in full once paid.`,
    };
  }
  return null;
}

/**
 * Why the customer may not cancel a booking holding money (R3-11 ENQ-2), or null: once its date
 * has come the event is theirs to have had, and the line's refund no longer applies. The partner
 * and Ops may still cancel (a refund in full), until its release is due.
 */
export function customerCancelRefusal(input: {
  by: EnquiryParty;
  eventAt: Date | null;
  now: Date;
}): Refusal | null {
  if (input.by !== 'customer' || input.eventAt === null || input.eventAt > input.now) return null;
  return {
    code: 'ENQUIRY_EVENT_PASSED',
    message: 'The booking’s date has passed, so it can no longer be cancelled.',
  };
}

/**
 * What a cancellation refunds, by the rule pinned on the booking: everything when the partner or
 * Ops cancel (the customer is not at fault), when the booking has no event date to measure from,
 * or when it is cancelled at least `freeUntilHours` before the event; else `refundBps` of it,
 * rounded down to the paisa (the partner keeps the rest). A customer's cancellation once the date
 * has come is refused before this (`customerCancelRefusal`).
 */
export function refundFor(input: {
  amountPaise: bigint;
  eventAt: Date | null;
  cancelledAt: Date;
  by: EnquiryParty;
  rule: CancellationRule;
}): bigint {
  if (input.by !== 'customer' || input.eventAt === null) return input.amountPaise;
  const before = input.eventAt.getTime() - input.cancelledAt.getTime();
  if (before >= input.rule.freeUntilHours * HOUR) return input.amountPaise;
  return (input.amountPaise * BigInt(input.rule.refundBps)) / 10_000n;
}

/**
 * When a held booking is released (§5.2): `releaseAfterHours` after its event, or after the money
 * came when it has no event date; closing the enquiry releases it at once.
 */
export const releaseAfterOf = (input: {
  eventAt: Date | null;
  heldAt: Date;
  releaseAfterHours: number;
}): Date => new Date((input.eventAt ?? input.heldAt).getTime() + input.releaseAfterHours * HOUR);

/**
 * A GST-inclusive amount split into its taxable value and GST at `rateBps`, half-up to the paisa
 * on the taxable value; the two add up to the amount exactly.
 */
export function inclusiveSplit(
  amountPaise: bigint,
  rateBps: number,
): { taxablePaise: bigint; gstPaise: bigint } {
  if (amountPaise <= 0n) throw new RangeError('an amount to split is positive');
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > 10_000) {
    throw new RangeError('a GST rate is 0 to 10,000 basis points');
  }
  const denominator = 10_000n + BigInt(rateBps);
  const taxable = (amountPaise * 20_000n + denominator) / (2n * denominator);
  return { taxablePaise: taxable, gstPaise: amountPaise - taxable };
}

/** The enquiry's state a booking returns to when its payment lapses or is given up. */
export const returnState = (from: EnquiryStatus): EnquiryStatus =>
  BOOKABLE_FROM.includes(from) ? from : 'contacted';
