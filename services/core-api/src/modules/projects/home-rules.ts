// The customer project home's rules (docs/design/project-home.md §3, H2, H3): the one next
// action, the money in plain words, progress against plan and the materials reported. Pure, so
// every row of the design's table is a unit test.
import { istDate } from '@platform/kernel';
import type { ProjectPath, ProjectStatus } from './rules';
import type { MilestoneStatus, UpdateMaterial } from './schema';
import { refundedOfAmount } from './split';

export interface HomeMilestone {
  id: string;
  position: number;
  title: string;
  kind: 'work' | 'handover';
  amountPaise: bigint;
  feePaise: bigint;
  feeGstPaise: bigint;
  dueOn: string;
  status: MilestoneStatus;
  /** A split's refund (dispute-settlement.md); null or absent otherwise. */
  splitRefundPaise?: bigint | null | undefined;
  /** Whether the customer raised an issue on it: a split without one is a cancellation's (§3c). */
  hadIssue?: boolean | undefined;
  autoReleaseAt: Date | null;
}

export interface HomeState {
  status: ProjectStatus;
  path: ProjectPath;
  /** The latest contract version, if any. */
  contract?: {
    version: number;
    status: 'generated' | 'signing' | 'signed' | 'terminated';
    pdfReady: boolean;
  };
  /** Signatures on the latest version. */
  signatures: { role: 'customer' | 'vendor'; status: 'pending' | 'signed' | 'declined' }[];
  /** Live milestones, in order. */
  milestones: HomeMilestone[];
  openChange?: { id: string; priceImpactPaise: bigint };
  /** The vendors' latest quotes still open to accept. */
  quoteCount: number;
  /**
   * False: a project without escrow, the vendor paid directly (vendor-workspaces.md W6): nothing is
   * funded here, `approved` is settled, and an issue is cleared by the customer's approval.
   */
  escrow?: boolean | undefined;
  /** The next confirmed site visit, if one is booked. */
  siteVisit?: { id: string; startsAt: Date };
}

export type NextAction =
  | { kind: 'inspection_pending' }
  | { kind: 'inspection_booked'; bookingId: string; startsAt: string }
  | { kind: 'quotes_pending' }
  | { kind: 'compare_quotes'; count: number }
  | { kind: 'choose_vendor' }
  | { kind: 'contract_preparing' }
  | { kind: 'sign_contract'; version: number }
  | { kind: 'signature_declined' }
  | { kind: 'review_change'; changeId: string; priceImpactPaise: string }
  | { kind: 'approve_milestone'; milestoneId: string; autoReleaseAt: string | null }
  | { kind: 'issue_review'; milestoneId: string }
  | { kind: 'vendor_signature' }
  | { kind: 'finish_payment'; milestoneId: string }
  | { kind: 'fund_milestone'; milestoneId: string; amountPaise: string }
  | { kind: 'work_in_progress'; milestoneId: string }
  | { kind: 'completed' };

/** Money already decided: paid out, or back to the customer. Later milestones may follow. */
const SETTLED: readonly MilestoneStatus[] = ['released', 'refunded'];
/** Money at Payments, not yet paid out or refunded. */
const HELD: readonly MilestoneStatus[] = [
  'funded',
  'completed',
  'approved',
  'issue',
  'settling',
  'refunding',
];

const findStatus = (milestones: readonly HomeMilestone[], ...statuses: MilestoneStatus[]) =>
  milestones.find((m) => statuses.includes(m.status));

/** Before the contract (§3, first rows). */
function beforeContract(state: HomeState): NextAction | null {
  const { status, path, siteVisit } = state;
  if (status === 'requested' || status === 'inspected') {
    if (siteVisit) {
      return {
        kind: 'inspection_booked',
        bookingId: siteVisit.id,
        startsAt: siteVisit.startsAt.toISOString(),
      };
    }
    return status === 'requested' && path === 'quote'
      ? { kind: 'inspection_pending' }
      : { kind: 'quotes_pending' };
  }
  if (status === 'shortlisted' && path === 'package') return { kind: 'choose_vendor' };
  if (status === 'shortlisted' || status === 'quoting') {
    return state.quoteCount > 0
      ? { kind: 'compare_quotes', count: state.quoteCount }
      : { kind: 'quotes_pending' };
  }
  return null;
}

/** The one thing the customer should do or know next (H3); none for a cancelled project. */
export function nextAction(state: HomeState): NextAction | null {
  if (state.status === 'cancelled') return null;
  if (state.status === 'completed') return { kind: 'completed' };
  if (state.status !== 'contracted') return beforeContract(state);

  const { milestones } = state;
  // Proven work waiting for approval comes first: its money goes out by itself on a deadline,
  // whatever happens to a change or a new contract version meanwhile.
  const direct = state.escrow === false;
  const completed = direct
    ? findStatus(milestones, 'completed', 'issue')
    : findStatus(milestones, 'completed');
  if (completed) {
    return {
      kind: 'approve_milestone',
      milestoneId: completed.id,
      autoReleaseAt: completed.autoReleaseAt?.toISOString() ?? null,
    };
  }
  const mine = state.signatures.find((s) => s.role === 'customer');
  const theirs = state.signatures.find((s) => s.role === 'vendor');
  const contract = state.contract;
  if (mine?.status === 'declined' || theirs?.status === 'declined') {
    // A change can still replace the declined version (milestones.md §7a).
    return state.openChange ? reviewChange(state.openChange) : { kind: 'signature_declined' };
  }
  if (contract && contract.status !== 'signed' && mine?.status !== 'signed') {
    return contract.pdfReady
      ? { kind: 'sign_contract', version: contract.version }
      : { kind: 'contract_preparing' };
  }
  if (state.openChange) return reviewChange(state.openChange);

  const disputed = findStatus(milestones, 'issue', 'settling', 'refunding');
  if (disputed) return { kind: 'issue_review', milestoneId: disputed.id };
  if (contract && contract.status !== 'signed') return { kind: 'vendor_signature' };
  if (direct) return directNext(milestones);
  const paying = findStatus(milestones, 'funding');
  if (paying) return { kind: 'finish_payment', milestoneId: paying.id };
  const working = findStatus(milestones, 'funded', 'approved');
  if (working) return { kind: 'work_in_progress', milestoneId: working.id };
  const next = milestones.find((m) => m.status === 'pending');
  if (next && milestones.every((m) => m.position >= next.position || SETTLED.includes(m.status))) {
    return {
      kind: 'fund_milestone',
      milestoneId: next.id,
      amountPaise: String(next.amountPaise),
    };
  }
  return null;
}

/** W6: the next pending milestone is the vendor's to do; nothing is paid here. */
function directNext(milestones: readonly HomeMilestone[]): NextAction | null {
  const next = milestones.find((m) => m.status === 'pending');
  if (next && milestones.every((m) => m.position >= next.position || m.status === 'approved')) {
    return { kind: 'work_in_progress', milestoneId: next.id };
  }
  return null;
}

const reviewChange = (change: { id: string; priceImpactPaise: bigint }): NextAction => ({
  kind: 'review_change',
  changeId: change.id,
  priceImpactPaise: String(change.priceImpactPaise),
});

/** ₹ in Indian grouping, paise shown only when there are some: ₹40,000 or ₹5,310.50. */
export function rupees(paise: bigint): string {
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  const whole = abs / 100n;
  const fraction = abs % 100n;
  const digits = whole.toString();
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  const grouped = rest ? `${rest},${last3}` : last3;
  const paisePart = fraction === 0n ? '' : `.${fraction.toString().padStart(2, '0')}`;
  return `${negative ? '-' : ''}₹${grouped}${paisePart}`;
}

/** "22 Oct", in India Standard Time. */
const shortDate = (at: Date) =>
  new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })
    .format(at)
    .replace('Sept', 'Sep');

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
const sum = (rows: readonly HomeMilestone[]) =>
  rows.reduce((total, m) => total + m.amountPaise, 0n);

export interface HomeMoney {
  /** The live milestones' total: the signed contract's value. */
  totalPaise: bigint;
  heldPaise: bigint;
  releasedPaise: bigint;
  refundedPaise: bigint;
  /** Not paid in yet (pending, or a payment under way). */
  toFundPaise: bigint;
  /** Milestones of a cancelled project that were never paid. */
  cancelledPaise: bigint;
  /** The handover retention (D18) while it has not gone to the vendor. */
  retainedPaise: bigint;
  /** Platform fees paid on top (Q2), apart from the contract's money. */
  feesPaise: bigint;
  /** The money in plain words, one fact per line. */
  lines: string[];
}

function heldLine(m: HomeMilestone): string {
  const base = `${rupees(m.amountPaise)} held for milestone ${m.position}: ${m.title}`;
  switch (m.status) {
    case 'completed':
      return m.autoReleaseAt
        ? `${base}. It goes to the vendor when you approve, or by itself on ${shortDate(m.autoReleaseAt)}.`
        : `${base}. It goes to the vendor when you approve.`;
    case 'approved':
      return `${base}. You approved it; it is on its way to the vendor.`;
    case 'issue':
      return `${base}. It stays held while your issue is reviewed.`;
    case 'refunding':
      return `${base}. It is being refunded to you.`;
    case 'settling':
      return m.hadIssue === false
        ? `${base}. The project was cancelled: the work done goes to the vendor and the rest comes back to you.`
        : `${base}. Your issue was settled in part: some comes back to you and the rest goes to the vendor.`;
    default:
      return `${base}.`;
  }
}

/** H2: every rupee of the live milestones is in exactly one of the buckets, said plainly. */
export function moneyOf(
  milestones: readonly HomeMilestone[],
  vendorName: string,
  escrow = true,
): HomeMoney {
  if (!escrow) return directMoney(milestones, vendorName);
  const by = (...statuses: MilestoneStatus[]) =>
    milestones.filter((m) => statuses.includes(m.status));
  const held = by(...HELD);
  const released = by('released');
  const refunded = by('refunded');
  // A released split: part of its amount came back to the customer (dispute-settlement.md).
  const splitBack = released.reduce(
    (total, m) => total + refundedOfAmount(m, m.splitRefundPaise),
    0n,
  );
  const toFund = by('pending', 'funding');
  const cancelled = by('cancelled');
  const handover = milestones.find((m) => m.kind === 'handover');
  const retained =
    handover && !['released', 'refunded', 'cancelled'].includes(handover.status)
      ? handover
      : undefined;
  const paidIn = milestones.filter((m) => !['pending', 'funding', 'cancelled'].includes(m.status));

  const lines = held.map(heldLine);
  if (released.length > 0) {
    lines.push(
      `${rupees(sum(released) - splitBack)} released to ${vendorName} for ${plural(released.length, 'milestone')}.`,
    );
  }
  if (refunded.length > 0 || splitBack > 0n) {
    lines.push(`${rupees(sum(refunded) + splitBack)} refunded to the way you paid.`);
  }
  if (retained) {
    lines.push(
      `${rupees(retained.amountPaise)} is kept back for handover and goes to the vendor when you sign off the finished work.`,
    );
  }
  if (toFund.length > 0 && cancelled.length === 0) {
    lines.push(`${rupees(sum(toFund))} still to pay, over ${plural(toFund.length, 'milestone')}.`);
  }
  return {
    totalPaise: sum(milestones),
    heldPaise: sum(held),
    releasedPaise: sum(released),
    refundedPaise: sum(refunded),
    toFundPaise: sum(toFund),
    cancelledPaise: sum(cancelled),
    retainedPaise: retained?.amountPaise ?? 0n,
    feesPaise: paidIn.reduce((total, m) => total + m.feePaise + m.feeGstPaise, 0n),
    lines,
  };
}

/** W6 (vendor-workspaces.md): paid to the vendor directly; nothing is held or released here. */
function directMoney(milestones: readonly HomeMilestone[], vendorName: string): HomeMoney {
  const by = (...statuses: MilestoneStatus[]) =>
    milestones.filter((m) => statuses.includes(m.status));
  const approved = by('approved');
  const open = by('pending', 'completed', 'issue');
  const lines = [`You pay ${vendorName} directly; no money is held on this site.`];
  if (approved.length > 0) {
    lines.push(
      `${rupees(sum(approved))} of work approved, over ${plural(approved.length, 'milestone')}.`,
    );
  }
  if (open.length > 0) {
    lines.push(
      `${rupees(sum(open))} of work still to approve, over ${plural(open.length, 'milestone')}.`,
    );
  }
  return {
    totalPaise: sum(milestones),
    heldPaise: 0n,
    releasedPaise: 0n,
    refundedPaise: 0n,
    toFundPaise: 0n,
    cancelledPaise: sum(by('cancelled')),
    retainedPaise: 0n,
    feesPaise: 0n,
    lines,
  };
}

export interface HomeProgress {
  /** The vendor's latest estimate, from its daily updates. */
  reportedPct: number | null;
  /** Where the plan says the work should be today: the share of milestones due by now. */
  plannedPct: number;
  /** The share of the contract value paid out to the vendor. */
  paidOutPct: number;
  milestonesDone: number;
  milestonesTotal: number;
}

const pct = (part: bigint, whole: bigint) => (whole === 0n ? 0 : Number((part * 100n) / whole));

export function progressOf(
  milestones: readonly HomeMilestone[],
  latestReportedPct: number | null,
  now: Date,
): HomeProgress {
  const today = istDate(now);
  const total = sum(milestones);
  return {
    reportedPct: latestReportedPct,
    plannedPct: pct(sum(milestones.filter((m) => m.dueOn <= today)), total),
    paidOutPct: pct(sum(milestones.filter((m) => m.status === 'released')), total),
    milestonesDone: milestones.filter((m) => m.status === 'released').length,
    milestonesTotal: milestones.length,
  };
}

const SCALE = 1000n;
const QUANTITY = /^(\d{1,7})(?:\.(\d{1,3}))?$/;

/** Thousandths of a unit, so sums of decimals are exact. */
function thousandths(quantity: string): bigint {
  const match = QUANTITY.exec(quantity);
  if (!match) return 0n;
  return BigInt(match[1]!) * SCALE + BigInt((match[2] ?? '').padEnd(3, '0') || '0');
}

const decimal = (value: bigint) => {
  const fraction = (value % SCALE).toString().padStart(3, '0').replace(/0+$/, '');
  return fraction ? `${value / SCALE}.${fraction}` : String(value / SCALE);
};

/** Q4: what the updates report, summed by name and unit (names compared without case). */
export function materialsOf(reported: readonly UpdateMaterial[][]): UpdateMaterial[] {
  const totals = new Map<string, { name: string; unit: string; total: bigint }>();
  for (const list of reported) {
    for (const item of list) {
      const key = `${item.name.trim().toLowerCase()}|${item.unit.trim().toLowerCase()}`;
      const entry = totals.get(key) ?? {
        name: item.name.trim(),
        unit: item.unit.trim(),
        total: 0n,
      };
      totals.set(key, { ...entry, total: entry.total + thousandths(item.quantity) });
    }
  }
  return [...totals.values()]
    .map((t) => ({ name: t.name, unit: t.unit, quantity: decimal(t.total) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export { QUANTITY as MATERIAL_QUANTITY };
