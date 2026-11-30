// The seller's fulfilment work in Seller Hub (docs/design/supplier-fulfilment.md F4 to F7;
// plan TD-09): the work queue's groups and each order's steps in the seller's words, the
// site's own facts and how the goods are handled there, an open exception and who has it, extra
// charges, and the forms' readers. core-api decides; these only decide what to show and refuse a
// form before it is sent.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { day, moment, paiseFromRupees } from './format';

type Ok<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type WorkQueue = Ok<'/v1/orgs/{orgId}/seller-orders/queue', 'get'>;
export type QueueItem = WorkQueue['items'][number];
export type QueueStep = QueueItem['steps'][number];
export type OrderFulfilment = Ok<'/v1/orgs/{orgId}/seller-orders/{id}/fulfilment', 'get'>;
export type SiteView = NonNullable<OrderFulfilment['site']>;
export type HandlingView = OrderFulfilment['handling'];
export type ExtraView = OrderFulfilment['extras'][number];
export type ExceptionView = OrderFulfilment['exceptions'][number];

export const EXTRA_ID = /^oxc_[0-9A-HJKMNP-TV-Z]{26}$/;

/** Each step in the seller's words. */
export const STEP_TEXT: Record<QueueStep, string> = {
  accept: 'Accept or decline',
  acknowledge: 'Acknowledge the purchase order',
  pack: 'Pack the goods',
  dispatch: 'Dispatch it yourself',
  hand_over: 'Hand over to the carrier',
  ready_for_pickup: 'Mark ready for the buyer to collect',
  deliver: 'Deliver and record the proof',
  await_collection: 'Waiting for the buyer to collect',
  in_transit: 'With the carrier',
};

/** The queue's groups, in the order the work is done. */
export const QUEUE_GROUPS = [
  { key: 'accept', label: 'To accept', steps: ['accept'] },
  { key: 'acknowledge', label: 'Purchase orders to acknowledge', steps: ['acknowledge'] },
  { key: 'pack', label: 'To pack', steps: ['pack'] },
  { key: 'dispatch', label: 'To dispatch', steps: ['dispatch', 'hand_over', 'ready_for_pickup'] },
  { key: 'on_the_way', label: 'On the way', steps: ['deliver', 'await_collection', 'in_transit'] },
] as const satisfies readonly { key: string; label: string; steps: readonly QueueStep[] }[];
export type QueueGroupKey = (typeof QUEUE_GROUPS)[number]['key'];

/**
 * The queue in its groups; empty ones left out. An order shows in every group it has work in,
 * except that one still to pack is not yet "to dispatch".
 */
export function groupQueue(items: readonly QueueItem[]) {
  const has = (item: QueueItem, steps: readonly QueueStep[]) =>
    item.steps.some((s) => steps.includes(s));
  return QUEUE_GROUPS.map((group) => ({
    key: group.key,
    label: group.label,
    items: items.filter(
      (item) => has(item, group.steps) && !(group.key === 'dispatch' && has(item, ['pack'])),
    ),
  })).filter((group) => group.items.length > 0);
}

/** When an order's work falls due, and whether that is a problem. */
export function dueText(item: QueueItem): { text: string; late: boolean } {
  if (item.steps.includes('accept')) {
    return item.acceptBy
      ? { text: `Accept by ${moment(item.acceptBy)}`, late: item.late }
      : { text: 'Accept soon', late: item.late };
  }
  if (!item.promisedDate) return { text: 'No date promised', late: false };
  if (item.expectedDate) {
    return {
      text: `Promised for ${day(item.promisedDate)}; you now expect ${day(item.expectedDate)}`,
      late: item.late,
    };
  }
  return item.late
    ? { text: `Late: promised for ${day(item.promisedDate)}`, late: true }
    : { text: `Promised for ${day(item.promisedDate)}`, late: false };
}

/** An order's trouble in the seller's words. */
export const EXCEPTION_TEXT: Record<ExceptionView['kind'], string> = {
  acceptance_due: 'Waiting for you to accept',
  late: 'Late against the promised date',
  delivery_failed: 'A delivery attempt failed',
  proof_pending: 'Delivered; the carrier’s proof is awaited',
  pickup_unconfirmed: 'Collected; the pickup code is not entered',
  returned_to_seller: 'Returned to you undelivered',
  damage: 'Damage reported by the buyer',
  return_stuck: 'A return is stuck on its way back',
  supplier_delay: 'You reported a delay',
  supplier_cancelled: 'Cancelled by you',
  recipient_unavailable: 'Nobody was there to receive it',
  shortage: 'The site did not accept all of it',
  quality_hold: 'The site holds part of it for inspection',
  return_response: 'A return waits for a decision',
  refund_failed: 'A refund to the buyer failed',
  handover_disputed: 'The buyer disputes a recorded handover',
  payment_mismatch: 'Our records and the payment provider’s disagree about this order’s money',
  invoice_mismatch: 'An invoice does not match the purchase order or what the site received',
  // TD-16 (partial-payments.md D7).
  balance_overdue: 'Balance overdue: the buyer has not paid the rest by its day',
};

/** What happens next on it, as the seller reads it. */
export const NEXT_STEP_TEXT: Record<ExceptionView['nextStep'], string> = {
  call_seller: 'Our team will call you',
  call_buyer: 'Our team is calling the buyer',
  confirm_new_date: 'Our team is confirming the new date with the buyer',
  arrange_redelivery: 'Our team is arranging the delivery again with the buyer',
  await_carrier: 'Waiting for the carrier',
  help_buyer_reorder: 'Our team is helping the buyer order again',
  decide_claim: 'Our team is deciding the claim',
  chase_return: 'Our team is chasing the return',
  record_proof: 'Our team is getting the proof of delivery',
  confirm_pickup: 'Enter the driver’s pickup code on the order',
  agree_shortfall: 'Our team is agreeing with you how the shortfall is made good',
  await_inspection: 'Waiting for the buyer’s inspection',
  decide_return: 'Our team is deciding the return',
  fix_refund: 'Our team is sending the refund again',
  reconcile_payment: 'Our team is putting the order’s money records right',
  match_invoice: 'Our team is matching the invoices with the order and the site’s receipt',
  other: 'Our team is looking into it',
};

/** One line about an open exception: what, who has it, what happens next. */
export const exceptionLine = (e: ExceptionView) =>
  `${EXCEPTION_TEXT[e.kind]}. ${NEXT_STEP_TEXT[e.nextStep]}${
    e.owned ? '.' : `; someone takes it up by ${moment(e.respondBy)}.`
  }`;

/** Who unloads and whether it was agreed in the freight. */
export const UNLOADING_TEXT: Record<HandlingView['unloading'], string> = {
  included: 'The delivery crew unloads; the buyer paid for it with the freight',
  buyer: 'The buyer’s own people unload',
  not_stated: 'The site has not said who unloads',
  not_offered: 'The site asked for unloading; the carrier does not unload',
  with_seller: 'You deliver; unloading is as the site says, at no charge agreed here',
  collected: 'The buyer collects from you',
};

const LIFT_TEXT: Record<SiteView['lift'], string> = {
  none: 'no lift',
  passenger: 'a passenger lift only',
  goods: 'a goods lift',
};
const VEHICLE_WORDS: Record<SiteView['largestVehicle'], string> = {
  two_wheeler: 'a two-wheeler',
  three_wheeler: 'a three-wheeler',
  mini_truck: 'a mini truck',
  pickup_truck: 'a pickup truck',
  truck: 'a truck',
};

/** The floor as people say it. */
export const floorText = (floor: number) =>
  floor === 0 ? 'Ground floor' : floor < 0 ? `Basement ${-floor}` : `Floor ${floor}`;

/** The site's own facts as label and value pairs, for a facts list. */
export function siteFacts(site: SiteView): { key: string; label: string; value: string }[] {
  return [
    {
      key: 'unloading',
      label: 'Unloading',
      value: site.unloadingBy === 'buyer' ? 'By the buyer’s people' : 'By whoever delivers',
    },
    { key: 'floor', label: 'Goes to', value: `${floorText(site.floor)}, ${LIFT_TEXT[site.lift]}` },
    {
      key: 'vehicle',
      label: 'Largest vehicle that reaches it',
      value: VEHICLE_WORDS[site.largestVehicle],
    },
    ...(site.hoursFrom && site.hoursTo
      ? [{ key: 'hours', label: 'Takes deliveries', value: `${site.hoursFrom} to ${site.hoursTo}` }]
      : []),
    ...(site.instructions
      ? [{ key: 'instructions', label: 'Instructions', value: site.instructions }]
      : []),
  ];
}

export const EXTRA_KIND_TEXT: Record<ExtraView['kind'], string> = {
  unloading: 'Unloading',
  waiting: 'Waiting at the site',
  redelivery: 'Delivering again',
  access: 'Difficult access',
  other: 'Other',
};
export const EXTRA_STATUS_TEXT: Record<ExtraView['status'], string> = {
  proposed: 'Waiting for the buyer to approve',
  approved: 'Approved by the buyer',
  declined: 'Declined by the buyer',
  withdrawn: 'Withdrawn by you',
};

/** What the seller may report on an order now (owners act; core-api decides in the end). */
export function fulfilmentSteps(
  order: { status: string; deliveryMode: string },
  fulfilment: Pick<OrderFulfilment, 'packedAt'>,
  isOwner: boolean,
) {
  const underWay = order.status === 'confirmed' || order.status === 'dispatched';
  return {
    pack: isOwner && order.status === 'confirmed' && !fulfilment.packedAt,
    delay: isOwner && underWay,
    attempt: isOwner && order.status === 'dispatched' && order.deliveryMode === 'seller',
    extra: isOwner && (underWay || order.status === 'delivered'),
  };
}

type Read<T> = { ok: true; value: T } | { ok: false; error: string };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const text = (value: unknown) => String(value ?? '').trim();
const reasonOk = (reason: string) => reason.length >= 3 && reason.length <= 500;

/** A delay: a date after the one promised, and why. */
export function delayFrom(
  form: { expectedDate: unknown; reason: unknown },
  promisedDate: string | null,
): Read<{ expectedDate: string; reason: string }> {
  const expectedDate = text(form.expectedDate);
  const reason = text(form.reason);
  if (!DATE.test(expectedDate) || (promisedDate !== null && expectedDate <= promisedDate)) {
    return { ok: false, error: 'delay_date' };
  }
  return reasonOk(reason)
    ? { ok: true, value: { expectedDate, reason } }
    : { ok: false, error: 'reason' };
}

export const ATTEMPT_OUTCOMES = ['recipient_unavailable', 'delivery_failed'] as const;
export type AttemptOutcome = (typeof ATTEMPT_OUTCOMES)[number];
export const ATTEMPT_TEXT: Record<AttemptOutcome, string> = {
  recipient_unavailable: 'Nobody was there to receive it',
  delivery_failed: 'It could not be delivered for another reason',
};

/** A failed attempt of the seller's own delivery: what happened, in a few words. */
export function attemptFrom(form: {
  outcome: unknown;
  note: unknown;
}): Read<{ outcome: AttemptOutcome; note: string }> {
  const outcome = text(form.outcome);
  const note = text(form.note);
  if (!(ATTEMPT_OUTCOMES as readonly string[]).includes(outcome)) {
    return { ok: false, error: 'form' };
  }
  return reasonOk(note)
    ? { ok: true, value: { outcome: outcome as AttemptOutcome, note } }
    : { ok: false, error: 'reason' };
}

export const EXTRA_KINDS = ['unloading', 'waiting', 'redelivery', 'access', 'other'] as const;

/** An extra charge: its kind, an amount in rupees above nothing, and why. */
export function extraFrom(form: {
  kind: unknown;
  amount: unknown;
  reason: unknown;
}): Read<{ kind: ExtraView['kind']; amountPaise: string; reason: string }> {
  const kind = text(form.kind);
  const reason = text(form.reason);
  if (!(EXTRA_KINDS as readonly string[]).includes(kind)) return { ok: false, error: 'form' };
  const amountPaise = paiseFromRupees(text(form.amount));
  if (!amountPaise || BigInt(amountPaise) <= 0n) return { ok: false, error: 'extra_amount' };
  return reasonOk(reason)
    ? { ok: true, value: { kind: kind as ExtraView['kind'], amountPaise, reason } }
    : { ok: false, error: 'reason' };
}
