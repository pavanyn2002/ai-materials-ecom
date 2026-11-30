// A business's approval policy (docs/design/purchasing.md §8, P10; plan TD-05): one row a
// version, the highest in force, saved by one who holds `org:purchases:approve` on the version
// they saw. It names the members besides the owners who approve; Identity says who the business's
// active members are, asked afresh each time (a network read, so never inside a transaction).
import { AppError, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import { NO_POLICY, policyProblems, type PurchasePolicyBody } from './purchase-approval-rules';
import { commerceProcurementContexts } from './schema-procurement';
import { commercePurchasePolicies } from './schema-purchase-approvals';
import { POLICY_APPROVERS } from './settings';
import { orderStore, type Actor } from './store';

/** Identity's active members of a business with their roles, asked afresh each time. */
export type PurchaseMembers = (
  orgId: string,
) => Promise<readonly { userId: string; role: string; displayName?: string | null | undefined }[]>;

/** The policy in force for a business; version 0 and `NO_POLICY` when it never saved one. */
export interface PolicyInForce {
  version: number;
  body: PurchasePolicyBody;
  savedBy: string | null;
  savedAt: Date | null;
}

const p = commercePurchasePolicies;
/** A business has one policy: its versions are audited under the business's id. */
const policyTarget = (orgId: string) => ({ type: 'purchase_policy', id: orgId });

export function createPurchasePolicies(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  /** Identity's members; unset, whatever needs them answers 503 (it fails closed). */
  members?: PurchaseMembers | undefined;
}) {
  const { db, clock, settings } = deps;
  const { audit } = orderStore(db, clock);

  /** The business's active members now; 503 when Identity cannot say. */
  async function membersOf(orgId: string) {
    if (!deps.members) {
      throw new AppError('MEMBERS_UNAVAILABLE', 503, 'The team is unavailable; try again.');
    }
    return deps.members(orgId);
  }

  /** One business's policy and requests changed in turn, so versions and limits hold. */
  const lockOrg = (tx: Tx, orgId: string) =>
    tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`commerce.pap:${orgId}`}))`);

  async function policyOf(orgId: string, exec: Db | Tx = db): Promise<PolicyInForce> {
    const [row] = await exec
      .select()
      .from(p)
      .where(eq(p.buyerOrgId, orgId))
      .orderBy(desc(p.version))
      .limit(1);
    return row
      ? { version: row.version, body: row.body, savedBy: row.savedBy, savedAt: row.savedAt }
      : { version: 0, body: NO_POLICY, savedBy: null, savedAt: null };
  }

  /** The sites among these that are the business's own. */
  async function ownSites(orgId: string, contextIds: readonly string[]): Promise<number> {
    if (contextIds.length === 0) return 0;
    const own = await db
      .select({ id: commerceProcurementContexts.id })
      .from(commerceProcurementContexts)
      .where(
        and(
          inArray(commerceProcurementContexts.id, [...contextIds]),
          eq(commerceProcurementContexts.buyerOrgId, orgId),
        ),
      );
    return own.length;
  }

  return {
    policyOf,
    membersOf,
    lockOrg,

    /**
     * P10: the policy's next version, on the version its keeper saw (409
     * `PURCHASE_POLICY_CHANGED`). 422 `PURCHASE_POLICY_INVALID`: a bad amount or tolerance, an
     * approver twice, too many, one who is not an active member, or a site that is not the
     * business's. Requests already made keep their state: authority is asked again, under the
     * policy in force, when a purchase is placed (P12).
     */
    async setPolicy(
      orgId: string,
      input: { version: number; body: PurchasePolicyBody },
      actor: Actor,
    ): Promise<PolicyInForce> {
      const { body } = input;
      const invalid = (problems: string[]) =>
        new AppError('PURCHASE_POLICY_INVALID', 422, 'This policy cannot be saved.', { problems });
      const problems = policyProblems(body, settings.at(POLICY_APPROVERS));
      if (problems.length > 0) throw invalid(problems);
      if (body.approvers.length > 0) {
        const active = new Set((await membersOf(orgId)).map((m) => m.userId));
        if (body.approvers.some((approver) => !active.has(approver.userId))) {
          throw invalid(['every approver is an active member of the business']);
        }
        const contextIds = [...new Set(body.approvers.flatMap((ap) => ap.contextIds ?? []))];
        if ((await ownSites(orgId, contextIds)) !== contextIds.length) {
          throw invalid(['every site an approver is given is one of the business’s']);
        }
      }
      return db.transaction(async (tx) => {
        await lockOrg(tx, orgId);
        const current = await policyOf(orgId, tx);
        if (current.version !== input.version) {
          throw new AppError(
            'PURCHASE_POLICY_CHANGED',
            409,
            'The policy was saved again since you opened it; look at it as it is now.',
            { version: current.version },
          );
        }
        const now = clock.now();
        const version = current.version + 1;
        await tx
          .insert(p)
          .values({ buyerOrgId: orgId, version, body, savedBy: actor.id, savedAt: now });
        await audit(tx, actor, 'commerce.purchase_policy.saved', policyTarget(orgId), {
          version,
          enabled: body.enabled,
          approvalFromPaise: body.approvalFromPaise,
          selfApproval: body.selfApproval,
          priceToleranceBps: body.priceToleranceBps,
          approvers: body.approvers.length,
        });
        return { version, body, savedBy: actor.id, savedAt: now };
      });
    },
  };
}

export type PurchasePolicies = ReturnType<typeof createPurchasePolicies>;
