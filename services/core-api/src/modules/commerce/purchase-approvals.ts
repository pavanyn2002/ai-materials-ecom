// A business's purchase approvals (docs/design/purchasing.md §8, P10 to P13; plan TD-05): the
// requests to approve a purchase (a saved purchase at one revision, or an RFQ's chosen bids) and
// their decisions, with the business's versioned policy (purchase-policies.ts) and the one check
// every path that places a business's purchase asks (purchase-approval-gate.ts) under one name.
// A request holds no stock and no price; it stands for a setting's days. Each change runs under
// the request's row lock with its audit row.
import { AppError, newId, type Clock } from '@platform/kernel';
import { PurchaseApprovalDecidedV1, PurchaseApprovalRequestedV1 } from '@platform/contracts';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, count, desc, eq, gt } from 'drizzle-orm';
import { approvalStamp } from '../customise';
import type { SettingsReader } from '../settings';
import type { BudgetLedger, ChargeLine } from './budget-ledger';
import { approvalMoves, createPurchaseApprovalGate } from './purchase-approval-gate';
import {
  amountOf,
  approvalExpiry,
  authorityOf,
  mergedLines,
  needsApproval,
  standingOfApproval,
  type ApprovalSubject,
  type AuthorityRefusal,
  type Placement,
} from './purchase-approval-rules';
import { createPurchasePolicies, type PurchaseMembers } from './purchase-policies';
import { commercePurchaseApprovals, type PurchaseApproval } from './schema-purchase-approvals';
import { APPROVAL_EXPIRY, APPROVALS_OPEN } from './settings';
import type { Actor } from './store';

export type { PurchaseApprovalGate } from './purchase-approval-gate';
export type { PolicyInForce, PurchaseMembers } from './purchase-policies';

/** The member who decides or withdraws, as the route's session knows them. */
export interface ApprovalViewer {
  id: string;
  /** Their role in the active organisation holds `org:purchases:approve`. */
  owner: boolean;
}

export interface ApprovalAsk {
  subject: ApprovalSubject;
  placement: Placement;
  /**
   * The business's site the purchase is for, where it is not the one delivered to (an RFQ's
   * order goes to its maker's address): whose approvers may decide it. The placement's otherwise.
   */
  siteId?: string | null | undefined;
  note?: string | undefined;
  /**
   * Asked in the request's transaction before it is written: the subject is still what the
   * placement was read from (a saved purchase still at that revision), under the subject's lock.
   */
  within?: ((tx: Tx) => Promise<void>) | undefined;
  /**
   * FG-23 (off-platform-purchases.md O-P4): the lines as budgets count them, where the caller
   * knows them better than Catalogue does (an outside order's own GST and free-text items).
   */
  charged?: readonly ChargeLine[] | undefined;
}

const a = commercePurchaseApprovals;
const notFound = () => new AppError('NOT_FOUND', 404, 'No such request for approval.');
const trimmed = (text: string | undefined) => text?.trim() || null;

const AUTHORITY_ERRORS: Readonly<Record<AuthorityRefusal, [code: string, message: string]>> = {
  own_request: [
    'PURCHASE_APPROVAL_OWN_REQUEST',
    'Someone other than the member who asked approves this purchase.',
  ],
  not_approver: [
    'PURCHASE_APPROVAL_NOT_YOURS',
    'The business’s policy does not name you to approve this.',
  ],
  other_site: ['PURCHASE_APPROVAL_OTHER_SITE', 'You approve purchases for other sites only.'],
  over_limit: [
    'PURCHASE_APPROVAL_OVER_LIMIT',
    'This purchase is above the amount you may approve.',
  ],
};
const refused = (refusal: AuthorityRefusal) => {
  const [code, message] = AUTHORITY_ERRORS[refusal];
  return new AppError(code, 403, message, { reason: refusal });
};

export function createPurchaseApprovals(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  /** Identity's members; unset, a purchase that needs approval answers 503 (it fails closed). */
  members?: PurchaseMembers | undefined;
  /**
   * TD-14's budgets (purchasing.md §10): a request for a site counts against its budgets from its
   * asking, and is approved only while they hold it (B5). Unset, no budget is asked.
   */
  budgets?: Pick<BudgetLedger, 'charge' | 'asked' | 'approving'> | undefined;
}) {
  const { db, clock, settings } = deps;
  const policies = createPurchasePolicies(deps);
  const moves = approvalMoves(db, clock);
  const { audit, move, liveOf, target } = moves;
  const gate = createPurchaseApprovalGate({ db, clock, policies, moves });

  /** The business's request locked for a change; another business's looks absent. */
  async function lock(tx: Tx, orgId: string, id: string): Promise<PurchaseApproval> {
    const [row] = await tx
      .select()
      .from(a)
      .where(and(eq(a.id, id), eq(a.buyerOrgId, orgId)))
      .for('update');
    if (!row) throw notFound();
    return row;
  }

  return {
    ...gate,
    policyOf: policies.policyOf,
    /** The business's active members, for the policy's page (who may be named, by name). */
    membersOf: policies.membersOf,
    setPolicy: policies.setPolicy,

    /** The business's requests, the latest asked first. */
    list: (orgId: string) =>
      db.select().from(a).where(eq(a.buyerOrgId, orgId)).orderBy(desc(a.requestedAt)).limit(200),

    /** One of the business's requests; another business's looks absent. */
    async get(orgId: string, id: string): Promise<PurchaseApproval> {
      const [row] = await db
        .select()
        .from(a)
        .where(and(eq(a.id, id), eq(a.buyerOrgId, orgId)));
      if (!row) throw notFound();
      return row;
    },

    /**
     * P11: asks for approval of a placement the caller read from its subject (a saved purchase's
     * revision at its site's offers now, an RFQ's chosen bids). 409
     * `PURCHASE_APPROVAL_NOT_NEEDED` when the policy asks for none at this amount; 422
     * `NOTHING_TO_APPROVE`; 409 `PURCHASE_APPROVAL_LIMIT`. Asking again for the same thing answers
     * the request already in play (a retry writes nothing); asking for something else makes the
     * earlier request for the subject stale. Nothing is held: the request only waits.
     */
    async request(orgId: string, ask: ApprovalAsk, actor: Actor): Promise<PurchaseApproval> {
      const placement: Placement = { ...ask.placement, lines: mergedLines(ask.placement.lines) };
      if (placement.lines.length === 0) {
        throw new AppError('NOTHING_TO_APPROVE', 422, 'Nothing of this can be bought now.');
      }
      const policy = await policies.policyOf(orgId);
      const amountPaise = amountOf(placement);
      if (!needsApproval(policy.body, amountPaise)) {
        throw new AppError(
          'PURCHASE_APPROVAL_NOT_NEEDED',
          409,
          'The business’s policy asks for no approval of this purchase.',
          { amountPaise: String(amountPaise) },
        );
      }
      const { subject } = ask;
      const stamp = approvalStamp(subject.kind, subject.id, subject.revision, placement);
      const siteId = ask.siteId === undefined ? placement.contextId : ask.siteId;
      // B2: its lines' categories, read before the transaction, for the site's budgets.
      const charged =
        siteId === null ? [] : (ask.charged ?? (await deps.budgets?.charge(placement.lines)) ?? []);
      return db.transaction(async (tx) => {
        await policies.lockOrg(tx, orgId);
        await ask.within?.(tx);
        const now = clock.now();
        for (const row of await liveOf(tx, subject)) {
          if (standingOfApproval(row, now) === 'expired') await move(tx, row, 'expired', null);
          else if (row.buyerOrgId === orgId && row.stamp === stamp) return row;
          else await move(tx, row, 'stale', actor, {}, { reason: 'asked_again' });
        }
        const [waiting] = await tx
          .select({ n: count() })
          .from(a)
          .where(and(eq(a.buyerOrgId, orgId), eq(a.status, 'pending'), gt(a.expiresAt, now)));
        const most = settings.at(APPROVALS_OPEN);
        if ((waiting?.n ?? 0) >= most) {
          throw new AppError(
            'PURCHASE_APPROVAL_LIMIT',
            409,
            `At most ${most} requests wait for approval at once; decide or withdraw one first.`,
          );
        }
        const [row] = await tx
          .insert(a)
          .values({
            id: newId('pap'),
            buyerOrgId: orgId,
            subjectKind: subject.kind,
            subjectId: subject.id,
            subjectRevision: subject.revision,
            stamp,
            snapshot: placement,
            amountPaise,
            procurementContextId: siteId,
            policyVersion: policy.version,
            status: 'pending',
            requestedBy: actor.id,
            requestedAt: now,
            note: trimmed(ask.note),
            expiresAt: approvalExpiry(now, settings.at(APPROVAL_EXPIRY)),
            version: 1,
            updatedAt: now,
          })
          .returning();
        await audit(tx, actor, 'commerce.purchase_approval.requested', target(row!.id), {
          subjectKind: subject.kind,
          subjectId: subject.id,
          subjectRevision: subject.revision,
          amountPaise: String(amountPaise),
          lines: placement.lines.length,
          policyVersion: policy.version,
        });
        await deps.budgets?.asked(tx, row!, charged);
        // FG-10 H4: the business's approvers hear that it waits. Never the note.
        await enqueueEvent(
          tx,
          PurchaseApprovalRequestedV1,
          {
            data: {
              approvalId: row!.id,
              buyerOrgId: orgId,
              requestedBy: actor.id,
              amountPaise: String(amountPaise),
              expiresAt: row!.expiresAt.toISOString(),
            },
            producer: 'core-api',
          },
          clock,
        );
        return row!;
      });
    },

    /**
     * P10, P12: a member with the authority approves or rejects a waiting request, under the
     * policy in force now: never their own unless it allows that; an owner any; one the policy
     * names within their limit and sites (403 `PURCHASE_APPROVAL_OWN_REQUEST`, `_NOT_YOURS`,
     * `_OTHER_SITE`, `_OVER_LIMIT`). 409 `PURCHASE_APPROVAL_EXPIRED`, `PURCHASE_APPROVAL_DECIDED`.
     * The same decision by the same member again changes nothing.
     */
    decide: (
      orgId: string,
      id: string,
      input: { decision: 'approve' | 'reject'; note?: string | undefined },
      who: ApprovalViewer,
      actor: Actor,
    ) =>
      db.transaction(async (tx) => {
        const current = await lock(tx, orgId, id);
        const to = input.decision === 'approve' ? 'approved' : 'rejected';
        if (current.status === to && current.decidedBy === who.id) return current;
        if (standingOfApproval(current, clock.now()) === 'expired') {
          throw new AppError(
            'PURCHASE_APPROVAL_EXPIRED',
            409,
            'This request ran out of time; it is asked for again.',
          );
        }
        if (current.status !== 'pending') {
          throw new AppError(
            'PURCHASE_APPROVAL_DECIDED',
            409,
            'This request is no longer waiting; look at it as it is now.',
            { status: current.status },
          );
        }
        const policy = await policies.policyOf(orgId, tx);
        const authority = authorityOf(
          policy.body,
          { userId: who.id, owner: who.owner },
          {
            requestedBy: current.requestedBy,
            amountPaise: current.amountPaise,
            contextId: current.procurementContextId,
          },
        );
        if ('refused' in authority) throw refused(authority.refused);
        // B5: approving holds the site's budgets for it; refused when they cannot (409).
        if (to === 'approved') await deps.budgets?.approving(tx, current, actor);
        // FG-10 H4: the member who asked hears the outcome. Never the decision's note.
        await enqueueEvent(
          tx,
          PurchaseApprovalDecidedV1,
          {
            data: {
              approvalId: current.id,
              buyerOrgId: orgId,
              requestedBy: current.requestedBy,
              outcome: to,
            },
            producer: 'core-api',
          },
          clock,
        );
        return move(
          tx,
          current,
          to,
          actor,
          {
            decidedBy: who.id,
            decidedAt: clock.now(),
            decidedAs: authority.as,
            decisionNote: trimmed(input.note),
          },
          { as: authority.as, amountPaise: String(current.amountPaise) },
        );
      }),

    /** P11: ended by the member who asked, or by an owner; withdrawn already changes nothing. */
    withdraw: (orgId: string, id: string, who: ApprovalViewer, actor: Actor) =>
      db.transaction(async (tx) => {
        const current = await lock(tx, orgId, id);
        if (current.requestedBy !== who.id && !who.owner) throw refused('not_approver');
        if (current.status === 'withdrawn') return current;
        return move(tx, current, 'withdrawn', actor);
      }),
  };
}

export type PurchaseApprovals = ReturnType<typeof createPurchaseApprovals>;
