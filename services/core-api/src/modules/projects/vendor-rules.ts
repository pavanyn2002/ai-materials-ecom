// The vendor's side of a project (docs/design/pro-app.md §3.2–§3.4, V3, V4, V6): the one next
// action, the money in buckets and plain words, and the guaranteed lead trial. Pure, so each row
// of the design's tables is a unit test.
import { istDate } from '@platform/kernel';
import { rupees } from './home-rules';
import type { ProjectPath, ProjectStatus } from './rules';
import type { MilestoneStatus } from './schema';
import { refundedOfAmount } from './split';

export interface VendorMilestone {
  id: string;
  position: number;
  title: string;
  kind: 'work' | 'handover';
  amountPaise: bigint;
  /** The fee and its GST, for a split's shares; zero when absent. */
  feePaise?: bigint | undefined;
  feeGstPaise?: bigint | undefined;
  status: MilestoneStatus;
  autoReleaseAt: Date | null;
  releasedAt: Date | null;
  /** A split's refund (dispute-settlement.md); null or absent otherwise. */
  splitRefundPaise?: bigint | null | undefined;
}

export interface VendorJobState {
  status: ProjectStatus;
  path: ProjectPath;
  /** This organisation's place on the shortlist; null once contracted without one. */
  invitation: { status: 'proposed' | 'invited' | 'declined' | 'removed'; accepted: boolean } | null;
  /** True when this organisation is the contracted vendor. */
  contracted: boolean;
  /** The latest version this organisation sent that still counts (P3). */
  quote?: { version: number; totalPaise: bigint; status: string };
  contract?: {
    version: number;
    status: 'generated' | 'signing' | 'signed' | 'terminated';
    pdfReady: boolean;
  };
  signatures: { role: 'customer' | 'vendor'; status: 'pending' | 'signed' | 'declined' }[];
  /** Live milestones (not superseded), in order. */
  milestones: VendorMilestone[];
  openChange: boolean;
}

export type VendorNextAction =
  | { kind: 'respond' }
  | { kind: 'send_quote' }
  | { kind: 'customer_choosing' }
  | { kind: 'quote_sent'; version: number; totalPaise: string }
  | { kind: 'issue_open'; milestoneId: string; title: string }
  | { kind: 'sign_contract'; version: number }
  | { kind: 'contract_preparing' }
  | { kind: 'complete_milestone'; milestoneId: string; title: string; amountPaise: string }
  | { kind: 'awaiting_approval'; milestoneId: string; autoReleaseAt: string | null }
  | { kind: 'change_open' }
  | { kind: 'customer_signature' }
  | { kind: 'awaiting_funding'; milestoneId: string; amountPaise: string }
  | { kind: 'completed' }
  | { kind: 'closed' };

/** How a next action reads at a glance (ui-direction.md §4: colour has one job each). */
export type Tone = 'you' | 'waiting' | 'problem' | 'done';

export const TONES: Record<VendorNextAction['kind'], Tone> = {
  respond: 'you',
  send_quote: 'you',
  customer_choosing: 'waiting',
  quote_sent: 'waiting',
  issue_open: 'problem',
  sign_contract: 'you',
  contract_preparing: 'waiting',
  complete_milestone: 'you',
  awaiting_approval: 'waiting',
  change_open: 'waiting',
  customer_signature: 'waiting',
  awaiting_funding: 'waiting',
  completed: 'done',
  closed: 'done',
};

const find = (milestones: readonly VendorMilestone[], ...statuses: MilestoneStatus[]) =>
  milestones.find((m) => statuses.includes(m.status));

/** Before a contract with this organisation (§3.2, first rows). */
function invited(state: VendorJobState): VendorNextAction {
  const { invitation } = state;
  const open = state.status !== 'cancelled' && state.status !== 'completed';
  if (!invitation || invitation.status !== 'invited' || !open || state.status === 'contracted') {
    return { kind: 'closed' };
  }
  if (state.path === 'package') return { kind: 'customer_choosing' };
  if (state.quote) {
    return {
      kind: 'quote_sent',
      version: state.quote.version,
      totalPaise: String(state.quote.totalPaise),
    };
  }
  return invitation.accepted ? { kind: 'send_quote' } : { kind: 'respond' };
}

/** V4: the one thing the vendor should do or know next on a job. */
export function vendorNextAction(state: VendorJobState): VendorNextAction {
  if (!state.contracted) return invited(state);
  if (state.status === 'completed') return { kind: 'completed' };
  if (state.status === 'cancelled') return { kind: 'closed' };

  const { milestones, contract } = state;
  const disputed = find(milestones, 'issue', 'settling', 'refunding');
  if (disputed) return { kind: 'issue_open', milestoneId: disputed.id, title: disputed.title };

  const mine = state.signatures.find((s) => s.role === 'vendor');
  const theirs = state.signatures.find((s) => s.role === 'customer');
  if (contract && contract.status !== 'signed' && mine?.status !== 'signed') {
    if (mine?.status === 'declined' || theirs?.status === 'declined') return { kind: 'closed' };
    return contract.pdfReady
      ? { kind: 'sign_contract', version: contract.version }
      : { kind: 'contract_preparing' };
  }
  const working = find(milestones, 'funded');
  if (working) {
    return {
      kind: 'complete_milestone',
      milestoneId: working.id,
      title: working.title,
      amountPaise: String(working.amountPaise),
    };
  }
  const proven = find(milestones, 'completed');
  if (proven) {
    return {
      kind: 'awaiting_approval',
      milestoneId: proven.id,
      autoReleaseAt: proven.autoReleaseAt?.toISOString() ?? null,
    };
  }
  if (state.openChange) return { kind: 'change_open' };
  if (contract && contract.status !== 'signed') return { kind: 'customer_signature' };
  const next = find(milestones, 'funding', 'pending');
  if (next) {
    return {
      kind: 'awaiting_funding',
      milestoneId: next.id,
      amountPaise: String(next.amountPaise),
    };
  }
  // Approved and waiting for Payments' release event: nothing to do but wait.
  const approved = find(milestones, 'approved');
  if (approved) {
    return { kind: 'awaiting_approval', milestoneId: approved.id, autoReleaseAt: null };
  }
  return { kind: 'closed' };
}

export interface JobMoney {
  totalPaise: bigint;
  heldPaise: bigint;
  releasedPaise: bigint;
  refundedPaise: bigint;
  upcomingPaise: bigint;
  /** Held money that goes to the vendor within the next 7 days unless an issue is raised. */
  releasingSoonPaise: bigint;
}

const BUCKETS = {
  held: ['funded', 'completed', 'approved', 'issue', 'settling'],
  released: ['released'],
  refunded: ['refunding', 'refunded'],
  upcoming: ['pending', 'funding'],
} as const satisfies Record<string, readonly MilestoneStatus[]>;

/** Which bucket a live milestone's money is in (V3); null for cancelled or superseded ones. */
export function bucketOf(status: MilestoneStatus): keyof typeof BUCKETS | null {
  for (const [bucket, statuses] of Object.entries(BUCKETS)) {
    if ((statuses as readonly MilestoneStatus[]).includes(status)) {
      return bucket as keyof typeof BUCKETS;
    }
  }
  return null;
}

const WEEK_MS = 7 * 86_400_000;

/** V3: every rupee of the job's live milestones in exactly one bucket. */
export function jobMoney(milestones: readonly VendorMilestone[], now: Date): JobMoney {
  const money: JobMoney = {
    totalPaise: 0n,
    heldPaise: 0n,
    releasedPaise: 0n,
    refundedPaise: 0n,
    upcomingPaise: 0n,
    releasingSoonPaise: 0n,
  };
  for (const m of milestones) {
    const bucket = bucketOf(m.status);
    if (!bucket) continue;
    money.totalPaise += m.amountPaise;
    // A released split: the part that went back to the customer is refunded, not released.
    const back = bucket === 'released' ? refundedOfAmount(m, m.splitRefundPaise) : 0n;
    money[`${bucket}Paise`] += m.amountPaise - back;
    money.refundedPaise += back;
    const soon =
      m.status === 'approved' ||
      (m.status === 'completed' &&
        m.autoReleaseAt !== null &&
        m.autoReleaseAt.getTime() - now.getTime() <= WEEK_MS);
    if (soon) money.releasingSoonPaise += m.amountPaise;
  }
  return money;
}

/** "22 Oct", in India Standard Time. */
const shortDate = (at: Date) =>
  new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })
    .format(at)
    .replace('Sept', 'Sep');

/** §3.2: a milestone's money for the vendor, in one sentence. */
export function vendorMoneyLine(m: VendorMilestone, isNext: boolean): string {
  const amount = rupees(m.amountPaise);
  switch (m.status) {
    case 'pending':
      return isNext
        ? `${amount}: waiting for the customer to fund it.`
        : `${amount}: funded after the milestones before it.`;
    case 'funding':
      return `The customer is paying ${amount}.`;
    case 'funded':
      return `${amount} held for you. Finish the work and add photo proof.`;
    case 'completed':
      return m.autoReleaseAt
        ? `${amount} held. Released when the customer approves, or by itself on ${shortDate(m.autoReleaseAt)}.`
        : `${amount} held. Released when the customer approves.`;
    case 'approved':
      return `${amount} approved; on its way to you.`;
    case 'issue':
      return `${amount} frozen: the customer raised an issue. We are reviewing it.`;
    case 'settling':
      return `${amount}: the issue was settled in part. Part goes back to the customer; the rest is released to you once that refund is done.`;
    case 'refunding':
      return `${amount} going back to the customer.`;
    case 'refunded':
      return `${amount} refunded to the customer.`;
    case 'released':
      return m.releasedAt
        ? `${amount} released to you on ${shortDate(m.releasedAt)}.`
        : `${amount} released to you.`;
    case 'cancelled':
      return `${amount}: cancelled with the project.`;
    case 'superseded':
      return `${amount}: replaced by a changed contract.`;
  }
}

/** The first pending milestone that every earlier one allows to be funded (M2). */
export function nextToFund(milestones: readonly VendorMilestone[]): string | null {
  const next = milestones.find((m) => m.status === 'pending' || m.status === 'funding');
  return next?.id ?? null;
}

/**
 * Whether today's daily update is still due: a signed, contracted job with work under way
 * (a funded milestone) and no update for today's IST date yet.
 */
export function updateDue(
  state: Pick<VendorJobState, 'contracted' | 'status' | 'contract' | 'milestones'>,
  lastWorkDate: string | null,
  now: Date,
): boolean {
  return (
    state.contracted &&
    state.status === 'contracted' &&
    state.contract?.status === 'signed' &&
    state.milestones.some((m) => m.status === 'funded') &&
    lastWorkDate !== istDate(now)
  );
}

/** §3.4, Q1: the guaranteed lead trial's defaults. */
export const TRIAL_DAYS = 60;
export const TRIAL_LEADS = 5;
const DAY_MS = 86_400_000;

export type TrialStatus = 'none' | 'active' | 'met' | 'ended_short';

export interface LeadTrial {
  status: TrialStatus;
  /** The trial's length in force. */
  trialDays: number;
  leadsGuaranteed: number;
  leadsReceived: number;
  startedAt: Date | null;
  endsAt: Date | null;
  daysLeft: number;
}

/**
 * V6: a vendor verified within the last 60 days is in its trial until it has had 5 invitations.
 * Only invitations sent after verification count.
 */
export function leadTrial(
  verifiedAt: Date | null,
  invitedAts: readonly Date[],
  now: Date,
  rule: { days: number; leads: number } = { days: TRIAL_DAYS, leads: TRIAL_LEADS },
): LeadTrial {
  const base = { trialDays: rule.days, leadsGuaranteed: rule.leads };
  if (!verifiedAt) {
    return {
      ...base,
      status: 'none',
      leadsReceived: 0,
      startedAt: null,
      endsAt: null,
      daysLeft: 0,
    };
  }
  const endsAt = new Date(verifiedAt.getTime() + rule.days * DAY_MS);
  const received = invitedAts.filter(
    (at) => at.getTime() >= verifiedAt.getTime() && at.getTime() < endsAt.getTime(),
  ).length;
  const daysLeft = Math.max(0, Math.ceil((endsAt.getTime() - now.getTime()) / DAY_MS));
  const status: TrialStatus =
    received >= rule.leads ? 'met' : now.getTime() >= endsAt.getTime() ? 'ended_short' : 'active';
  return {
    ...base,
    status,
    leadsReceived: Math.min(received, rule.leads),
    startedAt: verifiedAt,
    endsAt,
    daysLeft: status === 'active' ? daysLeft : 0,
  };
}
