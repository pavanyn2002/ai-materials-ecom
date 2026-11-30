// Quick job rules (docs/design/quick-jobs.md §3, §4): the states, choosing the vendor, and the
// release breakdown. Pure, so tested without a database.
import { QUICK_JOB_STATUSES, type QuickJobStatus } from '@platform/contracts/statuses';
import { AppError, stateMachine } from '@platform/kernel';
import { releaseBreakdown, type TaxParams } from '../pricing';
import type { Candidate } from './matching';
import type { MilestoneBreakdown } from '../payments-client';
import type { VendorTaxFacts } from './ports';

export { QUICK_JOB_STATUSES, type QuickJobStatus };
/** Who carries the job's GST (Q5): the registered vendor, or the platform under s.9(5). */
export type GstPayer = 'vendor' | 'platform';

/** §3. Moves to `released` follow Payments' event, whatever brought the release about. */
export const QUICK_JOB = stateMachine<QuickJobStatus>('quick_job', {
  pending_payment: ['paid', 'unscheduled', 'cancelled'],
  // installation.md §3: a time chosen after delivery, or cancelled with its refund.
  unscheduled: ['unscheduled', 'paid', 'refunding'],
  paid: ['assigned', 'refunding', 'released'],
  // Ops reassign a confirmed job (`assigned` again, to another vendor or time).
  assigned: ['assigned', 'accepted', 'paid', 'refunding', 'released'],
  accepted: ['assigned', 'completed', 'refunding', 'released'],
  completed: ['approved', 'issue', 'released'],
  approved: ['released'],
  issue: ['approved', 'refunding', 'released', 'settling'],
  // dispute-settlement.md §3: released after the split's refund, or back to issue if it failed.
  settling: ['released', 'issue', 'refunded'],
  released: [],
  refunding: ['refunded'],
  refunded: [],
  cancelled: [],
});

/** R1 plan §5.3, D19: a completed job releases itself after this long without an issue. */
export const AUTO_RELEASE_MS = 72 * 3_600_000;
/**
 * A vendor may complete a job from this long before its booked start (finished a little early),
 * not sooner: completing ends the customer's cancelling and starts the 72 hours, and customers'
 * own cancelling closes 4 hours before the start, so a completion never cuts it short (R1-52).
 */
export const EARLY_COMPLETION_MS = 30 * 60_000;
/** Jobs a customer may hold waiting for payment at once; each holds a vendor's time (R1-52). */
export const MAX_UNPAID_JOBS = 2;
export const MAX_PROOF_PHOTOS = 20;
/** How far ahead customers see free times, at most, per request. */
export const MAX_SLOT_DAYS = 14;

/** Jobs that hold a vendor's time and attention: counted when ranking vendors. */
export const OPEN: readonly QuickJobStatus[] = ['paid', 'assigned', 'accepted'];
/** Held and not yet on its way to the vendor: refunded when cancelled (Q6). */
export const CANCELLABLE: readonly QuickJobStatus[] = [
  'unscheduled',
  'paid',
  'assigned',
  'accepted',
];
/** Confirmed to a vendor by Ops: the vendor sees these. */
export const CONFIRMED: readonly QuickJobStatus[] = [
  'assigned',
  'accepted',
  'completed',
  'approved',
  'issue',
  'released',
];
/** Payments released the hold: approval, auto-release, Ops, or a schedule that outran a commit. */
export const RELEASABLE: readonly QuickJobStatus[] = [
  'paid',
  'assigned',
  'accepted',
  'completed',
  'approved',
  'issue',
  'settling',
];

export const gstPayerOf = (classification: VendorTaxFacts['gstClassification']): GstPayer =>
  classification === 'registered' ? 'vendor' : 'platform';

/** Whether the work can be done by now: from `earlyMs` (a setting) before the booked start. */
export const completable = (startsAt: Date, now: Date, earlyMs = EARLY_COMPLETION_MS): boolean =>
  now.getTime() >= startsAt.getTime() - earlyMs;

export interface RankedVendors {
  /** Eligible vendors, best placed first (Q3). */
  ranked: Candidate[];
  /** How many matched the trade and pincode but were left out, by reason. */
  excluded: Record<string, number>;
}

/**
 * Q3: eligible vendors that have not declined the job, fewest open quick jobs first, then the
 * longest verified, then by id. Only verifiable facts count. A vendor that rated this customer low
 * at an earlier release (`lowRated`, two-way-feedback.md F6) ranks after the others, never
 * excluded. Among the rest, a vendor holding a {Brand} Certified badge for the trade that counts now
 * (`certified`, certification.md B8) ranks first. A Pro vendor (`priority`, pro-subscription.md
 * P7) ranks ahead only of vendors equal to it on these and on open jobs.
 * `/policies/ranking` on the web states this order (compliance.md K4, TC-01 CP5): change both.
 */
export function rankVendors(
  candidates: readonly Candidate[],
  openJobs: ReadonlyMap<string, number>,
  declined: readonly string[] = [],
  lowRated: ReadonlySet<string> = new Set(),
  certified: ReadonlySet<string> = new Set(),
  /** Vendors on Pro now (P7): ahead of equal matches only. */
  priority: ReadonlySet<string> = new Set(),
): RankedVendors {
  const excluded: Record<string, number> = {};
  const count = (reason: string) => {
    excluded[reason] = (excluded[reason] ?? 0) + 1;
  };
  const able = candidates.filter((c) => {
    if (c.reasons.length > 0) {
      count('ineligible');
      return false;
    }
    if (declined.includes(c.orgId)) {
      count('declined');
      return false;
    }
    return true;
  });
  const rated = (c: Candidate) => (lowRated.has(c.orgId) ? 1 : 0);
  const badged = (c: Candidate) => (certified.has(c.orgId) ? 0 : 1);
  const ranked = [...able].sort(
    (a, b) =>
      rated(a) - rated(b) ||
      badged(a) - badged(b) ||
      (openJobs.get(a.orgId) ?? 0) - (openJobs.get(b.orgId) ?? 0) ||
      (priority.has(a.orgId) ? 0 : 1) - (priority.has(b.orgId) ? 0 : 1) ||
      (a.verifiedAt?.getTime() ?? Infinity) - (b.verifiedAt?.getTime() ?? Infinity) ||
      a.orgId.localeCompare(b.orgId),
  );
  return { ranked, excluded };
}

/** Free start times across vendors, each once, soonest first; vendors are not named. */
export function mergeStarts(perVendor: Iterable<readonly Date[]>): Date[] {
  const unique = new Map<number, Date>();
  for (const starts of perVendor) for (const s of starts) unique.set(s.getTime(), s);
  return [...unique.values()].sort((a, b) => a.getTime() - b.getTime());
}

/** What a quick job's release depends on, gathered by the caller (§4). */
export interface JobReleaseInput {
  vendorOrgId: string;
  gstPayer: GstPayer;
  taxablePaise: bigint;
  gstPaise: bigint;
  feePaise: bigint;
  feeGstPaise: bigint;
  facts: VendorTaxFacts;
  commissionBps: bigint;
  grossThisYearPaise: bigint;
  /** The site's GST state code, the place of supply. */
  siteStateCode: string;
  sacCode: string | null;
  /** The job's service: the labour levies' service line (TC-07). */
  serviceCode?: string | undefined;
  /** The statutory rates at the release's instant. */
  tax: TaxParams;
}

/**
 * Q5: Pricing's breakdown for the job's hold, with what its invoices need. A registered vendor
 * invoices its own supply; an unregistered vendor's GST is the platform's under s.9(5). The
 * breakdown must release exactly what the hold took in, or nothing is released.
 */
export function priceJobRelease(input: JobReleaseInput): MilestoneBreakdown {
  const gstClassification = input.gstPayer === 'vendor' ? 'registered' : 'unregistered';
  const priced = releaseBreakdown({
    payeeRef: input.vendorOrgId,
    payeeKind: 'vendor',
    gstClassification,
    taxablePaise: input.taxablePaise,
    supplyGstPaise: input.gstPaise,
    commissionBps: input.commissionBps,
    fee: { feePaise: input.feePaise, feeGstPaise: input.feeGstPaise },
    interstate:
      input.facts.gstStateCode !== null && input.facts.gstStateCode !== input.siteStateCode,
    tax: input.tax,
    // TC-07: a quick job's payout, of its service, at the site.
    ...(input.serviceCode
      ? {
          levyScope: {
            purpose: 'quick_job' as const,
            serviceCode: input.serviceCode,
            stateCode: input.siteStateCode,
          },
        }
      : {}),
    payee: {
      hasPan: input.facts.hasPan,
      individualOrHuf: input.facts.individualOrHuf,
      grossThisYearPaise: input.grossThisYearPaise,
    },
  });
  const held = input.taxablePaise + input.gstPaise + input.feePaise + input.feeGstPaise;
  if (priced.releasablePaise !== held) {
    throw new AppError(
      'RELEASE_MISMATCH',
      500,
      `The release (${priced.releasablePaise}) does not match the hold (${held}).`,
    );
  }
  const supplier =
    gstClassification === 'registered' && input.facts.gstin
      ? {
          supplierGstin: input.facts.gstin,
          supplierName: input.facts.legalName,
          ...(input.facts.registeredAddress
            ? { supplierAddress: input.facts.registeredAddress }
            : {}),
        }
      : {};
  // CP4 (consumer-protection-2026.md): {Brand}'s s.9(5) invoice names the unregistered vendor.
  const provider =
    gstClassification === 'unregistered' ? { serviceProviderName: input.facts.legalName } : {};
  return {
    ...priced.breakdown,
    customerStateCode: input.siteStateCode,
    ...(input.facts.gstStateCode ? { payeeStateCode: input.facts.gstStateCode } : {}),
    ...(input.sacCode ? { serviceSacCode: input.sacCode } : {}),
    ...supplier,
    ...provider,
  };
}
