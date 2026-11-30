// A business's purchase approvals' pure rules (docs/design/purchasing.md §8, P10 to P13; plan
// TD-05): the business's policy (whether it asks for approval, from what amount, who approves
// besides its owners and up to how much, whether one may approve what one asked for, how far a
// price may rise), the states a request moves through, what exactly was approved (a placement:
// the site, how it is paid, each product's seller, units and amount before GST) and whether what
// is being placed now is still that. No I/O: the service, the routes and the tests share them.
import { stateMachine } from '@platform/kernel';

export const PURCHASE_APPROVAL_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'withdrawn',
  'stale',
  'expired',
  'used',
] as const;
export type PurchaseApprovalStatus = (typeof PURCHASE_APPROVAL_STATUSES)[number];

/**
 * P11: asked (`pending`), then approved or rejected by one with the authority; withdrawn by the
 * one who asked or an owner; `stale` once what it was asked for changed (a new revision, a new
 * request for the same thing); `expired` when its days ran out. An approval is `used` by the one
 * checkout it lets through, and stands again only if that checkout lapses unpaid (stale instead
 * when its subject was asked for again meanwhile).
 */
export const PURCHASE_APPROVAL = stateMachine<PurchaseApprovalStatus>('purchase_approval', {
  pending: ['approved', 'rejected', 'withdrawn', 'stale', 'expired'],
  approved: ['used', 'withdrawn', 'stale', 'expired'],
  used: ['approved', 'stale'],
  rejected: [],
  withdrawn: [],
  stale: [],
  expired: [],
});

/** Those still in play: one at a time for a subject; the waiting ones count against the limit. */
export const LIVE_PURCHASE_APPROVALS = ['pending', 'approved'] as const;

/** `commerce.approvals.expiry_days`' default: days a request, and the approval given, stands. */
export const APPROVAL_EXPIRY_DAYS = 7;
/** `commerce.approvals.max_open`' default: requests a business has waiting at once. */
export const MAX_OPEN_APPROVALS = 50;
/** `commerce.approvals.max_approvers`' default: members a policy names besides the owners. */
export const MAX_POLICY_APPROVERS = 20;
/** The most a policy's body ever names, whatever the setting says (the route's bound). */
export const POLICY_APPROVERS_CEILING = 100;
/** `commerce.approvals.decisions_per_hour`' default: one person's asks and decisions an hour. */
export const APPROVAL_DECISIONS_DEFAULT = 120;
/** The most a price may be let rise: 100%. */
export const MAX_PRICE_TOLERANCE_BPS = 10_000;
export const MAX_APPROVAL_NOTE = 300;
const DAY_MS = 86_400_000;

/** A member, other than an owner, the policy lets approve: delegated authority. */
export interface PolicyApprover {
  userId: string;
  /** The most one purchase may come to (string paise, before GST); null: any amount. */
  limitPaise: string | null;
  /** The business's sites they approve for; null: every site, and purchases for none. */
  contextIds: string[] | null;
}

/** P10: one version of a business's policy. */
export interface PurchasePolicyBody {
  /** Off: the business buys as it did before any policy (purchasing.md §7). */
  enabled: boolean;
  /** A purchase whose goods come to less (string paise, before GST) needs no approval; `0`: all. */
  approvalFromPaise: string;
  /** Whether the member who asked may approve their own request. */
  selfApproval: boolean;
  /**
   * How far a product's amount may rise above what was approved before the approval is stale, in
   * basis points; 0: any rise. A lower price is never stale.
   */
  priceToleranceBps: number;
  approvers: PolicyApprover[];
}

/** What applies to a business that never saved a policy: nothing is asked. */
export const NO_POLICY: PurchasePolicyBody = {
  enabled: false,
  approvalFromPaise: '0',
  selfApproval: false,
  priceToleranceBps: 0,
  approvers: [],
};

const PAISE = /^(0|[1-9][0-9]{0,15})$/;

/** What is wrong with a policy's body, in words; none when it may be saved. */
export function policyProblems(body: PurchasePolicyBody, maxApprovers: number): string[] {
  const problems: string[] = [];
  if (!PAISE.test(body.approvalFromPaise)) problems.push('approvalFromPaise is whole paise');
  if (
    !Number.isInteger(body.priceToleranceBps) ||
    body.priceToleranceBps < 0 ||
    body.priceToleranceBps > MAX_PRICE_TOLERANCE_BPS
  ) {
    problems.push(`priceToleranceBps is between 0 and ${MAX_PRICE_TOLERANCE_BPS}`);
  }
  if (body.approvers.length > maxApprovers) {
    problems.push(`a policy names at most ${maxApprovers} approvers`);
  }
  if (new Set(body.approvers.map((a) => a.userId)).size !== body.approvers.length) {
    problems.push('an approver is named twice');
  }
  for (const approver of body.approvers) {
    if (approver.limitPaise !== null && !PAISE.test(approver.limitPaise)) {
      problems.push('an approver’s limit is whole paise');
    }
    if (approver.contextIds !== null && approver.contextIds.length === 0) {
      problems.push('an approver’s sites name at least one, or none at all for every site');
    }
  }
  return problems;
}

/** P10: whether a purchase of this amount (goods before GST) waits for approval. */
export const needsApproval = (policy: PurchasePolicyBody, amountPaise: bigint): boolean =>
  policy.enabled && amountPaise >= BigInt(policy.approvalFromPaise);

/** A member as an approval reads them. */
export interface ApprovalMember {
  userId: string;
  /** An owner of the business: approves by role (`org:purchases:approve`), without a limit. */
  owner: boolean;
}

export const AUTHORITY_REFUSALS = [
  'own_request',
  'not_approver',
  'other_site',
  'over_limit',
] as const;
export type AuthorityRefusal = (typeof AUTHORITY_REFUSALS)[number];

/** What an approval is asked for, as authority reads it. */
export interface AuthorityAsk {
  requestedBy: string;
  amountPaise: bigint;
  /** The business's site it is for; null when it names none. */
  contextId: string | null;
}

/**
 * P10, P12: as whom a member may decide a request, or why not. Never their own request unless the
 * policy allows it; an owner any amount, at any site; a member the policy names within their
 * limit and their sites (one scoped to sites approves nothing that names no site).
 */
export function authorityOf(
  policy: PurchasePolicyBody,
  member: ApprovalMember,
  ask: AuthorityAsk,
): { as: 'owner' | 'delegate' } | { refused: AuthorityRefusal } {
  if (!policy.selfApproval && member.userId === ask.requestedBy) return { refused: 'own_request' };
  if (member.owner) return { as: 'owner' };
  const named = policy.approvers.find((a) => a.userId === member.userId);
  if (!named) return { refused: 'not_approver' };
  if (
    named.contextIds !== null &&
    (ask.contextId === null || !named.contextIds.includes(ask.contextId))
  ) {
    return { refused: 'other_site' };
  }
  if (named.limitPaise !== null && ask.amountPaise > BigInt(named.limitPaise)) {
    return { refused: 'over_limit' };
  }
  return { as: 'delegate' };
}

/** How a purchase is paid: at the checkout, or from the business's trade credit line. */
export const PAY_WITH = ['checkout', 'trade_credit', 'supplier_credit'] as const;
export type PayWith = (typeof PAY_WITH)[number];

/** One product of a placement, from one seller. */
export interface PlacementLine {
  variantId: string;
  sellerOrgId: string;
  quantity: number;
  /** All its units before GST, net of the seller's and the tier's discounts (string paise). */
  amountPaise: string;
  /** A sample of the product (samples.md S1), only when it is one. */
  sample?: true;
}

/** P11: what an approval is for, and what a take or a checkout is about to place. */
export interface Placement {
  /** The business's site it is delivered to; null when it names none. */
  contextId: string | null;
  city: string;
  pincode: string | null;
  /** How it is paid; undefined where that is not chosen yet (a take). */
  payWith?: PayWith | undefined;
  lines: PlacementLine[];
}

const lineKey = (l: PlacementLine) => `${l.variantId}${l.sample ? ':sample' : ''}`;

/** A placement's lines with one line per product and seller, in a fixed order. */
export function mergedLines(lines: readonly PlacementLine[]): PlacementLine[] {
  const merged = new Map<string, PlacementLine>();
  for (const line of lines) {
    const key = `${lineKey(line)}|${line.sellerOrgId}`;
    const kept = merged.get(key);
    merged.set(
      key,
      kept
        ? {
            ...kept,
            quantity: kept.quantity + line.quantity,
            amountPaise: String(BigInt(kept.amountPaise) + BigInt(line.amountPaise)),
          }
        : { ...line },
    );
  }
  const keys = [...merged.keys()].sort();
  return keys.map((key) => merged.get(key)!);
}

/** A placement's goods before GST: what the policy's amounts and limits are read against. */
export const amountOf = (placement: Pick<Placement, 'lines'>): bigint =>
  placement.lines.reduce((sum, l) => sum + BigInt(l.amountPaise), 0n);

/** Whether two placements name the same products, whatever their sellers, units and amounts. */
export function sameProducts(
  one: readonly PlacementLine[],
  other: readonly PlacementLine[],
): boolean {
  const mine = new Set(one.map(lineKey));
  const theirs = new Set(other.map(lineKey));
  return mine.size === theirs.size && [...mine].every((key) => theirs.has(key));
}

/** A city as two records name it: case, spacing and punctuation aside. */
const cityKey = (city: string) =>
  city
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

export const STALE_REASONS = ['site', 'terms', 'lines', 'supplier', 'quantity', 'price'] as const;
export type StaleReason = (typeof STALE_REASONS)[number];

function bySeller(lines: readonly PlacementLine[]): Map<string, Map<string, PlacementLine>> {
  const out = new Map<string, Map<string, PlacementLine>>();
  for (const line of mergedLines(lines)) {
    const sellers = out.get(lineKey(line)) ?? new Map<string, PlacementLine>();
    sellers.set(line.sellerOrgId, line);
    out.set(lineKey(line), sellers);
  }
  return out;
}

/**
 * P13: why what is being placed is no longer what was approved; null while it still is. The
 * site (the same site of the business, at the same PIN code; without a PIN code, the same city);
 * how it is paid, once chosen; the same products, each from the same sellers for the same units;
 * and no product's amount more than `toleranceBps` above what was approved (0: any rise). A
 * product that costs less is the same purchase.
 */
export function staleReason(
  approved: Placement,
  placed: Placement,
  toleranceBps: number,
): StaleReason | null {
  const sameSite =
    approved.contextId === placed.contextId &&
    (approved.pincode !== null
      ? approved.pincode === placed.pincode
      : cityKey(approved.city) === cityKey(placed.city));
  if (!sameSite) return 'site';
  if (placed.payWith !== undefined && approved.payWith !== placed.payWith) return 'terms';
  const was = bySeller(approved.lines);
  const now = bySeller(placed.lines);
  if (was.size !== now.size || [...now.keys()].some((key) => !was.has(key))) return 'lines';
  const pairs = [...now.entries()].map(([key, sellers]) => [sellers, was.get(key)!] as const);
  const sameSellers = pairs.every(
    ([sellers, old]) => sellers.size === old.size && [...sellers.keys()].every((s) => old.has(s)),
  );
  if (!sameSellers) return 'supplier';
  const lines = pairs.flatMap(([sellers, old]) =>
    [...sellers.entries()].map(([seller, line]) => [line, old.get(seller)!] as const),
  );
  if (lines.some(([line, old]) => line.quantity !== old.quantity)) return 'quantity';
  const risen = lines.some(
    ([line, old]) =>
      BigInt(line.amountPaise) * 10_000n > BigInt(old.amountPaise) * BigInt(10_000 + toleranceBps),
  );
  return risen ? 'price' : null;
}

/** P11: when a request asked `at` stops standing, approved or not. */
export const approvalExpiry = (at: Date, days: number): Date =>
  new Date(at.getTime() + days * DAY_MS);

/**
 * P11: a request's state as it reads now: one still in play past its days is `expired`, whether
 * or not anything wrote that down yet.
 */
export function standingOfApproval(
  approval: { status: PurchaseApprovalStatus; expiresAt: Date },
  now: Date,
): PurchaseApprovalStatus {
  const live = approval.status === 'pending' || approval.status === 'approved';
  return live && approval.expiresAt.getTime() <= now.getTime() ? 'expired' : approval.status;
}

/**
 * TD-27 (rate-agreements.md A6): `call_off`, a call-off against a rate agreement. FG-23
 * (off-platform-purchases.md O-P4): `outside_po`, an order to a supplier outside the platform.
 */
export const APPROVAL_SUBJECTS = ['saved_purchase', 'rfq', 'call_off', 'outside_po'] as const;
export type ApprovalSubjectKind = (typeof APPROVAL_SUBJECTS)[number];

/** What a request is about: a saved purchase at one revision, an RFQ's chosen bids, a call-off. */
export interface ApprovalSubject {
  kind: ApprovalSubjectKind;
  id: string;
  /** A saved purchase's revision; null for an RFQ and a call-off. */
  revision: number | null;
}
