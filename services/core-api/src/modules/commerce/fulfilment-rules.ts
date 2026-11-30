// Supplier fulfilment's rules (docs/design/supplier-fulfilment.md; plan TD-09), pure: what a
// site says of its own logistics, the unloading a consignment's freight includes and how that
// freight is explained, the supplier's work on an order now, a later extra charge, and an order
// exception's owner, next step, deadlines and escalation.
import { AppError } from '@platform/kernel';
import { VEHICLE_CLASSES, type VehicleClass } from '../logistics';
import type { DeliveryMode } from './checkout-rules';
import type { OrderStatus } from './rules';
import type { VehicleCheck } from './vehicle-rules';

const refused = (code: string, message: string) => new AppError(code, 422, message);

// ---------------------------------------------------------------------------------------------
// Site facts (F1)

/** Who takes the goods off the vehicle: the buyer's own people, or whoever delivers them. */
export const UNLOADING_BY = ['buyer', 'supplier'] as const;
export type UnloadingBy = (typeof UNLOADING_BY)[number];
/** What carries goods up at the site; a passenger lift does not take materials. */
export const SITE_LIFTS = ['none', 'passenger', 'goods'] as const;
export type SiteLift = (typeof SITE_LIFTS)[number];

/** The database's bounds; the limits in force are settings (fulfilment-settings.ts). */
export const SITE_FLOOR_FLOOR = -5;
export const SITE_FLOOR_CEILING = 100;
export const SITE_INSTRUCTIONS_CEILING = 500;
/** Shipped defaults, owner to confirm. */
export const SITE_MAX_FLOOR = 60;
export const SITE_INSTRUCTIONS_MAX = 500;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A site's own logistics: no person's name or number (the contact stays with the checkout). */
export interface SiteFacts {
  unloadingBy: UnloadingBy;
  /** The storey the goods go to: 0 is the ground, below it a basement. */
  floor: number;
  lift: SiteLift;
  /** The largest vehicle that reaches the unloading point. */
  largestVehicle: VehicleClass;
  /** When the site takes deliveries (IST, `HH:MM`): both or neither. */
  hoursFrom: string | null;
  hoursTo: string | null;
  /** How to reach and where to unload, in the buyer's words. */
  instructions: string | null;
}

export interface SiteFactsInput {
  unloadingBy: string;
  floor: number;
  lift: string;
  largestVehicle: string;
  hoursFrom?: string | null | undefined;
  hoursTo?: string | null | undefined;
  instructions?: string | null | undefined;
}

/** F1: a site's facts as they may be kept, or 422 `SITE_FACTS_INVALID` saying what is wrong. */
export function siteFactsOf(
  input: SiteFactsInput,
  limits: { maxFloor: number; maxInstructions: number } = {
    maxFloor: SITE_MAX_FLOOR,
    maxInstructions: SITE_INSTRUCTIONS_MAX,
  },
): SiteFacts {
  const bad = (message: string) => refused('SITE_FACTS_INVALID', message);
  if (!(UNLOADING_BY as readonly string[]).includes(input.unloadingBy)) {
    throw bad('Say who unloads: the buyer or the supplier.');
  }
  if (!(SITE_LIFTS as readonly string[]).includes(input.lift)) {
    throw bad('Say whether the site has no lift, a passenger lift or a goods lift.');
  }
  if (!(VEHICLE_CLASSES as readonly string[]).includes(input.largestVehicle)) {
    throw bad('Choose the largest vehicle that reaches the site.');
  }
  if (
    !Number.isInteger(input.floor) ||
    input.floor < SITE_FLOOR_FLOOR ||
    input.floor > Math.min(limits.maxFloor, SITE_FLOOR_CEILING)
  ) {
    throw bad(`The floor is a whole number from ${SITE_FLOOR_FLOOR} to ${limits.maxFloor}.`);
  }
  const from = input.hoursFrom?.trim() || null;
  const to = input.hoursTo?.trim() || null;
  if ((from === null) !== (to === null)) throw bad('Give both hours, or neither.');
  if (from !== null && to !== null) {
    if (!TIME.test(from) || !TIME.test(to)) throw bad('Hours are written HH:MM.');
    if (from >= to) throw bad('The site opens before it closes.');
  }
  const instructions = input.instructions?.trim() || null;
  const maxInstructions = Math.min(limits.maxInstructions, SITE_INSTRUCTIONS_CEILING);
  if (instructions !== null && instructions.length > maxInstructions) {
    throw bad(`Instructions are at most ${maxInstructions} characters.`);
  }
  return {
    unloadingBy: input.unloadingBy as UnloadingBy,
    floor: input.floor,
    lift: input.lift as SiteLift,
    largestVehicle: input.largestVehicle as VehicleClass,
    hoursFrom: from,
    hoursTo: to,
    instructions,
  };
}

/** Whether the vehicle sent reaches the site; null when either is unknown. */
export function vehicleFits(
  sent: VehicleClass | null,
  largest: VehicleClass | null | undefined,
): boolean | null {
  if (!sent || !largest) return null;
  return VEHICLE_CLASSES.indexOf(sent) <= VEHICLE_CLASSES.indexOf(largest);
}

/** The site's facts as a carrier's driver reads them, within the note's length. */
export function carrierNote(
  note: string | null,
  facts: SiteFacts | null,
  max = 500,
): string | null {
  if (!facts) return note;
  const parts = [
    note,
    facts.unloadingBy === 'buyer' ? 'Unloading: by the buyer' : 'Unloading: by the delivery crew',
    `Floor ${facts.floor}, ${facts.lift === 'none' ? 'no lift' : `${facts.lift} lift`}`,
    `Largest vehicle: ${facts.largestVehicle.replace('_', ' ')}`,
    facts.hoursFrom && facts.hoursTo ? `Deliver ${facts.hoursFrom}-${facts.hoursTo}` : null,
    facts.instructions,
  ].filter((p): p is string => Boolean(p));
  const joined = parts.join('. ');
  return joined.length > max ? `${joined.slice(0, max - 1)}…` : joined;
}

// ---------------------------------------------------------------------------------------------
// Freight explained (F2)

/** Shipped defaults of the unloading charge, owner to confirm (fulfilment-settings.ts). */
export const UNLOADING_BASE_PAISE = 15_000;
export const UNLOADING_PER_100KG_PAISE = 4_000;
export const UNLOADING_FLOOR_BPS = 2_500;
const HUNDRED_KG_GRAMS = 100_000;

export interface UnloadingRates {
  /** Off: the platform's carrier never unloads; the site's wish is shown as not offered. */
  enabled: boolean;
  basePaise: bigint;
  per100KgPaise: bigint;
  /** Added per storey carried by hand, as a share of the charge at ground level. */
  floorBps: bigint;
}

const halfUp = (amount: bigint, bps: bigint) => (amount * bps + 5_000n) / 10_000n;

/** The storeys goods are carried by hand: none with a goods lift. */
export const floorsCarried = (facts: Pick<SiteFacts, 'floor' | 'lift'>) =>
  facts.lift === 'goods' ? 0 : Math.abs(facts.floor);

/**
 * F2: what unloading a consignment costs before GST: a base, an amount per started 100 kg, and a
 * share more for each storey carried by hand. Whole paise, half-up.
 */
export function unloadingCharge(
  rates: UnloadingRates,
  weightGrams: number,
  facts: Pick<SiteFacts, 'floor' | 'lift'>,
): bigint {
  if (!Number.isFinite(weightGrams) || weightGrams < 0) {
    throw refused('UNLOADING_INPUT_INVALID', 'A consignment’s weight is never negative.');
  }
  const units = BigInt(Math.max(1, Math.ceil(weightGrams / HUNDRED_KG_GRAMS)));
  const ground = rates.basePaise + rates.per100KgPaise * units;
  return ground + halfUp(ground, rates.floorBps * BigInt(floorsCarried(facts)));
}

/**
 * How unloading stands for a consignment: `included` in the freight; left to the `buyer`;
 * `not_stated` by the site (excluded until it says); `not_offered` (the site asks, the platform's
 * carrier does not unload); `with_seller` (the seller delivers itself: nothing is charged here,
 * a charge is a later extra the buyer approves); `collected` by the buyer.
 */
export const UNLOADING_STATES = [
  'included',
  'buyer',
  'not_stated',
  'not_offered',
  'with_seller',
  'collected',
] as const;
export type UnloadingState = (typeof UNLOADING_STATES)[number];

/** A consignment's freight as the buyer is shown it before paying, and as it is frozen. */
export interface FreightExplained {
  deliveryMode: DeliveryMode;
  /** The carriage before GST: the carrier's rate and the platform's margin. */
  carriagePaise: bigint;
  /** Unloading before GST; 0 unless `included`. */
  unloadingPaise: bigint;
  gstRateBps: number;
  /** GST on both. */
  gstPaise: bigint;
  totalPaise: bigint;
  unloading: UnloadingState;
  weightGrams: number | null;
  floorsCarried: number;
  vehicleClass: VehicleClass | null;
  /** Whether that vehicle reaches the site; null when the site has not said. */
  vehicleFits: boolean | null;
  /** The site's facts it was quoted for; null when the site has none. */
  site: SiteFacts | null;
  /** handover.md V6: whether a vehicle can carry it and reach the site; absent before TD-19. */
  vehicle?: VehicleCheck | undefined;
}

/**
 * F2: a consignment's freight with what the site adds. Only a platform consignment to a site
 * whose supplier unloads is charged for it; everything else says why it is not.
 */
export function explainFreight(input: {
  deliveryMode: DeliveryMode;
  /** Logistics' quote; null for a seller's own delivery, a pickup, or free samples. */
  freight: { freightPaise: bigint; gstRateBps: number; gstPaise: bigint } | null;
  weightGrams: number | null;
  vehicleClass: VehicleClass | null;
  site: SiteFacts | null;
  rates: UnloadingRates;
}): FreightExplained {
  const { deliveryMode, freight, site, rates } = input;
  const state: UnloadingState =
    deliveryMode === 'pickup'
      ? 'collected'
      : deliveryMode === 'seller' || !freight
        ? 'with_seller'
        : !site
          ? 'not_stated'
          : site.unloadingBy === 'buyer'
            ? 'buyer'
            : rates.enabled
              ? 'included'
              : 'not_offered';
  const carriagePaise = freight?.freightPaise ?? 0n;
  const unloadingPaise =
    state === 'included' && site ? unloadingCharge(rates, input.weightGrams ?? 0, site) : 0n;
  const gstRateBps = freight?.gstRateBps ?? 0;
  // The carriage's GST is Logistics' own figure; unloading adds its GST at the same rate.
  const gstPaise =
    unloadingPaise > 0n
      ? halfUp(carriagePaise + unloadingPaise, BigInt(gstRateBps))
      : (freight?.gstPaise ?? 0n);
  return {
    deliveryMode,
    carriagePaise,
    unloadingPaise,
    gstRateBps,
    gstPaise,
    totalPaise: carriagePaise + unloadingPaise + gstPaise,
    unloading: state,
    weightGrams: input.weightGrams,
    floorsCarried: site && state === 'included' ? floorsCarried(site) : 0,
    vehicleClass: input.vehicleClass,
    vehicleFits: vehicleFits(input.vehicleClass, site?.largestVehicle),
    site,
  };
}

/** A frozen explanation as jsonb keeps it: paise as strings. */
export interface FrozenFreight {
  deliveryMode: DeliveryMode;
  carriagePaise: string;
  unloadingPaise: string;
  gstRateBps: number;
  gstPaise: string;
  totalPaise: string;
  unloading: UnloadingState;
  weightGrams: number | null;
  floorsCarried: number;
  vehicleClass: VehicleClass | null;
  vehicleFits: boolean | null;
  /** handover.md V7: the vehicle check as shown at checkout; absent before TD-19. */
  vehicle?: VehicleCheck | undefined;
}

export const freezeFreight = (e: FreightExplained): FrozenFreight => ({
  deliveryMode: e.deliveryMode,
  carriagePaise: String(e.carriagePaise),
  unloadingPaise: String(e.unloadingPaise),
  gstRateBps: e.gstRateBps,
  gstPaise: String(e.gstPaise),
  totalPaise: String(e.totalPaise),
  unloading: e.unloading,
  weightGrams: e.weightGrams,
  floorsCarried: e.floorsCarried,
  vehicleClass: e.vehicleClass,
  vehicleFits: e.vehicleFits,
  ...(e.vehicle ? { vehicle: e.vehicle } : {}),
});

/** The unloading in a frozen explanation with its GST: what the carrier's own rate never has. */
export function unloadingWithGst(
  frozen: Pick<FrozenFreight, 'unloadingPaise' | 'gstRateBps' | 'carriagePaise' | 'gstPaise'>,
): bigint {
  const unloading = BigInt(frozen.unloadingPaise);
  if (unloading === 0n) return 0n;
  const carriageGst = halfUp(BigInt(frozen.carriagePaise), BigInt(frozen.gstRateBps));
  return unloading + (BigInt(frozen.gstPaise) - carriageGst);
}

// ---------------------------------------------------------------------------------------------
// The supplier's work queue (F4)

/** What the supplier does next on an order, in the order it is done. */
export const QUEUE_STEPS = [
  'accept',
  'acknowledge',
  'pack',
  'dispatch',
  'hand_over',
  'ready_for_pickup',
  'deliver',
  'await_collection',
  'in_transit',
] as const;
export type QueueStep = (typeof QUEUE_STEPS)[number];

export interface QueueFacts {
  status: OrderStatus;
  deliveryMode: DeliveryMode;
  acceptBy: Date | null;
  promisedDate: string | null;
  /** The date the supplier now expects, after a delay it reported. */
  expectedDate: string | null;
  packedAt: Date | null;
  pickedUpAt: Date | null;
  /** Its purchase order has a revision the supplier has not acknowledged (purchase-orders.md O4). */
  awaitsAcknowledgment: boolean;
}

export interface QueueWork {
  steps: QueueStep[];
  /** When the first step falls due: the acceptance deadline, else the end of the promised day. */
  dueAt: Date | null;
  /** Past its acceptance deadline's warning, or past the promised date. */
  late: boolean;
  /** Late by its own promise though the supplier reported a new date. */
  delayed: boolean;
}

/** The end of an IST day as an instant. */
export const endOfIstDay = (day: string) => new Date(`${day}T18:30:00.000Z`);

/**
 * F4: the supplier's steps on an order now; none once it is delivered, cancelled or in a return
 * (those are the returns page's). `today` is the IST date; `warnMs` the acceptance warning.
 */
export function queueWork(
  order: QueueFacts,
  now: Date,
  today: string,
  warnMs: number,
): QueueWork | null {
  const steps: QueueStep[] = [];
  if (order.status === 'paid') {
    steps.push('accept');
    const dueAt = order.acceptBy;
    return {
      steps,
      dueAt,
      late: dueAt !== null && now.getTime() >= dueAt.getTime() - warnMs,
      delayed: false,
    };
  }
  if (order.status !== 'confirmed' && order.status !== 'dispatched') return null;
  if (order.awaitsAcknowledgment) steps.push('acknowledge');
  if (order.status === 'confirmed') {
    if (!order.packedAt) steps.push('pack');
    steps.push(
      order.deliveryMode === 'seller'
        ? 'dispatch'
        : order.deliveryMode === 'pickup'
          ? 'ready_for_pickup'
          : 'hand_over',
    );
  } else {
    steps.push(
      order.deliveryMode === 'seller'
        ? 'deliver'
        : order.deliveryMode === 'pickup'
          ? order.pickedUpAt
            ? 'in_transit'
            : 'await_collection'
          : 'in_transit',
    );
  }
  const late = order.promisedDate !== null && order.promisedDate < today;
  return {
    steps,
    dueAt: order.promisedDate ? endOfIstDay(order.promisedDate) : null,
    late,
    delayed: order.expectedDate !== null,
  };
}

// ---------------------------------------------------------------------------------------------
// Later extras (F6)

/** A charge asked for after the order was placed; nothing is owed until the buyer approves it. */
export const EXTRA_KINDS = ['unloading', 'waiting', 'redelivery', 'access', 'other'] as const;
export type ExtraKind = (typeof EXTRA_KINDS)[number];
export const EXTRA_STATUSES = ['proposed', 'approved', 'declined', 'withdrawn'] as const;
export type ExtraStatus = (typeof EXTRA_STATUSES)[number];
/** Shipped defaults, owner to confirm; the database's bound on one extra. */
export const EXTRA_MAX_PAISE = 2_500_000;
export const EXTRA_CEILING_PAISE = 100_000_000;
export const EXTRAS_PER_ORDER = 5;
export const EXTRAS_PER_ORDER_CEILING = 20;
/** A person's fulfilment changes an hour (the routes' rate limit). */
export const FULFILMENT_CHANGES_DEFAULT = 120;

/** F6: who may still ask for, or decide, an extra: an order under way, not one that is over. */
export const EXTRA_OPEN_STATUSES: readonly OrderStatus[] = ['confirmed', 'dispatched', 'delivered'];

export function assertExtra(input: { amountPaise: bigint; maxPaise: bigint }) {
  if (input.amountPaise <= 0n || input.amountPaise > input.maxPaise) {
    throw refused(
      'EXTRA_INVALID',
      `An extra charge is more than nothing and at most ${input.maxPaise} paise before GST.`,
    );
  }
}

// ---------------------------------------------------------------------------------------------
// Order exceptions (F7 to F9)

/** Ops' derived kinds (marketplace-operations.md §4.1) and those a supplier's report opens. */
export const ORDER_EXCEPTION_KINDS = [
  'acceptance_due',
  'late',
  'delivery_failed',
  'proof_pending',
  'pickup_unconfirmed',
  'returned_to_seller',
  'damage',
  'return_stuck',
  'supplier_delay',
  'supplier_cancelled',
  'recipient_unavailable',
  // TD-10 (goods-receiving.md R5, R7): what a site did not accept, and goods held for inspection.
  'shortage',
  'quality_hold',
  // TD-11 (returns.md R3, R7): a return the supplier refused or did not answer; a refund failing.
  'return_response',
  'refund_failed',
  // TD-19 (handover.md H6): the buyer says the recorded handover is not theirs or not right.
  'handover_disputed',
  // TD-12 (payment-visibility.md Y5): Commerce and Payments disagree about the order's money.
  'payment_mismatch',
  // TD-15 (invoice-matching.md M12): the order's invoices disagree with its order or receipts.
  'invoice_mismatch',
  // TD-16 (partial-payments.md D7): an order's balance is still owed after its day.
  'balance_overdue',
] as const;
export type OrderExceptionKind = (typeof ORDER_EXCEPTION_KINDS)[number];

/** What a supplier reports of its own delivery's attempt. */
export const ATTEMPT_OUTCOMES = ['recipient_unavailable', 'delivery_failed'] as const;
export type AttemptOutcome = (typeof ATTEMPT_OUTCOMES)[number];

/** `derived`: found on the order as it stands; `reported`: the supplier said so. */
export const EXCEPTION_SOURCES = ['derived', 'reported'] as const;
export type ExceptionSource = (typeof EXCEPTION_SOURCES)[number];

export const NEXT_STEPS = [
  'call_seller',
  'call_buyer',
  'confirm_new_date',
  'arrange_redelivery',
  'await_carrier',
  'help_buyer_reorder',
  'decide_claim',
  'chase_return',
  'record_proof',
  'confirm_pickup',
  // TD-10: the supplier sends the rest, replaces or credits it; the buyer's inspector decides.
  'agree_shortfall',
  'await_inspection',
  // TD-11: Ops authorise or reject a return; Ops fix and ask again a refund that failed.
  'decide_return',
  'fix_refund',
  // TD-12: Ops find out why Commerce and Payments disagree, and put it right.
  'reconcile_payment',
  // TD-15: Ops match the invoices with the order and receipts: correct, override or refund.
  'match_invoice',
  'other',
] as const;
export type NextStep = (typeof NEXT_STEPS)[number];

/** F7: the first thing its owner does, until the owner says otherwise. */
export const FIRST_STEP: Record<OrderExceptionKind, NextStep> = {
  acceptance_due: 'call_seller',
  late: 'call_seller',
  delivery_failed: 'call_buyer',
  proof_pending: 'record_proof',
  pickup_unconfirmed: 'confirm_pickup',
  returned_to_seller: 'help_buyer_reorder',
  damage: 'decide_claim',
  return_stuck: 'chase_return',
  supplier_delay: 'confirm_new_date',
  supplier_cancelled: 'help_buyer_reorder',
  recipient_unavailable: 'arrange_redelivery',
  shortage: 'agree_shortfall',
  quality_hold: 'await_inspection',
  return_response: 'decide_return',
  refund_failed: 'fix_refund',
  handover_disputed: 'call_buyer',
  payment_mismatch: 'reconcile_payment',
  invoice_mismatch: 'match_invoice',
  balance_overdue: 'call_buyer',
};

/** The kinds the buyer is told of when they open (the others have their own messages or none). */
export const BUYER_NOTICE_KINDS = [
  'supplier_delay',
  'delivery_failed',
  'recipient_unavailable',
] as const satisfies readonly OrderExceptionKind[];
export type BuyerNoticeKind = (typeof BUYER_NOTICE_KINDS)[number];
export const tellsBuyer = (kind: OrderExceptionKind): kind is BuyerNoticeKind =>
  (BUYER_NOTICE_KINDS as readonly string[]).includes(kind);

/**
 * A supplier's own failings, counted for Ops' review of its standing (F10); never acted on alone.
 * `acceptance_due` is not one: it opens inside the warning, before the deadline, so a supplier
 * who accepts in time has done nothing wrong; one who lets it lapse is counted by
 * `supplier_cancelled`.
 */
export const SUPPLIER_FAULT_KINDS: readonly OrderExceptionKind[] = [
  'late',
  'supplier_delay',
  'supplier_cancelled',
];

export const RESOLUTIONS = [
  /** The trouble ended by itself: set by the system. */
  'cleared',
  'delivered',
  'redelivery_arranged',
  'date_agreed',
  'cancelled_refunded',
  'buyer_reordered',
  'claim_decided',
  'return_received',
  'no_action_needed',
  'other',
] as const;
export type Resolution = (typeof RESOLUTIONS)[number];
/** What a person may close with: everything but the system's. */
export const STAFF_RESOLUTIONS = RESOLUTIONS.filter((r) => r !== 'cleared');

export const EXCEPTION_ACTIONS = [
  'opened',
  'assigned',
  'reassigned',
  'responded',
  'escalated',
  'buyer_notified',
  'notice_failed',
  // TD-12 (payment-visibility.md Y6, Y7): checked again by Ops, or a stuck refund handed back.
  'retried',
  'resolved',
] as const;
export type ExceptionAction = (typeof EXCEPTION_ACTIONS)[number];

/** Why an exception was escalated. */
export const ESCALATION_REASONS = ['unassigned', 'no_response', 'unresolved'] as const;
export type EscalationReason = (typeof ESCALATION_REASONS)[number];

/** Shipped defaults, owner to confirm (fulfilment-settings.ts). */
export const RESPOND_HOURS = 4;
export const RESOLVE_HOURS = 48;
export const REVIEW_WINDOW_DAYS = 30;
export const REVIEW_THRESHOLD = 3;
export const EVIDENCE_MIN = 10;
export const EVIDENCE_MAX = 1000;

const HOUR_MS = 3_600_000;

/** F8: when its owner must have answered, and when it must be closed. */
export function deadlinesFrom(openedAt: Date, respondHours: number, resolveHours: number) {
  return {
    respondBy: new Date(openedAt.getTime() + respondHours * HOUR_MS),
    resolveBy: new Date(openedAt.getTime() + Math.max(respondHours, resolveHours) * HOUR_MS),
  };
}

/**
 * F8: the escalation an open exception is due now, at most one level at a time: level 1 when its
 * response deadline passed with nobody answering (`unassigned` when it has no owner), level 2
 * when it is still open past its resolve deadline. Null when none is due.
 */
export function escalationDue(
  exception: {
    ownerId: string | null;
    respondedAt: Date | null;
    respondBy: Date;
    resolveBy: Date;
    escalationLevel: number;
  },
  now: Date,
): { level: 1 | 2; reason: EscalationReason } | null {
  if (
    exception.escalationLevel < 1 &&
    exception.respondedAt === null &&
    now > exception.respondBy
  ) {
    return { level: 1, reason: exception.ownerId === null ? 'unassigned' : 'no_response' };
  }
  if (exception.escalationLevel < 2 && now > exception.resolveBy) {
    return { level: 2, reason: 'unresolved' };
  }
  return null;
}

/** Order states in which a reported trouble (a delay, a failed attempt) is over. */
export const TROUBLE_OVER: readonly OrderStatus[] = [
  'delivered',
  'released',
  'claimed',
  'returning',
  'cancelled',
  'refunding',
  'refunded',
];

/** F7: whether a kind found again after it was closed is a new occurrence. */
export const recurs = (since: Date, lastResolvedAt: Date | null) =>
  lastResolvedAt === null || since > lastResolvedAt;

/** Closing needs a resolution a person may give and evidence in words. */
export function assertClosure(resolution: string, evidence: string) {
  if (!(STAFF_RESOLUTIONS as readonly string[]).includes(resolution)) {
    throw refused('RESOLUTION_INVALID', 'Choose how it was resolved.');
  }
  const trimmed = evidence.trim();
  if (trimmed.length < EVIDENCE_MIN || trimmed.length > EVIDENCE_MAX) {
    throw refused(
      'EVIDENCE_REQUIRED',
      `Say what closed it in ${EVIDENCE_MIN} to ${EVIDENCE_MAX} characters.`,
    );
  }
  return trimmed;
}

/** F10: a supplier whose own failings in the window reach the threshold is put to Ops' review. */
export const reviewSuggested = (faults: number, threshold: number) => faults >= threshold;
