// Paid inspections' rules (docs/design/inspection-fees.md §2, §3; plan TF-13, Q-G8): the
// fee's states, the terms a request pins from the settings in force, the refund a cancellation
// earns by the pinned rule, what {Brand} earns when the inspection is done or the rule lets it keep
// a share, and the credit a funded milestone may take. Pure, so tested without a database. Money
// never moves here: Payments' intents, holds, earns and refunds move it.
import { stateMachine } from '@platform/kernel';
import { inclusiveSplit, refundFor, type CancellationRule } from '../enquiries';
import type { SettingRef, SettingsReader } from '../settings';
import {
  INSPECTION_FEE_PAISE,
  INSPECTION_FEE_COVERS,
  INSPECTION_FEE_CREDIT,
  INSPECTION_FEE_FREE_CANCEL,
  INSPECTION_FEE_GST,
  INSPECTION_FEE_LATE_REFUND,
  INSPECTION_FEE_SAC,
} from './settings';

/**
 * §3: `unpaid` (fixed and shown; nothing asked of Payments), `paying` (an intent is out), `held`
 * (Payments holds it in escrow), `earned` ({Brand}'s once the inspection is done, or the share a
 * late cancellation lets it keep), `credited` (every paisa credited against milestones, IF5),
 * `refund_due` → `refunding` → `refunded` (IF4), `waived` (before payment) and `void` (the project
 * ended before payment).
 */
export const INSPECTION_FEE_STATUSES = [
  'unpaid',
  'paying',
  'held',
  'earned',
  'credited',
  'refund_due',
  'refunding',
  'refunded',
  'waived',
  'void',
] as const;
export type InspectionFeeStatus = (typeof INSPECTION_FEE_STATUSES)[number];

/**
 * The fee's moves (§3). A payment Payments took for an attempt never recorded here (a lost answer)
 * still holds (`unpaid → held`); one after the fee was waived or voided is refunded in full
 * (`waived`/`void → refund_due`); a refund's event may arrive before `refunding` was recorded, and
 * a partial refund (a late cancellation) leaves the kept share `held` to be earned. An earn whose
 * answer was lost and that a waiver overtook ends `earned`, as Payments has it.
 */
export const INSPECTION_FEE = stateMachine<InspectionFeeStatus>('inspection_fee', {
  unpaid: ['paying', 'held', 'waived', 'void'],
  paying: ['held', 'unpaid', 'waived', 'void'],
  held: ['earned', 'refund_due'],
  earned: ['credited'],
  credited: [],
  refund_due: ['refunding', 'refunded', 'held', 'earned'],
  refunding: ['refunded', 'held', 'earned'],
  refunded: [],
  waived: ['refund_due'],
  void: ['refund_due'],
});

/** Whether the fee is credited against the project's milestones once earned (IF5). */
export const FEE_CREDITS = ['none', 'milestones'] as const;
export type FeeCredit = (typeof FEE_CREDITS)[number];

/** The pinned rule (§2): the cancellation window and late share, and the credit. */
export interface InspectionFeeRule extends CancellationRule {
  credit: FeeCredit;
}

/** What a request pins (IF1, IF2): the GST-inclusive amount and its split, and every term. */
export interface InspectionFeeTerms {
  amountPaise: bigint;
  taxablePaise: bigint;
  gstPaise: bigint;
  gstRateBps: number;
  sacCode: string;
  covers: string;
  rule: InspectionFeeRule;
}

/** The settings' scope for a service's values; the default answers where none is set. */
export const serviceScope = (serviceCode: string) => `service:${serviceCode}`;

/**
 * The terms in force at `at` for a request for `serviceCode`, with the register rows they came
 * from (configuration.md C3); null when the fee is 0 (free, as shipped: no fee row at all).
 */
export function inspectionFeeTerms(
  settings: SettingsReader,
  at: Date,
  serviceCode: string,
): { terms: InspectionFeeTerms; refs: SettingRef[] } | null {
  const scope = serviceScope(serviceCode);
  const amount = settings.ref(INSPECTION_FEE_PAISE, at, scope);
  if (amount.value === 0) return null;
  // Each read through the register by name: the refunds policy publishes the window and the late
  // share (FG-01), and its keys are checked to be read where they are enforced (C7).
  const refs = [
    amount,
    settings.ref(INSPECTION_FEE_GST, at, scope),
    settings.ref(INSPECTION_FEE_SAC, at, scope),
    settings.ref(INSPECTION_FEE_COVERS, at, scope),
    settings.ref(INSPECTION_FEE_FREE_CANCEL, at, scope),
    settings.ref(INSPECTION_FEE_LATE_REFUND, at, scope),
    settings.ref(INSPECTION_FEE_CREDIT, at, scope),
  ];
  const [, gst, sac, covers, freeUntil, lateShare, credit] = refs.map((r) => r.value);
  const amountPaise = BigInt(amount.value as number);
  const gstRateBps = gst as number;
  return {
    terms: {
      amountPaise,
      ...inclusiveSplit(amountPaise, gstRateBps),
      gstRateBps,
      sacCode: sac as string,
      covers: covers as string,
      rule: {
        freeUntilHours: freeUntil as number,
        refundBps: lateShare as number,
        credit: credit as FeeCredit,
      },
    },
    refs: refs.map((r) => ({ key: r.key, rowId: r.rowId, value: r.value, scope })),
  };
}

/** Who cancelled the project, by kind: only the customer's cancellation is by the rule (IF4). */
export type FeeCanceller = 'customer' | 'staff' | 'vendor' | 'system';

/** A booking with the project as its context, as Scheduling reports it. */
export interface VisitBooking {
  type: string;
  status: string;
  startsAt: Date;
}

/** Visits that stand: booked, or held (done, or the customer was not there). */
const STANDING_VISITS = ['confirmed', 'completed', 'no_show'];

/**
 * The visit the rule is measured from: the project's earliest site visit that stands (a moved
 * visit's old booking is `rescheduled`, a cancelled one `cancelled`; neither counts). None: null.
 */
export function visitOf(bookings: readonly VisitBooking[]): Date | null {
  const starts = bookings
    .filter((b) => b.type === 'site_visit' && STANDING_VISITS.includes(b.status))
    .map((b) => b.startsAt.getTime());
  return starts.length === 0 ? null : new Date(Math.min(...starts));
}

/**
 * IF4, §3: what a cancellation refunds of the held amount. All of it when Ops, the vendor or the
 * system cancel, when no visit stands, or when the customer cancels at least `freeUntilHours`
 * before it; `refundBps` of it (down to the paisa) when they cancel later but before it starts;
 * nothing once it has started (the money stays held: a report earns it, else Ops may waive it).
 * The shape of enquiries' `refundFor`, which it uses for the window and the share.
 */
export function inspectionRefundFor(input: {
  heldPaise: bigint;
  visitAt: Date | null;
  cancelledAt: Date;
  by: FeeCanceller;
  rule: CancellationRule;
}): bigint {
  if (input.by === 'customer' && visitStarted(input.visitAt, input.cancelledAt)) return 0n;
  return refundFor({
    amountPaise: input.heldPaise,
    eventAt: input.visitAt,
    cancelledAt: input.cancelledAt,
    by: input.by === 'customer' ? 'customer' : 'staff',
    rule: input.rule,
  });
}

/** Whether the visit had started when the customer cancelled. */
export const visitStarted = (visitAt: Date | null, at: Date): boolean =>
  visitAt !== null && visitAt.getTime() <= at.getTime();

/** The customer pays at least ₹1 of a milestone the credit applies to (promotions.md P6). */
export const CUSTOMER_PAYS_AT_LEAST_PAISE = 100n;

/**
 * IF5, §6: the credit the next milestone's intent takes from an earned fee whose rule says
 * `milestones`: what is left of the fee, but never so much that the customer pays under ₹1 of it.
 * 0 when the rule is `none`, nothing is left, or the milestone is ₹1 or less. Credits never add
 * up to more than the fee. Milestone funding takes it on a checkout (inspection-fee-credit.ts).
 */
export function milestoneCredit(input: {
  feePaise: bigint;
  creditedPaise: bigint;
  milestonePaise: bigint;
  credit: FeeCredit;
}): bigint {
  if (input.credit !== 'milestones') return 0n;
  const left = input.feePaise - input.creditedPaise;
  const most = input.milestonePaise - CUSTOMER_PAYS_AT_LEAST_PAISE;
  const credit = left < most ? left : most;
  return credit > 0n ? credit : 0n;
}

/**
 * What {Brand} earns from a held fee (IF3, §4 earn): what is still held (the fee less what was
 * refunded), split into its taxable value and GST at the pinned rate; the pinned split exactly
 * when nothing was refunded. Payments refuses an earn whose parts do not add up to the hold.
 */
export function earnedParts(fee: {
  amountPaise: bigint;
  taxablePaise: bigint;
  gstPaise: bigint;
  gstRateBps: number;
  refundedPaise: bigint;
}): { taxablePaise: bigint; gstPaise: bigint } {
  const held = fee.amountPaise - fee.refundedPaise;
  if (held <= 0n) throw new RangeError('nothing of the fee is held to earn');
  if (fee.refundedPaise === 0n) return { taxablePaise: fee.taxablePaise, gstPaise: fee.gstPaise };
  return inclusiveSplit(held, fee.gstRateBps);
}

/** Whether a held fee is due to be earned: the inspection is done, or a cancellation kept a share. */
export const earnDue = (fee: { inspectedAt: Date | null; keepPaise: bigint | null }): boolean =>
  fee.inspectedAt !== null || fee.keepPaise !== null;

/** IF6: a fee Ops may waive now; one being refunded, earned or ended is not. */
export const waivable = (fee: { status: InspectionFeeStatus; inspectedAt: Date | null }): boolean =>
  fee.status === 'unpaid' ||
  fee.status === 'paying' ||
  (fee.status === 'held' && fee.inspectedAt === null);

/** Whether the customer may pay it now (§4): before it is paid, or to reopen its checkout. */
export const payable = (status: InspectionFeeStatus): boolean =>
  status === 'unpaid' || status === 'paying';
