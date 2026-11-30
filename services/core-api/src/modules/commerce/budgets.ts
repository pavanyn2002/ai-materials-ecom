// A business's budgets (docs/design/purchasing.md §10, B1, B5, B6; plan TD-14): set for one
// of its open sites, the whole site or one category under it, by an owner (or, where its budget
// policy lets them, an approver its approval policy names, for their sites and within their limit:
// Q23); revised a version at a time on the version seen, or closed; and requests to spend over
// one, asked by a member who prepares purchases, for one named request for approval or for the
// budget's version (Q22), and decided under TD-05's policy (an owner by role, a member it names
// within their limit and sites, never one's own unless it allows that; a receiver only where the
// business lets receivers decide, Q25). An authorized overspend raises the ceiling of the version
// it was asked on, for its request only when it names one; a revision or a closing ends what
// waits, and so does a change of what an overspend covers. Every change runs under the site's
// lock (as the ledger's checks do) with its audit row; amounts are audited, never a member's words.
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, count, desc, eq, isNull, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { BudgetFigures, BudgetLedger } from './budget-ledger';
import type { BudgetPolicies, BudgetPolicyInForce } from './budget-policies';
import {
  budgetSetterAuthority,
  overspendAuthority,
  type BudgetPolicyBody,
  type BudgetRefusal,
} from './budget-policy-rules';
import {
  budgetAmountProblem,
  budgetCovers,
  BUDGET_OVERSPEND,
  type OverspendStatus,
} from './budget-rules';
import { BUDGETS_SITE_LIMIT, OVERSPENDS_LIMIT } from './budget-settings';
import type { CommercePorts } from './ports';
import { standingOfApproval } from './purchase-approval-rules';
import type { ApprovalViewer, PurchaseApprovals } from './purchase-approvals';
import {
  commerceBudgetCommitments,
  commerceBudgetOverspends,
  commerceBudgets,
  commerceBudgetVersions,
  type Budget,
  type BudgetOverspend,
} from './schema-budgets';
import { commerceProcurementContexts } from './schema-procurement';
import { commercePurchaseApprovals } from './schema-purchase-approvals';
import { orderStore, type Actor } from './store';

const b = commerceBudgets;
const v = commerceBudgetVersions;
const s = commerceBudgetOverspends;

const notFound = () => new AppError('NOT_FOUND', 404, 'No such budget.');
const overspendNotFound = () => new AppError('NOT_FOUND', 404, 'No such overspend request.');
const invalid = (problem: string) =>
  new AppError('BUDGET_INVALID', 422, 'This budget cannot be saved.', { problems: [problem] });
const trimmed = (text: string | undefined) => text?.trim() || null;

type Refusals = Readonly<Record<BudgetRefusal, [code: string, message: string]>>;
const OVERSPEND_ERRORS: Refusals = {
  own_request: ['OVERSPEND_OWN_REQUEST', 'Someone other than the member who asked decides this.'],
  not_approver: ['OVERSPEND_NOT_YOURS', 'The business’s policy does not name you to decide this.'],
  other_site: ['OVERSPEND_OTHER_SITE', 'You approve purchases for other sites only.'],
  over_limit: ['OVERSPEND_OVER_LIMIT', 'This overspend is above the amount you may approve.'],
  receiver: ['OVERSPEND_NOT_YOURS', 'The business does not let receivers decide overspends.'],
};
const SETTER_ERRORS: Refusals = {
  own_request: ['BUDGET_NOT_YOURS', 'The business’s policy does not let you set budgets.'],
  not_approver: ['BUDGET_NOT_YOURS', 'The business’s policy does not let you set budgets.'],
  other_site: ['BUDGET_OTHER_SITE', 'You set budgets for other sites only.'],
  over_limit: ['BUDGET_OVER_LIMIT', 'This budget is above the amount you may approve.'],
  receiver: ['BUDGET_NOT_YOURS', 'The business does not let receivers set budgets.'],
};
const refusedBy = (errors: Refusals, refusal: BudgetRefusal) => {
  const [code, message] = errors[refusal];
  return new AppError(code, 403, message, { reason: refusal });
};

/** The member acting, as the route's session knows them, with their role in the business. */
export interface BudgetViewer extends ApprovalViewer {
  role: string | null;
}

export interface NewBudget {
  contextId: string;
  categoryId: string | null;
  amountPaise: string;
  note?: string | undefined;
}

export function createBudgets(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ports: Pick<CommercePorts, 'categoryPath'>;
  /** The site's lock and figures (budget-ledger.ts), shared with the approvals and checkouts. */
  ledger: BudgetLedger;
  /** TD-05's policy in force: who decides an overspend (purchasing.md P10). */
  policies: Pick<PurchaseApprovals, 'policyOf'>;
  /** The business's budget policy (§10.8). */
  budgetPolicies: Pick<BudgetPolicies, 'policyOf' | 'save' | 'holdShared'>;
}) {
  const { db, clock, settings, ports, policies, ledger, budgetPolicies } = deps;
  const { audit } = orderStore(db, clock);
  const target = (id: string) => ({ type: 'budget', id });
  const overspendTarget = (id: string) => ({ type: 'budget_overspend', id });

  /** The business's budget; another business's looks absent. */
  async function find(exec: Db | Tx, orgId: string, id: string, lock = false): Promise<Budget> {
    const query = exec
      .select()
      .from(b)
      .where(and(eq(b.id, id), eq(b.buyerOrgId, orgId)));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw notFound();
    return row;
  }

  /** The budget under its site's lock, then its own (the ledger's order: site first). */
  async function locked(tx: Tx, orgId: string, id: string): Promise<Budget> {
    const seen = await find(tx, orgId, id);
    await ledger.lockSite(tx, seen.procurementContextId);
    return find(tx, orgId, id, true);
  }

  const changed = (current: Budget) =>
    new AppError(
      'BUDGET_CHANGED',
      409,
      'The budget was changed since you opened it; look at it as it is now.',
      { version: current.version, status: current.status },
    );

  /**
   * B1, Q23: whether this member may set a budget for this site at these amounts, under the
   * policies in force in the change's transaction: 403 `BUDGET_NOT_YOURS`, `BUDGET_OTHER_SITE`,
   * `BUDGET_OVER_LIMIT`.
   */
  async function mayChange(
    tx: Tx,
    orgId: string,
    who: BudgetViewer,
    ask: { contextId: string; amountsPaise: readonly bigint[] },
  ): Promise<'owner' | 'delegate'> {
    if (who.owner) return 'owner';
    const [budgetPolicy, approvals] = await Promise.all([
      budgetPolicies.policyOf(orgId, tx),
      policies.policyOf(orgId, tx),
    ]);
    const member = { userId: who.id, owner: who.owner, role: who.role };
    const authority = budgetSetterAuthority(budgetPolicy.body, approvals.body, member, ask);
    if ('refused' in authority) throw refusedBy(SETTER_ERRORS, authority.refused);
    return authority.as;
  }

  async function moveOverspend(
    tx: Tx,
    current: BudgetOverspend,
    to: OverspendStatus,
    actor: Actor | null,
    set: Partial<BudgetOverspend> = {},
  ): Promise<BudgetOverspend> {
    BUDGET_OVERSPEND.assert(current.status, to);
    const [row] = await tx
      .update(s)
      .set({ ...set, status: to, version: current.version + 1, updatedAt: clock.now() })
      .where(eq(s.id, current.id))
      .returning();
    await audit(tx, actor, `commerce.budget_overspend.${to}`, overspendTarget(current.id), {
      from: current.status,
      budgetId: current.budgetId,
      approvalId: current.approvalId,
      amountPaise: String(current.amountPaise),
      ...(set.decidedAs ? { as: set.decidedAs } : {}),
    });
    return row!;
  }

  /** B6: requests still waiting on a budget, or a business's, end; theirs is stale. */
  async function endWaiting(tx: Tx, where: { budgetId: string } | { orgId: string }, actor: Actor) {
    const waiting = await tx
      .select()
      .from(s)
      .where(
        and(
          'budgetId' in where ? eq(s.budgetId, where.budgetId) : eq(s.buyerOrgId, where.orgId),
          eq(s.status, 'pending'),
        ),
      )
      // Locked in one order, so a budget's revision and the policy's save never wait on each other.
      .orderBy(s.id)
      .for('update');
    for (const row of waiting) await moveOverspend(tx, row, 'stale', actor);
  }

  /** The overspend under its budget's site lock, then its own; another business's looks absent. */
  async function lockedOverspend(tx: Tx, orgId: string, id: string) {
    const [seen] = await tx
      .select()
      .from(s)
      .where(and(eq(s.id, id), eq(s.buyerOrgId, orgId)));
    if (!seen) throw overspendNotFound();
    const budget = await locked(tx, orgId, seen.budgetId);
    const [row] = await tx.select().from(s).where(eq(s.id, id)).for('update');
    return { budget, row: row! };
  }

  /**
   * Q22 `request`: the request for approval an overspend names is the business's, still waiting
   * or approved and in time, for the budget's site, and buys something the budget covers.
   */
  async function assertNamed(tx: Tx, orgId: string, budget: Budget, approvalId: string) {
    const [approval] = await tx
      .select()
      .from(commercePurchaseApprovals)
      .where(
        and(
          eq(commercePurchaseApprovals.id, approvalId),
          eq(commercePurchaseApprovals.buyerOrgId, orgId),
        ),
      );
    const standing = approval ? standingOfApproval(approval, clock.now()) : null;
    if (!approval || (standing !== 'pending' && standing !== 'approved')) {
      throw new AppError(
        'OVERSPEND_REQUEST_ENDED',
        409,
        'The request for approval it names is no longer waiting or approved.',
        { approvalId },
      );
    }
    const lines = await tx
      .select({
        contextId: commerceBudgetCommitments.procurementContextId,
        categoryPath: commerceBudgetCommitments.categoryPath,
      })
      .from(commerceBudgetCommitments)
      .where(
        and(
          eq(commerceBudgetCommitments.sourceKind, 'approval'),
          eq(commerceBudgetCommitments.sourceId, approvalId),
        ),
      );
    const scope = { contextId: budget.procurementContextId, categoryId: budget.categoryId };
    if (!lines.some((line) => budgetCovers(scope, line))) {
      throw invalid('the request for approval it names buys something this budget covers');
    }
  }

  return {
    ledger,

    /** The business's budget policy in force (§10.8). */
    policyOf: (orgId: string): Promise<BudgetPolicyInForce> => budgetPolicies.policyOf(orgId),

    /**
     * §10.8: the budget policy's next version, saved by an owner on the version seen. Changing
     * what an overspend covers ends the requests waiting under the other (they are `stale`).
     */
    setPolicy: (orgId: string, input: { version: number; body: BudgetPolicyBody }, actor: Actor) =>
      db.transaction(async (tx) => {
        const { saved, before } = await budgetPolicies.save(tx, orgId, input, actor);
        if (before.body.overspendScope !== saved.body.overspendScope) {
          await endWaiting(tx, { orgId }, actor);
        }
        return saved;
      }),

    /** The business's open budgets with their figures, by site; or one site's. */
    async list(orgId: string, contextId?: string): Promise<BudgetFigures[]> {
      const sites = await db
        .selectDistinct({ contextId: b.procurementContextId })
        .from(b)
        .where(
          and(
            eq(b.buyerOrgId, orgId),
            eq(b.status, 'open'),
            contextId ? eq(b.procurementContextId, contextId) : undefined,
          ),
        );
      const all = await Promise.all(sites.map((x) => ledger.figures(orgId, x.contextId)));
      return all.flat();
    },

    /** One budget with its figures, its versions and the requests to overspend it. */
    async get(orgId: string, id: string) {
      const budget = await find(db, orgId, id);
      const [figures, versions, overspends] = await Promise.all([
        budget.status === 'open' ? ledger.figures(orgId, budget.procurementContextId) : [],
        db.select().from(v).where(eq(v.budgetId, id)).orderBy(desc(v.version)),
        db.select().from(s).where(eq(s.budgetId, id)).orderBy(desc(s.requestedAt)).limit(200),
      ]);
      const found = figures.find((f) => f.budget.id === id);
      return {
        budget,
        standing: found?.standing ?? null,
        basis: found?.basis ?? null,
        versions,
        overspends,
      };
    },

    /**
     * B1: a budget for an open site of the business, the whole site or one category. 422
     * `BUDGET_INVALID` (an amount that is not whole paise, a site that is not the business's open
     * one, a category the catalogue does not have); 403 (Q23); 409 `BUDGET_EXISTS` (one is open for
     * that scope), `BUDGET_LIMIT` (the site has as many open as the setting allows).
     */
    async create(orgId: string, input: NewBudget, who: BudgetViewer, actor: Actor) {
      const problem = budgetAmountProblem(input.amountPaise, false);
      if (problem) throw invalid(problem);
      if (input.categoryId !== null && (await ports.categoryPath(input.categoryId)).length === 0) {
        throw invalid('the category is one the catalogue has');
      }
      const amountPaise = BigInt(input.amountPaise);
      return db.transaction(async (tx) => {
        const [site] = await tx
          .select({ status: commerceProcurementContexts.status })
          .from(commerceProcurementContexts)
          .where(
            and(
              eq(commerceProcurementContexts.id, input.contextId),
              eq(commerceProcurementContexts.buyerOrgId, orgId),
            ),
          );
        if (site?.status !== 'open') throw invalid('the site is an open site of the business');
        await ledger.lockSite(tx, input.contextId);
        const as = await mayChange(tx, orgId, who, {
          contextId: input.contextId,
          amountsPaise: [amountPaise],
        });
        const open = await tx
          .select({ categoryId: b.categoryId })
          .from(b)
          .where(and(eq(b.procurementContextId, input.contextId), eq(b.status, 'open')));
        if (open.some((x) => x.categoryId === input.categoryId)) {
          throw new AppError('BUDGET_EXISTS', 409, 'This site already has a budget for that.');
        }
        const most = settings.at(BUDGETS_SITE_LIMIT);
        if (open.length >= most) {
          throw new AppError(
            'BUDGET_LIMIT',
            409,
            `A site keeps at most ${most} open budgets; close one first.`,
          );
        }
        const now = clock.now();
        const [row] = await tx
          .insert(b)
          .values({
            id: newId('bdg'),
            buyerOrgId: orgId,
            procurementContextId: input.contextId,
            categoryId: input.categoryId,
            status: 'open',
            version: 1,
            amountPaise,
            createdBy: actor.id,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        await tx.insert(v).values({
          budgetId: row!.id,
          version: 1,
          amountPaise,
          note: trimmed(input.note),
          savedBy: actor.id,
          savedAt: now,
        });
        await audit(tx, actor, 'commerce.budget.set', target(row!.id), {
          contextId: input.contextId,
          categoryId: input.categoryId,
          version: 1,
          amountPaise: input.amountPaise,
          as,
        });
        return row!;
      });
    },

    /**
     * B1, B6: the budget's next version, on the version seen (409 `BUDGET_CHANGED`; the same
     * member repeating the same amount gets the version it wrote). Lowering it under what is
     * committed is allowed: nothing more is placed against it until there is room. Overspend
     * requests waiting on it end (`stale`); those authorized stay with the version they raised.
     * A delegate (Q23) changes only a budget whose amount, now and after, is within their limit.
     */
    async revise(
      orgId: string,
      id: string,
      input: { version: number; amountPaise: string; note?: string | undefined },
      who: BudgetViewer,
      actor: Actor,
    ): Promise<Budget> {
      const problem = budgetAmountProblem(input.amountPaise, false);
      if (problem) throw invalid(problem);
      const amountPaise = BigInt(input.amountPaise);
      return db.transaction(async (tx) => {
        const current = await locked(tx, orgId, id);
        const as = await mayChange(tx, orgId, who, {
          contextId: current.procurementContextId,
          amountsPaise: [current.amountPaise, amountPaise],
        });
        if (current.status !== 'open') throw changed(current);
        if (current.version !== input.version) {
          const [latest] = await tx
            .select()
            .from(v)
            .where(and(eq(v.budgetId, id), eq(v.version, current.version)));
          const repeat =
            current.version === input.version + 1 &&
            latest?.savedBy === actor.id &&
            latest.amountPaise === amountPaise;
          if (repeat) return current;
          throw changed(current);
        }
        const now = clock.now();
        const version = current.version + 1;
        await tx.insert(v).values({
          budgetId: id,
          version,
          amountPaise,
          note: trimmed(input.note),
          savedBy: actor.id,
          savedAt: now,
        });
        const [row] = await tx
          .update(b)
          .set({ version, amountPaise, updatedAt: now })
          .where(eq(b.id, id))
          .returning();
        await endWaiting(tx, { budgetId: id }, actor);
        await audit(tx, actor, 'commerce.budget.revised', target(id), {
          version,
          fromPaise: String(current.amountPaise),
          amountPaise: input.amountPaise,
          as,
        });
        return row!;
      });
    },

    /** B1: closed on the version seen; it counts nothing more, and what waits on it ends. */
    async close(
      orgId: string,
      id: string,
      input: { version: number },
      who: BudgetViewer,
      actor: Actor,
    ) {
      return db.transaction(async (tx) => {
        const current = await locked(tx, orgId, id);
        // Closing lifts the budget's limit: a delegate closes only one within theirs (Q23).
        const as = await mayChange(tx, orgId, who, {
          contextId: current.procurementContextId,
          amountsPaise: [current.amountPaise],
        });
        if (current.status === 'closed') return current;
        if (current.version !== input.version) throw changed(current);
        const now = clock.now();
        const [row] = await tx
          .update(b)
          .set({ status: 'closed', closedBy: actor.id, closedAt: now, updatedAt: now })
          .where(eq(b.id, id))
          .returning();
        await endWaiting(tx, { budgetId: id }, actor);
        await audit(tx, actor, 'commerce.budget.closed', target(id), {
          version: current.version,
          as,
        });
        return row!;
      });
    },

    /** The business's overspend requests, the latest asked first. */
    overspends: (orgId: string) =>
      db
        .select({ overspend: s, budget: b })
        .from(s)
        .innerJoin(b, eq(b.id, s.budgetId))
        .where(eq(s.buyerOrgId, orgId))
        .orderBy(desc(s.requestedAt))
        .limit(200),

    /**
     * B6: a request to spend more than an open budget allows, by this much, with a reason: for one
     * named request for approval (Q22 `request`: `approvalId` required) or for the budget's version
     * (Q22 `version`: none named), as the business's policy says now. The same member asking again
     * for the same thing while theirs waits gets the one waiting. 409 `BUDGET_CHANGED` (closed),
     * `OVERSPEND_LIMIT` (as many wait as the setting allows), `OVERSPEND_REQUEST_ENDED`; 422
     * `BUDGET_INVALID`.
     */
    async askOverspend(
      orgId: string,
      budgetId: string,
      input: { amountPaise: string; reason: string; approvalId?: string | undefined },
      actor: Actor,
    ): Promise<BudgetOverspend> {
      const problem = budgetAmountProblem(input.amountPaise, true);
      if (problem) throw invalid(problem);
      const amountPaise = BigInt(input.amountPaise);
      const approvalId = input.approvalId ?? null;
      return db.transaction(async (tx) => {
        const budget = await locked(tx, orgId, budgetId);
        if (budget.status !== 'open') throw changed(budget);
        // What an overspend covers does not change while one is asked (the policy's save waits).
        await budgetPolicies.holdShared(tx, orgId);
        const { body: policy } = await budgetPolicies.policyOf(orgId, tx);
        if (policy.overspendScope === 'request' && approvalId === null) {
          throw invalid('an overspend names the request for approval it is for');
        }
        if (policy.overspendScope === 'version' && approvalId !== null) {
          throw invalid('an overspend covers the budget’s version; it names no request');
        }
        if (approvalId !== null) await assertNamed(tx, orgId, budget, approvalId);
        const [mine] = await tx
          .select()
          .from(s)
          .where(
            and(
              eq(s.budgetId, budgetId),
              eq(s.status, 'pending'),
              eq(s.requestedBy, actor.id),
              eq(s.amountPaise, amountPaise),
              approvalId === null ? isNull(s.approvalId) : eq(s.approvalId, approvalId),
            ),
          );
        if (mine) return mine;
        // The business's waiting requests are counted in turn across its sites.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`commerce.bos:${orgId}`}))`);
        const [waiting] = await tx
          .select({ n: count() })
          .from(s)
          .where(and(eq(s.buyerOrgId, orgId), eq(s.status, 'pending')));
        const most = settings.at(OVERSPENDS_LIMIT);
        if ((waiting?.n ?? 0) >= most) {
          throw new AppError(
            'OVERSPEND_LIMIT',
            409,
            `At most ${most} overspend requests wait at once; decide or withdraw one first.`,
          );
        }
        const now = clock.now();
        const [row] = await tx
          .insert(s)
          .values({
            id: newId('bos'),
            buyerOrgId: orgId,
            budgetId,
            budgetVersion: budget.version,
            approvalId,
            amountPaise,
            reason: input.reason.trim(),
            status: 'pending',
            requestedBy: actor.id,
            requestedAt: now,
            version: 1,
            updatedAt: now,
          })
          .returning();
        await audit(tx, actor, 'commerce.budget_overspend.requested', overspendTarget(row!.id), {
          budgetId,
          budgetVersion: budget.version,
          approvalId,
          amountPaise: input.amountPaise,
        });
        return row!;
      });
    },

    /**
     * B6: approved or rejected under the policies in force: an owner any amount; a member TD-05's
     * policy names within their limit (read against the overspend) and sites; never the one who
     * asked unless it allows that; a receiver only where the business lets receivers decide (403
     * `OVERSPEND_OWN_REQUEST`, `_NOT_YOURS`, `_OTHER_SITE`, `_OVER_LIMIT`). 409
     * `OVERSPEND_DECIDED`, and `OVERSPEND_REQUEST_ENDED` when approving one whose request ended.
     * The same decision by the same member again changes nothing.
     */
    async decideOverspend(
      orgId: string,
      id: string,
      input: { decision: 'approve' | 'reject'; note?: string | undefined },
      who: BudgetViewer,
      actor: Actor,
    ): Promise<BudgetOverspend> {
      return db.transaction(async (tx) => {
        const { budget, row } = await lockedOverspend(tx, orgId, id);
        const [approvals, budgetPolicy] = await Promise.all([
          policies.policyOf(orgId, tx),
          budgetPolicies.policyOf(orgId, tx),
        ]);
        const to = input.decision === 'approve' ? 'approved' : 'rejected';
        if (row.status === to && row.decidedBy === who.id) return row;
        if (row.status !== 'pending') {
          throw new AppError(
            'OVERSPEND_DECIDED',
            409,
            'This request is no longer waiting; look at it as it is now.',
            { status: row.status, budgetVersion: budget.version },
          );
        }
        // B6: a delegate's limit is read against all that is authorized on this version (for the
        // same request, when it names one) with this request, so splitting one never passes it.
        const [given] = await tx
          .select({ sum: sql<string>`coalesce(sum(${s.amountPaise}), 0)` })
          .from(s)
          .where(
            and(
              eq(s.budgetId, budget.id),
              eq(s.budgetVersion, budget.version),
              eq(s.status, 'approved'),
              row.approvalId === null ? isNull(s.approvalId) : eq(s.approvalId, row.approvalId),
            ),
          );
        const authority = overspendAuthority(
          budgetPolicy.body,
          approvals.body,
          { userId: who.id, owner: who.owner, role: who.role },
          {
            requestedBy: row.requestedBy,
            amountPaise: BigInt(given?.sum ?? '0') + row.amountPaise,
            contextId: budget.procurementContextId,
          },
        );
        if ('refused' in authority) throw refusedBy(OVERSPEND_ERRORS, authority.refused);
        if (to === 'approved' && row.approvalId !== null) {
          await assertNamed(tx, orgId, budget, row.approvalId);
        }
        return moveOverspend(tx, row, to, actor, {
          decidedBy: who.id,
          decidedAt: clock.now(),
          decidedAs: authority.as,
          decisionNote: trimmed(input.note),
        });
      });
    },

    /** B6: ended by the member who asked, or by an owner, while it waits. */
    async withdrawOverspend(orgId: string, id: string, who: ApprovalViewer, actor: Actor) {
      return db.transaction(async (tx) => {
        const { row } = await lockedOverspend(tx, orgId, id);
        if (row.requestedBy !== who.id && !who.owner) {
          throw refusedBy(OVERSPEND_ERRORS, 'not_approver');
        }
        if (row.status === 'withdrawn') return row;
        return moveOverspend(tx, row, 'withdrawn', actor);
      });
    },
  };
}

export type Budgets = ReturnType<typeof createBudgets>;
