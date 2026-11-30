// Over-limit approvals (docs/design/supplier-credit.md D7, SC5; TD-17): a buyer asks its supplier to
// let one checkout of a stated amount through above the account's limit; the supplier's member
// whom its setting names approves or refuses; an approval lets one checkout of at most that amount
// through within its hours and is used up in that checkout's transaction. The limit never changes.
// It is the creditor's approval, not the business's own purchase approval (TD-05), which is asked
// first when the business's policy wants it.
import { AppError, newId } from '@platform/kernel';
import type { Tx } from '@platform/outbox';
import { and, eq, lte } from 'drizzle-orm';
import { commerceSupplierCreditOverLimits, type CreditOverLimit } from './schema-supplier-credit';
import type { CreditAccounts } from './supplier-credit-accounts';
import {
  CREDIT_ENABLED,
  CREDIT_MAX_LIMIT,
  CREDIT_OVER_LIMIT_APPROVER,
  CREDIT_OVER_LIMIT_HOURS,
} from './supplier-credit-settings';
import {
  availableOf,
  exposureOf,
  mayDecide,
  overLimitStatus,
  overLimitUsable,
  type Decider,
} from './supplier-credit-rules';
import {
  aggregateOf,
  lockAccount,
  openEntriesOf,
  supplierScope,
  type CreditContext,
} from './supplier-credit-store';
import type { Actor } from './store';

const HOUR_MS = 3_600_000;
/** A buyer has at most this many requests waiting for the supplier at once. */
const MAX_ASKED = 3;

const approvalProblem = (reason: string) =>
  new AppError(
    'SUPPLIER_CREDIT_APPROVAL',
    409,
    'That over-limit approval cannot be used for this order.',
    { reason },
  );

export function createCreditOverLimits(
  ctx: CreditContext,
  accounts: Pick<CreditAccounts, 'visible'>,
) {
  const { db, clock, settings } = ctx;

  async function lockRow(tx: Tx, id: string): Promise<CreditOverLimit> {
    const [row] = await tx
      .select()
      .from(commerceSupplierCreditOverLimits)
      .where(eq(commerceSupplierCreditOverLimits.id, id))
      .for('update');
    if (!row) throw new AppError('NOT_FOUND', 404, 'No such over-limit request.');
    return row;
  }

  const patch = async (tx: Tx, row: CreditOverLimit, set: Partial<CreditOverLimit>) => {
    const [updated] = await tx
      .update(commerceSupplierCreditOverLimits)
      .set({ ...set, version: row.version + 1, updatedAt: clock.now() })
      .where(eq(commerceSupplierCreditOverLimits.id, row.id))
      .returning();
    return updated!;
  };

  const approverOf = (supplierOrgId: string) =>
    settings.at(CREDIT_OVER_LIMIT_APPROVER, clock.now(), supplierScope(supplierOrgId));

  return {
    /** D7: whether a buyer may ask this supplier for an over-limit order at all. */
    mayAsk: (supplierOrgId: string): boolean => approverOf(supplierOrgId) !== 'nobody',

    /** D7: the buyer asks for an approval of this amount: its cart's. */
    async ask(
      buyerOrgId: string,
      accountId: string,
      amountPaise: bigint,
      note: string | null,
      actor: Actor,
    ): Promise<CreditOverLimit> {
      const account = await accounts.visible(accountId, { kind: 'buyer', orgId: buyerOrgId });
      if (!settings.at(CREDIT_ENABLED, clock.now())) {
        throw new AppError('SUPPLIER_CREDIT_UNAVAILABLE', 422, 'Supplier credit is not on offer.');
      }
      if (account.status !== 'active') {
        throw new AppError('SUPPLIER_CREDIT_UNAVAILABLE', 422, 'This account takes no new orders.');
      }
      if (approverOf(account.supplierOrgId) === 'nobody') {
        throw new AppError(
          'SUPPLIER_CREDIT_NO_APPROVER',
          409,
          'This supplier does not decide orders over the limit.',
        );
      }
      if (amountPaise <= 0n) {
        throw new AppError('VALIDATION_FAILED', 400, 'The amount must be above zero.');
      }
      const maxPaise = BigInt(
        settings.at(CREDIT_MAX_LIMIT, clock.now(), supplierScope(account.supplierOrgId)),
      );
      if (amountPaise > maxPaise) {
        throw new AppError(
          'SUPPLIER_CREDIT_LIMIT',
          422,
          'The amount is above what one account may be given.',
          {
            maxPaise: String(maxPaise),
          },
        );
      }
      return db.transaction(async (tx) => {
        const locked = await lockAccount(tx, accountId);
        // An approval is for an order that does not fit: what fits needs none (and would be spent
        // on a later order the supplier never saw).
        const exposure = exposureOf(await openEntriesOf(tx, accountId));
        if (amountPaise <= availableOf(locked.limitPaise, exposure)) {
          throw new AppError(
            'SUPPLIER_CREDIT_NOT_OVER',
            422,
            'This order fits what is available on the account; place it without an approval.',
          );
        }
        const waiting = await tx
          .select({ id: commerceSupplierCreditOverLimits.id })
          .from(commerceSupplierCreditOverLimits)
          .where(
            and(
              eq(commerceSupplierCreditOverLimits.accountId, accountId),
              eq(commerceSupplierCreditOverLimits.status, 'asked'),
            ),
          );
        if (waiting.length >= MAX_ASKED) {
          throw new AppError(
            'SUPPLIER_CREDIT_ASK_OPEN',
            409,
            'Requests are already waiting for the supplier; withdraw one or wait for its answer.',
          );
        }
        const at = clock.now();
        const [row] = await tx
          .insert(commerceSupplierCreditOverLimits)
          .values({
            id: newId('cco'),
            accountId,
            amountPaise,
            status: 'asked',
            askedBy: actor.id,
            note,
            version: 1,
            createdAt: at,
            updatedAt: at,
          })
          .returning();
        await ctx.audit(
          tx,
          actor,
          'commerce.supplier_credit.over_limit_asked',
          aggregateOf(accountId),
          {
            overLimitId: row!.id,
            amountPaise: String(amountPaise),
          },
        );
        return row!;
      });
    },

    /**
     * D7, Q6: the supplier's member whom its setting names approves or refuses (any other is 403).
     * An approval is usable for the hours the supplier's setting gives, for one checkout.
     */
    async decide(
      supplierOrgId: string,
      accountId: string,
      overLimitId: string,
      decision: { approve: boolean; reason: string | null },
      who: Decider,
      actor: Actor,
    ): Promise<CreditOverLimit> {
      await accounts.visible(accountId, { kind: 'supplier', orgId: supplierOrgId });
      if (!mayDecide(approverOf(supplierOrgId), who)) {
        throw new AppError(
          'SUPPLIER_CREDIT_DECIDER',
          403,
          'Another member of your business decides orders over the limit.',
        );
      }
      return db.transaction(async (tx) => {
        await lockAccount(tx, accountId);
        const row = await lockRow(tx, overLimitId);
        if (row.accountId !== accountId)
          throw new AppError('NOT_FOUND', 404, 'No such over-limit request.');
        if (row.status !== 'asked') {
          throw new AppError(
            'SUPPLIER_CREDIT_APPROVAL_STATE',
            409,
            `This request is already ${row.status}.`,
          );
        }
        const at = clock.now();
        const hours = settings.at(CREDIT_OVER_LIMIT_HOURS, at, supplierScope(supplierOrgId));
        const updated = await patch(tx, row, {
          status: decision.approve ? 'approved' : 'refused',
          decidedBy: actor.id,
          decidedAt: at,
          decisionReason: decision.reason,
          expiresAt: decision.approve ? new Date(at.getTime() + hours * HOUR_MS) : null,
        });
        await ctx.audit(
          tx,
          actor,
          `commerce.supplier_credit.over_limit_${updated.status}`,
          aggregateOf(accountId),
          {
            overLimitId,
            amountPaise: String(row.amountPaise),
          },
        );
        return updated;
      });
    },

    /** The buyer takes back a request nobody has answered. */
    async withdraw(
      buyerOrgId: string,
      accountId: string,
      overLimitId: string,
      actor: Actor,
    ): Promise<CreditOverLimit> {
      await accounts.visible(accountId, { kind: 'buyer', orgId: buyerOrgId });
      return db.transaction(async (tx) => {
        await lockAccount(tx, accountId);
        const row = await lockRow(tx, overLimitId);
        if (row.accountId !== accountId)
          throw new AppError('NOT_FOUND', 404, 'No such over-limit request.');
        if (row.status !== 'asked') {
          throw new AppError(
            'SUPPLIER_CREDIT_APPROVAL_STATE',
            409,
            `This request is already ${row.status}.`,
          );
        }
        const updated = await patch(tx, row, { status: 'withdrawn' });
        await ctx.audit(
          tx,
          actor,
          'commerce.supplier_credit.over_limit_withdrawn',
          aggregateOf(accountId),
          {
            overLimitId,
          },
        );
        return updated;
      });
    },

    /** The checkout's first look: this approval is the account's, and is usable for this amount. */
    async assertUsable(accountId: string, overLimitId: string, amountPaise: bigint): Promise<void> {
      const [row] = await db
        .select()
        .from(commerceSupplierCreditOverLimits)
        .where(eq(commerceSupplierCreditOverLimits.id, overLimitId));
      if (!row || row.accountId !== accountId) throw approvalProblem('unknown');
      if (!overLimitUsable(row, amountPaise, clock.now())) {
        throw approvalProblem(
          overLimitStatus(row, clock.now()) === 'approved' ? 'amount' : 'state',
        );
      }
    },

    /**
     * SC5: used up in the checkout's transaction, under the account's lock the caller holds and the
     * approval's own: once, whatever races, and for no more than it was approved for.
     */
    async use(
      tx: Tx,
      accountId: string,
      overLimitId: string,
      amountPaise: bigint,
      checkoutId: string,
      actor: Actor,
    ) {
      const row = await lockRow(tx, overLimitId);
      if (row.accountId !== accountId || !overLimitUsable(row, amountPaise, clock.now())) {
        throw approvalProblem(row.accountId !== accountId ? 'unknown' : 'state');
      }
      const updated = await patch(tx, row, { status: 'used', checkoutId });
      await ctx.audit(
        tx,
        actor,
        'commerce.supplier_credit.over_limit_used',
        aggregateOf(accountId),
        {
          overLimitId,
          checkoutId,
          amountPaise: String(amountPaise),
        },
      );
      return updated;
    },

    /** A checkout that lapsed gives its approval back, while its hours last (it is approved again). */
    async giveBack(tx: Tx, checkoutId: string): Promise<void> {
      const [row] = await tx
        .select()
        .from(commerceSupplierCreditOverLimits)
        .where(
          and(
            eq(commerceSupplierCreditOverLimits.checkoutId, checkoutId),
            eq(commerceSupplierCreditOverLimits.status, 'used'),
          ),
        )
        .for('update');
      if (!row) return;
      const lapsed = row.expiresAt !== null && row.expiresAt <= clock.now();
      await tx
        .update(commerceSupplierCreditOverLimits)
        .set({
          status: lapsed ? 'expired' : 'approved',
          checkoutId: null,
          version: row.version + 1,
          updatedAt: clock.now(),
        })
        .where(eq(commerceSupplierCreditOverLimits.id, row.id));
    },

    /** The sweep: approvals past their hours are expired. Returns how many. */
    async expireDue(): Promise<number> {
      const expired = await db
        .update(commerceSupplierCreditOverLimits)
        .set({ status: 'expired', updatedAt: clock.now() })
        .where(
          and(
            eq(commerceSupplierCreditOverLimits.status, 'approved'),
            lte(commerceSupplierCreditOverLimits.expiresAt, clock.now()),
          ),
        )
        .returning({ id: commerceSupplierCreditOverLimits.id });
      return expired.length;
    },
  };
}

export type CreditOverLimits = ReturnType<typeof createCreditOverLimits>;
