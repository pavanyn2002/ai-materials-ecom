// Logistics rules (docs/design/logistics.md §1–§3): the shipment's states, working days and the
// delivery promise, freight, parcels and their chargeable weight, and how a carrier event is
// decided. Pure, so tested without a database.
import { AppError, stateMachine } from '@platform/kernel';
import { pct } from '../pricing';

export const SHIPMENT_STATUSES = [
  'quoted',
  'booked',
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'delivered',
  'failed',
  'cancelled',
  'returned',
] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

/** §3. A webhook may be lost, so a carrier's later states are reachable directly. */
export const SHIPMENT = stateMachine<ShipmentStatus>('shipment', {
  quoted: ['booked', 'cancelled'],
  booked: ['picked_up', 'in_transit', 'out_for_delivery', 'delivered', 'failed', 'cancelled'],
  picked_up: ['in_transit', 'out_for_delivery', 'delivered', 'failed', 'returned'],
  in_transit: ['out_for_delivery', 'delivered', 'failed', 'returned'],
  out_for_delivery: ['in_transit', 'delivered', 'failed', 'returned'],
  failed: ['in_transit', 'out_for_delivery', 'delivered', 'returned'],
  delivered: [],
  cancelled: [],
  returned: [],
});

export const TERMINAL: readonly ShipmentStatus[] = ['delivered', 'cancelled', 'returned'];
/** With the carrier and not finished: what the poll asks about. */
export const CARRIED: readonly ShipmentStatus[] = [
  'booked',
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'failed',
];

/** What a carrier reports; anything it says that is not a state is a note on the timeline. */
export const CARRIER_STATUSES = [
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'delivered',
  'failed',
  'returned',
  'info',
] as const;
export type CarrierStatus = (typeof CARRIER_STATUSES)[number];
export const EVENT_OUTCOMES = ['applied', 'stale', 'ignored', 'pending'] as const;
export type EventOutcome = (typeof EVENT_OUTCOMES)[number];

/**
 * What a shipment carries for Commerce: a project's or a marketplace order's goods, a return's
 * pickup from the site back to the seller, or its replacement (marketplace-orders.md §6).
 */
export const REFERENCE_KINDS = [
  'materials_order',
  'seller_order',
  'seller_order_return',
  'seller_order_replacement',
] as const;
export type ReferenceKind = (typeof REFERENCE_KINDS)[number];

export const PINCODE = /^[1-9]\d{5}$/;
/** Q4: until R1-12's offers carry their own. */
export const DEFAULT_LEAD_DAYS = 1;
/**
 * The most dispatch days a consignment may wait: the database's bound on an offer's lead days
 * (adaptability.md §7, R3-31). Commerce's `commerce.offers.max_lead_days` keeps offers within
 * the company's limit; Logistics only refuses what no offer could hold.
 */
export const MAX_LEAD_DAYS = 365;
export const MAX_TRANSIT_DAYS = 30;
export const MAX_ITEMS = 50;
/** The public quote asks the carrier once per seller. */
export const MAX_QUOTE_SELLERS = 10;
/**
 * Units on one item of the public quote: anyone may ask it, and no setting stands behind it, so
 * it keeps the bound it had before R3-31 rather than the database's ceiling below.
 */
export const MAX_QUOTE_QUANTITY = 100_000;
/**
 * Units on one item: the database's bound on a line's quantity (R3-31); Commerce's
 * `commerce.line.max_quantity` keeps carts and orders within the company's limit.
 */
export const MAX_QUANTITY = 10_000_000;
/** Volumetric weight: L × W × H in cm³ / 5000 is kilograms, so mm³ / 5000 is grams. */
export const VOLUMETRIC_DIVISOR = 5000;
export const WEIGHT_SLAB_GRAMS = 500;
const MAX_CALENDAR_STEPS = 400;

/** The day of a `YYYY-MM-DD` date, read as a calendar date (0 is Sunday). */
const weekday = (date: string) => new Date(`${date}T00:00:00.000Z`).getUTCDay();
const nextDate = (date: string) =>
  new Date(new Date(`${date}T00:00:00.000Z`).getTime() + 86_400_000).toISOString().slice(0, 10);

/** The days of the week, Sunday first (`getUTCDay`'s order). */
export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export type Weekday = (typeof WEEKDAYS)[number];
/** Q3: Monday to Saturday; `logistics.promise.working_days` in the register (S3). */
export const WORKING_WEEK: readonly Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/**
 * The holiday list, with the week's days off when the register has them (`holidaysFrom`); a plain
 * set of dates keeps the shipped Monday-to-Saturday week.
 */
export interface WorkingCalendar extends ReadonlySet<string> {
  readonly workingWeek?: readonly Weekday[] | undefined;
}

/** Q3: a day of the working week, unless the day is on the holiday list. */
export function isWorkingDay(date: string, holidays: WorkingCalendar): boolean {
  const week = holidays.workingWeek ?? WORKING_WEEK;
  return week.includes(WEEKDAYS[weekday(date)]!) && !holidays.has(date);
}

/** The date `days` working days after `date` (not counting it); zero is the date itself. */
export function addWorkingDays(date: string, days: number, holidays: WorkingCalendar): string {
  if (!Number.isInteger(days) || days < 0) throw new RangeError(`Bad day count ${days}.`);
  let current = date;
  let left = days;
  for (let step = 0; left > 0; step += 1) {
    if (step > MAX_CALENDAR_STEPS) throw new RangeError('No working day within the year.');
    current = nextDate(current);
    if (isWorkingDay(current, holidays)) left -= 1;
  }
  return current;
}

export interface DeliveryPromise {
  readyDate: string;
  pickupDate: string;
  promisedDate: string;
}

/** Q3: the carrier collects this many working days after the goods are ready. */
export const PICKUP_AFTER_READY_DAYS = 1;

/** L2: the seller's lead days, a pickup the next working day, then the carrier's transit days. */
export function deliveryPromise(input: {
  today: string;
  leadDays: number;
  transitDays: number;
  holidays: WorkingCalendar;
  /** `logistics.promise.pickup_after_ready_days` (S3). */
  pickupAfterDays?: number | undefined;
}): DeliveryPromise {
  const readyDate = addWorkingDays(input.today, input.leadDays, input.holidays);
  const pickupDate = addWorkingDays(
    readyDate,
    input.pickupAfterDays ?? PICKUP_AFTER_READY_DAYS,
    input.holidays,
  );
  return {
    readyDate,
    pickupDate,
    promisedDate: addWorkingDays(pickupDate, input.transitDays, input.holidays),
  };
}

export interface Freight {
  carrierRatePaise: bigint;
  marginBps: bigint;
  marginPaise: bigint;
  /** The taxable value: the carrier's rate plus the margin. */
  freightPaise: bigint;
  gstRateBps: bigint;
  gstPaise: bigint;
  totalPaise: bigint;
}

const bps = (name: string, value: bigint) => {
  if (value < 0n || value > 10_000n) {
    throw new AppError('FREIGHT_INPUT_INVALID', 422, `${name} must be 0 to 10000 basis points.`);
  }
  return value;
};

/** L1, Q6: the carrier's rate plus the platform's margin, then GST on both, half-up per step. */
export function priceFreight(input: {
  carrierRatePaise: bigint;
  marginBps: bigint;
  gstRateBps: bigint;
}): Freight {
  if (input.carrierRatePaise < 0n) {
    throw new AppError('FREIGHT_INPUT_INVALID', 422, 'A carrier rate is never negative.');
  }
  const marginBps = bps('marginBps', input.marginBps);
  const gstRateBps = bps('gstRateBps', input.gstRateBps);
  const marginPaise = pct(input.carrierRatePaise, marginBps);
  const freightPaise = input.carrierRatePaise + marginPaise;
  const gstPaise = pct(freightPaise, gstRateBps);
  return {
    carrierRatePaise: input.carrierRatePaise,
    marginBps,
    marginPaise,
    freightPaise,
    gstRateBps,
    gstPaise,
    totalPaise: freightPaise + gstPaise,
  };
}

/** One unit as packed for transport. */
export interface ParcelSize {
  weightGrams: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
}

/** A variant's own shipping facts in Catalogue; null when Ops have not set them. */
export interface ShippingFacts {
  weightGrams: number | null;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
}

/** Q8: an item's units, each one parcel of the same size. */
export interface Parcel extends ParcelSize {
  variantId: string;
  count: number;
  source: 'variant' | 'category';
}

const sized = (facts: ShippingFacts): ParcelSize | null =>
  facts.weightGrams !== null &&
  facts.lengthMm !== null &&
  facts.widthMm !== null &&
  facts.heightMm !== null
    ? {
        weightGrams: facts.weightGrams,
        lengthMm: facts.lengthMm,
        widthMm: facts.widthMm,
        heightMm: facts.heightMm,
      }
    : null;

/**
 * Q8: each item's units at the variant's packed weight and size, else its nearest category's
 * default; a variant with neither refuses the quote (`PARCEL_UNKNOWN`) rather than guessing.
 */
export function resolveParcels(
  items: readonly { variantId: string; quantity: number }[],
  variants: ReadonlyMap<string, { categoryPath: readonly string[]; shipping: ShippingFacts }>,
  defaults: ReadonlyMap<string, ParcelSize>,
): Parcel[] {
  const unknown: string[] = [];
  const parcels = items.flatMap((item): Parcel[] => {
    const variant = variants.get(item.variantId);
    const own = variant && sized(variant.shipping);
    if (own)
      return [{ variantId: item.variantId, count: item.quantity, ...own, source: 'variant' }];
    const category = variant?.categoryPath.find((id) => defaults.has(id));
    const fallback = category && defaults.get(category);
    if (fallback) {
      return [{ variantId: item.variantId, count: item.quantity, ...fallback, source: 'category' }];
    }
    unknown.push(item.variantId);
    return [];
  });
  if (unknown.length > 0) {
    throw new AppError(
      'PARCEL_UNKNOWN',
      422,
      `No shipping weight for ${unknown.join(', ')}: set it on the variant or its category.`,
      { variantIds: unknown },
    );
  }
  return parcels;
}

/** Units of one size, as a carrier sees them. */
export type Units = ParcelSize & { count: number };

export const actualGrams = (parcels: readonly Units[]): number =>
  parcels.reduce((sum, p) => sum + p.count * p.weightGrams, 0);

export const volumetricGrams = (parcels: readonly Units[], divisor = VOLUMETRIC_DIVISOR): number =>
  parcels.reduce(
    (sum, p) => sum + p.count * Math.ceil((p.lengthMm * p.widthMm * p.heightMm) / divisor),
    0,
  );

/** What a carrier bills: the greater of actual and volumetric weight, up to a whole slab. */
export function chargeableGrams(
  parcels: readonly Units[],
  options: { divisor?: number; slabGrams?: number } = {},
): number {
  const slab = options.slabGrams ?? WEIGHT_SLAB_GRAMS;
  const grams = Math.max(actualGrams(parcels), volumetricGrams(parcels, options.divisor));
  return Math.max(1, Math.ceil(grams / slab)) * slab;
}

/**
 * L5: what a carrier event does to a shipment. A terminal shipment or a move the machine refuses
 * is ignored; an event older than the last applied one is stale; the same state, or a note, is a
 * timeline entry; otherwise the shipment moves. A shipment still waiting for its pickup code
 * (pickup-otp.md P6) holds every update but a note: it stays `pending` until the code is in.
 */
export function decideEvent(
  shipment: { status: ShipmentStatus; lastEventAt: Date | null; awaitingPickupCode?: boolean },
  event: { status: CarrierStatus; at: Date },
): { outcome: EventOutcome; move: ShipmentStatus | null } {
  if (TERMINAL.includes(shipment.status)) return { outcome: 'ignored', move: null };
  if (shipment.awaitingPickupCode && event.status !== 'info') {
    return { outcome: 'pending', move: null };
  }
  if (shipment.lastEventAt && event.at.getTime() < shipment.lastEventAt.getTime()) {
    return { outcome: 'stale', move: null };
  }
  if (event.status === 'info' || event.status === shipment.status) {
    return { outcome: 'applied', move: null };
  }
  if (SHIPMENT.can(shipment.status, event.status)) {
    return { outcome: 'applied', move: event.status };
  }
  return { outcome: 'ignored', move: null };
}

/** An invoice's value as the e-way bill carries it: the taxable value plus every GST. */
export function invoiceValuePaise(invoice: {
  lines: readonly { taxablePaise: bigint }[];
  cgstPaise: bigint;
  sgstPaise: bigint;
  igstPaise: bigint;
}): bigint {
  const taxable = invoice.lines.reduce((sum, line) => sum + line.taxablePaise, 0n);
  return taxable + invoice.cgstPaise + invoice.sgstPaise + invoice.igstPaise;
}
