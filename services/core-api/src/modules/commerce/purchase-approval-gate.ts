// The one check on a business's purchase about to be placed (docs/design/purchasing.md §8, P12,
// P13; plan TD-05), and what follows from it: asked by the take of a saved purchase and by
// every checkout bought for the business (the cart's, an RFQ's order, a job's purchase; a
// scheduled reorder and an order bought again end in the cart's). A business with no policy, or
// one switched off, is asked nothing. The check reads Identity's members, so it runs before any
// transaction (ADR-0023); using an approval up, and letting it stand again, run in the checkout's.
import { AppError, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, desc, eq, gt, inArray } from 'drizzle-orm';
import {
  amountOf,
  authorityOf,
  LIVE_PURCHASE_APPROVALS,
  mergedLines,
  needsApproval,
  PURCHASE_APPROVAL,
  sameProducts,
  staleReason,
  standingOfApproval,
  type ApprovalSubject,
  type Placement,
  type PurchaseApprovalStatus,
  type StaleReason,
} from './purchase-approval-rules';
import type { PolicyInForce, PurchasePolicies } from './purchase-policies';
import { commercePurchaseApprovals, type PurchaseApproval } from './schema-purchase-approvals';
import { commerceCallOffs } from './schema-rate-agreements';
import { commerceSavedPurchases } from './schema-saved-purchases';
import { orderStore, type Actor } from './store';

/** The role that approves without being named (Identity's `org:purchases:approve`). */
const OWNER_ROLE = 'owner';
/** Approvals a check reads at most: a business's live ones, the newest first. */
const CHECK_CANDIDATES = 200;

const a = commercePurchaseApprovals;
const target = (id: string) => ({ type: 'purchase_approval', id });

export const approvalStale = (reason: StaleReason | 'status', approvalId?: string) =>
  new AppError(
    'PURCHASE_APPROVAL_STALE',
    409,
    'What is being bought is no longer what was approved; ask for approval again.',
    { reason, ...(approvalId ? { approvalId } : {}) },
  );

/** One move of a request along P11, with its audit row; shared by its decisions and the gate. */
export function approvalMoves(db: Db, clock: Clock) {
  const { audit } = orderStore(db, clock);

  async function move(
    tx: Tx,
    current: PurchaseApproval,
    to: PurchaseApprovalStatus,
    actor: Actor | null,
    set: Partial<PurchaseApproval> = {},
    after: Record<string, unknown> = {},
  ): Promise<PurchaseApproval> {
    PURCHASE_APPROVAL.assert(current.status, to);
    const [row] = await tx
      .update(a)
      .set({ ...set, status: to, version: current.version + 1, updatedAt: clock.now() })
      .where(eq(a.id, current.id))
      .returning();
    await audit(tx, actor, `commerce.purchase_approval.${to}`, target(current.id), {
      from: current.status,
      subjectKind: current.subjectKind,
      subjectId: current.subjectId,
      ...after,
    });
    return row!;
  }

  /** A subject's requests still in play, locked. */
  const liveOf = (tx: Tx, subject: Pick<ApprovalSubject, 'kind' | 'id'>) =>
    tx
      .select()
      .from(a)
      .where(
        and(
          eq(a.subjectKind, subject.kind),
          eq(a.subjectId, subject.id),
          inArray(a.status, [...LIVE_PURCHASE_APPROVALS]),
        ),
      )
      .for('update');

  return { audit, move, liveOf, target };
}

export type ApprovalMoves = ReturnType<typeof approvalMoves>;

export function createPurchaseApprovalGate(deps: {
  db: Db;
  clock: Clock;
  policies: Pick<PurchasePolicies, 'policyOf' | 'membersOf' | 'lockOrg'>;
  moves: Pick<ApprovalMoves, 'move' | 'liveOf'>;
}) {
  const { db, clock, policies } = deps;
  const { move, liveOf } = deps.moves;

  /**
   * P12: the member who approved still has the authority, asked of Identity and the policy in
   * force now: still an active member; an owner still an owner; one the policy named still named,
   * within their limit and sites; and not the requester where the policy forbids that now.
   */
  async function assertStands(
    orgId: string,
    policy: PolicyInForce,
    approval: PurchaseApproval,
    amountPaise: bigint,
  ): Promise<void> {
    const members = await policies.membersOf(orgId);
    const member = members.find((m) => m.userId === approval.decidedBy);
    const authority = member
      ? authorityOf(
          policy.body,
          { userId: member.userId, owner: member.role === OWNER_ROLE },
          {
            requestedBy: approval.requestedBy,
            amountPaise: amountPaise > approval.amountPaise ? amountPaise : approval.amountPaise,
            contextId: approval.procurementContextId,
          },
        )
      : { refused: 'not_approver' as const };
    if ('refused' in authority) {
      throw new AppError(
        'PURCHASE_APPROVAL_REVOKED',
        409,
        'The member who approved this purchase may no longer approve it; ask for approval again.',
        { approvalId: approval.id, reason: authority.refused },
      );
    }
  }

  /** An approval read before a transaction is still approved and in time, under its lock. */
  async function lockApproved(tx: Tx, approvalId: string): Promise<PurchaseApproval> {
    const [row] = await tx.select().from(a).where(eq(a.id, approvalId)).for('update');
    if (!row || standingOfApproval(row, clock.now()) !== 'approved') {
      throw approvalStale('status', approvalId);
    }
    return row;
  }

  /**
   * P13: whether what an approval was given for has changed since: a saved purchase saved again
   * (another revision), withdrawn or gone. An RFQ's order is read against its bids when placed.
   */
  async function subjectMoved(tx: Tx, approval: PurchaseApproval): Promise<boolean> {
    // Batch 10 review L1: a call-off cancelled (its agreement no longer in force) is gone.
    if (approval.subjectKind === 'call_off') {
      const [callOff] = await tx
        .select({ status: commerceCallOffs.status })
        .from(commerceCallOffs)
        .where(eq(commerceCallOffs.id, approval.subjectId));
      return !callOff || callOff.status === 'cancelled';
    }
    if (approval.subjectKind !== 'saved_purchase') return false;
    const [purchase] = await tx
      .select({
        revision: commerceSavedPurchases.revision,
        status: commerceSavedPurchases.status,
      })
      .from(commerceSavedPurchases)
      .where(eq(commerceSavedPurchases.id, approval.subjectId));
    return (
      !purchase || purchase.revision !== approval.subjectRevision || purchase.status === 'withdrawn'
    );
  }

  /** An approval in time for exactly this placement, where the policy asks none of it now. */
  async function unneeded(
    orgId: string,
    placed: Placement,
    subject?: Pick<ApprovalSubject, 'kind' | 'id'> | undefined,
  ): Promise<string | null> {
    const policy = await policies.policyOf(orgId);
    if (policy.version === 0) return null;
    const placement: Placement = { ...placed, lines: mergedLines(placed.lines) };
    if (needsApproval(policy.body, amountOf(placement))) return null;
    const rows = await db
      .select()
      .from(a)
      .where(
        and(
          eq(a.buyerOrgId, orgId),
          eq(a.status, 'approved'),
          gt(a.expiresAt, clock.now()),
          subject ? eq(a.subjectKind, subject.kind) : undefined,
          subject ? eq(a.subjectId, subject.id) : undefined,
        ),
      )
      .orderBy(desc(a.requestedAt))
      .limit(CHECK_CANDIDATES);
    const same = rows.find(
      (row) => staleReason(row.snapshot, placement, policy.body.priceToleranceBps) === null,
    );
    return same?.id ?? null;
  }

  return {
    /**
     * The one check (P12, P13), asked wherever a business's purchase is about to be placed,
     * before anything is priced to pay or held. Null: the policy asks for no approval of it (no
     * policy, switched off, or under its amount). Otherwise the id of the approval that lets
     * exactly this through: approved, in time, for the same site, payment, products, sellers and
     * units, at no more than the tolerance above its amounts, by a member who may still approve
     * it. With `subject`, only that subject's approval at that revision counts (a take). 409
     * `PURCHASE_APPROVAL_REQUIRED` (none), `PURCHASE_APPROVAL_PENDING` (not decided yet),
     * `PURCHASE_APPROVAL_STALE` (it changed, with what), `PURCHASE_APPROVAL_REVOKED`.
     */
    async check(
      orgId: string,
      placed: Placement,
      subject?: ApprovalSubject | undefined,
    ): Promise<string | null> {
      const policy = await policies.policyOf(orgId);
      const placement: Placement = { ...placed, lines: mergedLines(placed.lines) };
      const amountPaise = amountOf(placement);
      if (!needsApproval(policy.body, amountPaise)) return null;
      const rows = await db
        .select()
        .from(a)
        .where(
          and(
            eq(a.buyerOrgId, orgId),
            // A request still waiting matters only to its own subject's take.
            subject ? inArray(a.status, [...LIVE_PURCHASE_APPROVALS]) : eq(a.status, 'approved'),
            gt(a.expiresAt, clock.now()),
            subject ? eq(a.subjectKind, subject.kind) : undefined,
            subject ? eq(a.subjectId, subject.id) : undefined,
          ),
        )
        .orderBy(desc(a.requestedAt))
        .limit(CHECK_CANDIDATES);
      const mine = subject ? rows.filter((r) => r.subjectRevision === subject.revision) : rows;
      let changed: StaleReason | null = null;
      for (const row of mine.filter((r) => r.status === 'approved')) {
        const reason = staleReason(row.snapshot, placement, policy.body.priceToleranceBps);
        if (reason === null) {
          await assertStands(orgId, policy, row, amountPaise);
          return row.id;
        }
        // Without a subject, an approval of other goods is another purchase's, not a stale one,
        // wherever those goods go and however they are paid.
        const same = subject !== undefined || sameProducts(row.snapshot.lines, placement.lines);
        if (changed === null && same) changed = reason;
      }
      if (changed !== null) throw approvalStale(changed);
      const details = { amountPaise: String(amountPaise), policyVersion: policy.version };
      if (subject && mine.some((row) => row.status === 'pending')) {
        throw new AppError(
          'PURCHASE_APPROVAL_PENDING',
          409,
          'This purchase waits for approval; it can be placed once it is approved.',
          details,
        );
      }
      throw new AppError(
        'PURCHASE_APPROVAL_REQUIRED',
        409,
        'The business’s policy asks for approval of this purchase before it is placed.',
        details,
      );
    },

    /**
     * TD-14 (purchasing.md B3): a checkout the policy asks no approval of (its tier's price under
     * the amount, or the policy changed since) that an approval was still given for, exactly: its
     * id, so the checkout uses it up and its hold on the site's budgets ends with the order that
     * takes its place. Null when there is none; nothing is refused here.
     */
    unneeded,

    /**
     * Batch 10 review M2: a subject's requests still in play, locked before the placing takes its
     * site's lock (an approval's decision takes them in that order), so that `closeFor` after the
     * placing never waits on a decision.
     */
    lockLive: (tx: Tx, subject: Pick<ApprovalSubject, 'kind' | 'id'>) => liveOf(tx, subject),

    /** That approval used up by the checkout, if it still stands; otherwise nothing happens. */
    async consumeIfStanding(tx: Tx, approvalId: string, checkoutId: string, actor: Actor) {
      const [row] = await tx.select().from(a).where(eq(a.id, approvalId)).for('update');
      if (!row || standingOfApproval(row, clock.now()) !== 'approved') return;
      const used = { usedCheckoutId: checkoutId, usedAt: clock.now() };
      await move(tx, row, 'used', actor, used, { checkoutId, unneeded: true });
    },

    /** A take's approval is still approved and in time, under its lock (P12). */
    async holds(tx: Tx, approvalId: string): Promise<void> {
      await lockApproved(tx, approvalId);
    },

    /**
     * P12: the checkout it lets through uses the approval up, in the checkout's transaction and
     * under the approval's lock: decided otherwise, withdrawn, expired or used since the check
     * refuses the checkout (409 `PURCHASE_APPROVAL_STALE`), so one approval never places two.
     */
    async consume(tx: Tx, approvalId: string, checkoutId: string, actor: Actor): Promise<void> {
      const row = await lockApproved(tx, approvalId);
      const used = { usedCheckoutId: checkoutId, usedAt: clock.now() };
      await move(tx, row, 'used', actor, used, { checkoutId });
    },

    /**
     * The checkout an approval let through lapsed unpaid: the approval stands again (P11), unless
     * its subject was asked for again meanwhile (one request in play at a time) or changed (P13: a
     * saved purchase saved again or withdrawn while the checkout waited): then it is stale. Under
     * the business's lock, as a request is made, so neither writes a second one in play.
     */
    async released(tx: Tx, checkoutId: string): Promise<void> {
      const used = await tx
        .select()
        .from(a)
        .where(and(eq(a.usedCheckoutId, checkoutId), eq(a.status, 'used')))
        .for('update');
      for (const row of used) {
        await policies.lockOrg(tx, row.buyerOrgId);
        const again = await liveOf(tx, { kind: row.subjectKind, id: row.subjectId });
        const gone = again.length > 0 || (await subjectMoved(tx, row));
        const free = { usedCheckoutId: null, usedAt: null };
        await move(tx, row, gone ? 'stale' : 'approved', null, free, { checkoutId });
      }
    },

    /**
     * P13: what a request was asked for changed (a saved purchase saved again, or withdrawn): its
     * requests still in play are stale, in the change's own transaction.
     */
    async closeFor(tx: Tx, subject: Pick<ApprovalSubject, 'kind' | 'id'>, actor: Actor) {
      for (const row of await liveOf(tx, subject)) {
        await move(tx, row, 'stale', actor, {}, { reason: 'subject_changed' });
      }
    },
  };
}

export type PurchaseApprovalGate = ReturnType<typeof createPurchaseApprovalGate>;
