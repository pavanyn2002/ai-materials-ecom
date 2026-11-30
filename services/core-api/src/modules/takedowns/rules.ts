// Takedown rules (docs/design/intermediary-takedowns.md §2, §6): the kinds of order, the content
// they name, the order's states, its deadline and the queue's order. Pure, so tested without a
// database. An engineering reading of the IT Rules 2021, not legal advice.
import { stateMachine } from '@platform/kernel';

/**
 * r.3(1)(d): a court's order or a notice from the appropriate Government or its agency (36 hours);
 * r.3(2)(b): an individual's complaint about intimate images or impersonation (24 hours).
 */
export const TAKEDOWN_KINDS = ['court_order', 'government_order', 'individual_complaint'] as const;
export type TakedownKind = (typeof TAKEDOWN_KINDS)[number];

/** Which clock a kind runs on: the orders' (r.3(1)(d)) or the complaints' (r.3(2)(b)). */
export const CLOCK_OF: Record<TakedownKind, 'order' | 'complaint'> = {
  court_order: 'order',
  government_order: 'order',
  individual_complaint: 'complaint',
};

export const TAKEDOWN_STATUSES = ['open', 'actioned', 'closed'] as const;
export type TakedownStatus = (typeof TAKEDOWN_STATUSES)[number];

/** T5: open while content waits, actioned once none does, closed with the reply. */
export const TAKEDOWN = stateMachine<TakedownStatus>('takedown_order', {
  open: ['actioned', 'closed'],
  actioned: ['open', 'closed'],
  closed: [],
});

export const OUTCOMES = ['complied', 'declined'] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** The content an order may name, each by its owning module's id (§5). */
export const TARGET_KINDS = ['review', 'portfolio_photo', 'gallery', 'listing', 'message'] as const;
export type TargetKind = (typeof TARGET_KINDS)[number];

/** Each kind's id prefix: a gallery is its project's. */
export const TARGET_PREFIX: Record<TargetKind, string> = {
  review: 'rev',
  portfolio_photo: 'pfi',
  gallery: 'prj',
  listing: 'cpi',
  message: 'cmg',
};

export const TARGET_STATUSES = ['pending', 'removed', 'not_found'] as const;
export type TargetStatus = (typeof TARGET_STATUSES)[number];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';

/** Whether a reference is an id of the kind's module. */
export const isTargetRef = (kind: TargetKind, ref: string): boolean =>
  new RegExp(`^${TARGET_PREFIX[kind]}_${ULID}$`).test(ref);

/** The kind an id names, from its prefix; null for anything else. */
export function targetKindOf(ref: string): TargetKind | null {
  return TARGET_KINDS.find((kind) => isTargetRef(kind, ref)) ?? null;
}

export const MAX_TARGETS = 25;
export const MAX_SOURCE = 200;
export const MAX_REFERENCE = 100;
export const MAX_DETAILS = 2000;
export const MAX_REQUESTER_NAME = 200;
export const MAX_CONTACT = 300;
export const MAX_LOCATOR = 500;
export const MAX_REPLY = 4000;
export const MIN_REPLY = 10;
export const SWEEP_BATCH = 100;
/** A received-at this far ahead of the clock is a mistake, not clock skew. */
export const FUTURE_SKEW_MS = 5 * 60_000;

/** The shipped hours (the settings' defaults): r.3(1)(d) and r.3(2)(b). CA/lawyer to confirm. */
export const ORDER_HOURS = 36;
export const COMPLAINT_HOURS = 24;
/** r.3(1)(g): preserve removed content and its records at least 180 days. */
export const RETAIN_DAYS = 180;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** T1: the deadline from receipt, by the hours the kind's clock allowed then. */
export const dueAt = (receivedAt: Date, hours: number): Date =>
  new Date(receivedAt.getTime() + hours * HOUR_MS);

/** T4: when an order closed at `repliedAt` is purged of its evidence and requester. */
export const purgeAfter = (repliedAt: Date, retainDays: number): Date =>
  new Date(repliedAt.getTime() + retainDays * DAY_MS);

/** Still waiting at or past its deadline. */
export const isOverdue = (order: { status: TakedownStatus; dueAt: Date }, now: Date): boolean =>
  order.status === 'open' && order.dueAt.getTime() <= now.getTime();

/**
 * The queue's order (§4): overdue first, then open by deadline, then actioned (awaiting the reply)
 * by deadline; closed ones last, newest reply first. Ties by id, so the order is stable. A new
 * array: the input is not changed.
 */
export function queueOrder<
  T extends { id: string; status: TakedownStatus; dueAt: Date; repliedAt: Date | null },
>(orders: readonly T[], now: Date): T[] {
  const rank = (o: T) =>
    o.status === 'closed' ? 3 : o.status === 'actioned' ? 2 : isOverdue(o, now) ? 0 : 1;
  return [...orders].sort((a, b) => {
    const byRank = rank(a) - rank(b);
    if (byRank !== 0) return byRank;
    if (a.status === 'closed') {
      const byReply = (b.repliedAt?.getTime() ?? 0) - (a.repliedAt?.getTime() ?? 0);
      if (byReply !== 0) return byReply;
    } else {
      const byDue = a.dueAt.getTime() - b.dueAt.getTime();
      if (byDue !== 0) return byDue;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/** T5: the status once every target is as given; a closed order stays closed. */
export function statusAfter(
  current: TakedownStatus,
  targets: readonly { status: TargetStatus }[],
): TakedownStatus {
  if (current === 'closed') return 'closed';
  return targets.some((t) => t.status === 'pending') ? 'open' : 'actioned';
}

/** T5: why the reply cannot close the order now; null when it can. */
export function replyProblem(
  status: TakedownStatus,
  outcome: Outcome,
  targets: readonly { status: TargetStatus }[],
): 'TAKEDOWN_CLOSED' | 'TAKEDOWN_PENDING' | 'TAKEDOWN_REMOVED' | null {
  if (status === 'closed') return 'TAKEDOWN_CLOSED';
  if (outcome === 'complied' && targets.some((t) => t.status === 'pending'))
    return 'TAKEDOWN_PENDING';
  if (outcome === 'declined' && targets.some((t) => t.status === 'removed'))
    return 'TAKEDOWN_REMOVED';
  return null;
}

/** What a target's module says it did (T3): removed now, or nothing there to remove. */
export interface RemovalResult {
  outcome: 'removed' | 'not_found';
  /** What was removed (T4); null when nothing was. */
  evidence: Record<string, unknown> | null;
}

/** The note a review's author and a listing's seller read (reviews.md R6, offers.md M2). */
export const REMOVAL_NOTE = 'Removed under a legal order or complaint.';
