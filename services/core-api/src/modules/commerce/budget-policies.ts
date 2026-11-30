// A business's budget policy (docs/design/purchasing.md §10.8; plan TD-14): one row a version,
// the highest in force, saved by one who holds `org:purchases:approve` (an owner) on the version
// they saw, as TD-05's approval policy is kept. A business that never saved one has the platform's
// settings (`commerce.budgets.*`), read afresh, so Ops' defaults reach it until it chooses. Each
// save is audited with every choice. Readers take it once per check: the site's lock orders a
// check against the purchases of its site, and a save that lands after a check read the policy is
// simply later than that purchase.
import { AppError, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { desc, eq, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import { budgetPolicyProblems, type BudgetPolicyBody } from './budget-policy-rules';
import {
  BUDGET_BASIS,
  BUDGET_OVERSPEND_SCOPE,
  BUDGET_RECEIVERS_DECIDE,
  BUDGET_SET_BY,
  BUDGET_WAITING,
  BUDGET_WHEN_OVER,
} from './budget-settings';
import { commerceBudgetPolicies } from './schema-budgets';
import { orderStore, type Actor } from './store';

/** The policy in force for a business; version 0 and the platform's settings when it saved none. */
export interface BudgetPolicyInForce {
  version: number;
  body: BudgetPolicyBody;
  savedBy: string | null;
  savedAt: Date | null;
}

const p = commerceBudgetPolicies;
/** A business has one budget policy: its versions are audited under the business's id. */
const policyTarget = (orgId: string) => ({ type: 'budget_policy', id: orgId });
const lockKey = (orgId: string) => `commerce.bpol:${orgId}`;

export function createBudgetPolicies(deps: { db: Db; clock: Clock; settings: SettingsReader }) {
  const { db, clock, settings } = deps;
  const { audit } = orderStore(db, clock);

  /** The platform's choices for a business that saved none (Ops may change them). */
  const defaults = (): BudgetPolicyBody => ({
    basis: settings.at(BUDGET_BASIS),
    waitingRequests: settings.at(BUDGET_WAITING),
    overspendScope: settings.at(BUDGET_OVERSPEND_SCOPE),
    setBy: settings.at(BUDGET_SET_BY),
    overBudget: settings.at(BUDGET_WHEN_OVER),
    receiversDecide: settings.at(BUDGET_RECEIVERS_DECIDE),
  });

  async function policyOf(orgId: string, exec: Db | Tx = db): Promise<BudgetPolicyInForce> {
    const [row] = await exec
      .select()
      .from(p)
      .where(eq(p.buyerOrgId, orgId))
      .orderBy(desc(p.version))
      .limit(1);
    return row
      ? { version: row.version, body: row.body, savedBy: row.savedBy, savedAt: row.savedAt }
      : { version: 0, body: defaults(), savedBy: null, savedAt: null };
  }

  return {
    policyOf,
    defaults,

    /**
     * A choice that must not change under it (an overspend asked as the scope stands) holds the
     * business's policy shared; a save holds it alone.
     */
    holdShared: (tx: Tx, orgId: string) =>
      tx.execute(sql`select pg_advisory_xact_lock_shared(hashtext(${lockKey(orgId)}))`),

    /**
     * §10.8: the policy's next version, on the version its keeper saw (409
     * `BUDGET_POLICY_CHANGED`; 422 `BUDGET_POLICY_INVALID`), in the caller's transaction, which
     * ends what the change leaves behind. Answers the version saved and the one it replaced.
     */
    async save(
      tx: Tx,
      orgId: string,
      input: { version: number; body: BudgetPolicyBody },
      actor: Actor,
    ): Promise<{ saved: BudgetPolicyInForce; before: BudgetPolicyInForce }> {
      const problems = budgetPolicyProblems(input.body);
      if (problems.length > 0) {
        throw new AppError('BUDGET_POLICY_INVALID', 422, 'This budget policy cannot be saved.', {
          problems,
        });
      }
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${lockKey(orgId)}))`);
      const before = await policyOf(orgId, tx);
      if (before.version !== input.version) {
        throw new AppError(
          'BUDGET_POLICY_CHANGED',
          409,
          'The budget policy was saved again since you opened it; look at it as it is now.',
          { version: before.version },
        );
      }
      const now = clock.now();
      const version = before.version + 1;
      const body: BudgetPolicyBody = {
        basis: input.body.basis,
        waitingRequests: input.body.waitingRequests,
        overspendScope: input.body.overspendScope,
        setBy: input.body.setBy,
        overBudget: input.body.overBudget,
        receiversDecide: input.body.receiversDecide,
      };
      await tx
        .insert(p)
        .values({ buyerOrgId: orgId, version, body, savedBy: actor.id, savedAt: now });
      await audit(tx, actor, 'commerce.budget_policy.saved', policyTarget(orgId), {
        version,
        ...body,
      });
      return { saved: { version, body, savedBy: actor.id, savedAt: now }, before };
    },
  };
}

export type BudgetPolicies = ReturnType<typeof createBudgetPolicies>;
