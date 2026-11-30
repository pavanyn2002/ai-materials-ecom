// The book of an account (docs/design/supplier-credit.md D6, D8, D10, D12, SC2, SC3; TD-17): the
// entry an order placed on credit takes under the account's lock, its due day once delivered, what
// a refund gives back (once, by the refund's id), the payments the supplier records, allocates and
// reverses, and the buyer's flag on one. The platform keeps the book and never the money (SC1).
import { AppError, istDate, newId } from '@platform/kernel';
import type { Tx } from '@platform/outbox';
import { and, asc, eq, sql } from 'drizzle-orm';
import { materialsOrders, type MaterialsOrder } from './schema';
import {
  commerceSupplierCreditEntries,
  commerceSupplierCreditPayments,
  type CreditAccount,
  type CreditAllocation,
  type CreditEntry,
  type CreditPayment,
  type CreditPaymentMethod,
} from './schema-supplier-credit';
import type { CreditAccounts } from './supplier-credit-accounts';
import { writeMovement } from './supplier-credit-book';
import { givenBackPaise, paymentDatedAt, signedFor } from './supplier-credit-book-rules';
import type { CreditOverLimits } from './supplier-credit-over-limits';
import {
  allocate,
  appliedTo,
  availableOf,
  capacityFor,
  dueDay,
  entryStatus,
  exposureOf,
  giveBack,
  namedProblem,
  overdueBlocks,
  owedOn,
  takesOrders,
  takeUnallocated,
  termsAccepted,
  type Named,
  type Open,
  type Unallocated,
} from './supplier-credit-rules';
import { cappedDays, isMsme, msmeMaxDays } from './msme-payment-rules';
import { CREDIT_REQUIRE_ACCEPTANCE } from './supplier-credit-settings';
import {
  aggregateOf,
  lockAccount,
  msmeRuleOf,
  openEntriesOf,
  overdueRuleOf,
  patchAccount,
  patchEntry,
  supplierScope,
  todayOf,
  type CreditContext,
} from './supplier-credit-store';
import type { Actor } from './store';

/** What a checkout asks of an account before it holds anything (D5, D6, D9). */
export interface PreparedCredit {
  accountId: string;
  supplierOrgId: string;
  buyerOrgId: string;
  /** The checkout's whole amount: its orders' goods, freight and GST. */
  amountPaise: bigint;
  /** An approval the buyer names, checked again under the account's lock (SC5). */
  overLimitId: string | null;
  /** FG-03 (msme-payments.md MP2): the supplier's Udyam number at the checkout; null when none. */
  udyamNumber: string | null;
}

/** One order of a checkout placed on credit. */
export interface CreditOrder {
  orderId: string;
  holdId: string;
  amountPaise: bigint;
}

export interface PaymentInput {
  amountPaise: bigint;
  receivedOn: string;
  method: CreditPaymentMethod;
  reference: string | null;
  note: string | null;
  /** Names the entries it pays and how much of it each takes; without it, oldest due first. */
  named?: readonly Named[] | undefined;
  requestKey: string;
}

/** A payment may be dated up to this many days ago. */
const PAYMENT_BACKDATE_DAYS = 400;
const MAX_PAYMENT_PAISE = 10_000_000_000_000n;

const isUniqueViolation = (error: unknown): boolean =>
  (error as { cause?: { code?: string } }).cause?.code === '23505' ||
  (error as { code?: string }).code === '23505';

const refusal = (
  code: string,
  status: number,
  message: string,
  details?: Record<string, unknown>,
) => new AppError(code, status, message, details);

/** D5, D6, D9, Q7: why an account cannot take this checkout now, or none (an approval is needed). */
export function assertTakes(
  ctx: CreditContext,
  account: CreditAccount,
  open: readonly CreditEntry[],
  totalPaise: bigint,
  mayAsk: boolean,
  hasApproval: boolean,
): void {
  if (!takesOrders(account.status)) {
    throw refusal('SUPPLIER_CREDIT_UNAVAILABLE', 422, 'This account takes no new orders.');
  }
  const required = ctx.settings.at(
    CREDIT_REQUIRE_ACCEPTANCE,
    ctx.clock.now(),
    supplierScope(account.supplierOrgId),
  );
  if (!termsAccepted(account, required)) {
    throw refusal(
      'SUPPLIER_CREDIT_TERMS',
      409,
      'Accept the supplier’s credit limit and days before placing an order on credit.',
      { limitPaise: String(account.limitPaise), termsDays: account.termsDays },
    );
  }
  if (overdueBlocks(open, todayOf(ctx), overdueRuleOf(ctx, account.supplierOrgId))) {
    throw refusal(
      'SUPPLIER_CREDIT_OVERDUE',
      409,
      'An order on this account is past its due day; pay the supplier before ordering on credit again.',
    );
  }
  const available = availableOf(account.limitPaise, exposureOf(open));
  const capacity = capacityFor(available, totalPaise);
  if (!capacity.fits && !hasApproval) {
    throw refusal(
      'SUPPLIER_CREDIT_OVER_LIMIT',
      409,
      'This order is above what is available on the supplier’s credit.',
      { availablePaise: String(available), shortPaise: String(capacity.shortPaise), mayAsk },
    );
  }
}

export function createCreditLedger(
  ctx: CreditContext,
  deps: {
    accounts: Pick<CreditAccounts, 'visible'>;
    overLimits: Pick<CreditOverLimits, 'use' | 'giveBack' | 'mayAsk'>;
  },
) {
  const { db, clock } = ctx;

  /** The account's recorded payments with money no entry has taken, oldest first. */
  const unallocatedPayments = (tx: Tx, accountId: string) =>
    tx
      .select()
      .from(commerceSupplierCreditPayments)
      .where(
        and(
          eq(commerceSupplierCreditPayments.accountId, accountId),
          eq(commerceSupplierCreditPayments.status, 'recorded'),
          sql`${commerceSupplierCreditPayments.unallocatedPaise} > 0`,
        ),
      )
      .orderBy(
        asc(commerceSupplierCreditPayments.createdAt),
        asc(commerceSupplierCreditPayments.id),
      )
      .for('update');

  const updatePayment = (tx: Tx, row: CreditPayment, set: Partial<CreditPayment>) =>
    tx
      .update(commerceSupplierCreditPayments)
      .set({ ...set, version: row.version + 1, updatedAt: clock.now() })
      .where(eq(commerceSupplierCreditPayments.id, row.id));

  const asUnallocated = (p: CreditPayment): Unallocated => ({
    id: p.id,
    unallocatedPaise: p.unallocatedPaise,
    allocations: p.allocations,
  });

  /** D10: a new entry takes the money recorded before it, oldest payment first. */
  async function takeRecorded(tx: Tx, account: CreditAccount, entry: CreditEntry) {
    const payments = await unallocatedPayments(tx, account.id);
    const taken = takeUnallocated(owedOn(entry), payments);
    if (taken.length === 0) return { entry, account };
    let sum = 0n;
    for (const part of taken) {
      const payment = payments.find((p) => p.id === part.id)!;
      const next = appliedTo(asUnallocated(payment), entry.id, part.takenPaise);
      await updatePayment(tx, payment, {
        allocations: next.allocations,
        unallocatedPaise: next.unallocatedPaise,
      });
      sum += part.takenPaise;
    }
    const paidPaise = entry.paidPaise + sum;
    const updatedEntry = await patchEntry(ctx, tx, entry, {
      paidPaise,
      status: entryStatus({ ...entry, paidPaise }),
    });
    const updatedAccount = await patchAccount(ctx, tx, account, {
      unallocatedPaise: account.unallocatedPaise - sum,
    });
    return { entry: updatedEntry, account: updatedAccount };
  }

  /** D12: an entry reduced by `takePaise`, once by `key`; what it was paid beyond what is left is given back. */
  async function reduce(
    tx: Tx,
    account: CreditAccount,
    entry: CreditEntry,
    key: string,
    takePaise: bigint,
    actor: Actor | null,
  ): Promise<void> {
    if (entry.reversalIds.includes(key)) return;
    const room = entry.amountPaise - entry.reversedPaise;
    const reversedPaise = entry.reversedPaise + (takePaise < room ? takePaise : room);
    const keepable = entry.amountPaise - reversedPaise;
    const excess = entry.paidPaise > keepable ? entry.paidPaise - keepable : 0n;
    let given = 0n;
    if (excess > 0n) {
      const payments = await tx
        .select()
        .from(commerceSupplierCreditPayments)
        .where(
          and(
            eq(commerceSupplierCreditPayments.accountId, account.id),
            eq(commerceSupplierCreditPayments.status, 'recorded'),
            sql`${commerceSupplierCreditPayments.allocations} @> ${JSON.stringify([{ entryId: entry.id }])}::jsonb`,
          ),
        )
        .orderBy(
          asc(commerceSupplierCreditPayments.createdAt),
          asc(commerceSupplierCreditPayments.id),
        )
        .for('update');
      const back = giveBack(entry.id, excess, payments.map(asUnallocated));
      for (const changed of back.changed) {
        const payment = payments.find((p) => p.id === changed.id)!;
        await updatePayment(tx, payment, {
          allocations: changed.allocations,
          unallocatedPaise: changed.unallocatedPaise,
        });
      }
      given = excess - back.leftPaise;
    }
    const paidPaise = entry.paidPaise - excess;
    await patchEntry(ctx, tx, entry, {
      reversedPaise,
      paidPaise,
      status: entryStatus({ amountPaise: entry.amountPaise, reversedPaise, paidPaise }),
      reversalIds: [...entry.reversalIds, key],
    });
    if (given > 0n) {
      await patchAccount(ctx, tx, account, { unallocatedPaise: account.unallocatedPaise + given });
    }
    // §12 CB1, CB4: the book moves by the change in owed less what went back to paid ahead.
    const at = clock.now();
    await writeMovement(tx, {
      account,
      kind: 'given_back',
      amountPaise: givenBackPaise(entry, { ...entry, reversedPaise, paidPaise }, given),
      occurredAt: at,
      orderId: entry.orderId,
      ref: `${entry.id}:${key}`,
      postedAt: at,
    });
    await ctx.audit(
      tx,
      actor,
      'commerce.supplier_credit.reversed',
      aggregateOf(entry.id, 'supplier_credit_entry'),
      {
        orderId: entry.orderId,
        key,
        amountPaise: String(reversedPaise - entry.reversedPaise),
        givenBackPaise: String(given),
      },
    );
  }

  async function entryOfOrder(tx: Tx, orderId: string) {
    const [found] = await tx
      .select({
        id: commerceSupplierCreditEntries.id,
        accountId: commerceSupplierCreditEntries.accountId,
      })
      .from(commerceSupplierCreditEntries)
      .where(eq(commerceSupplierCreditEntries.orderId, orderId));
    return found;
  }

  /** The entry for update, under its account's lock (taken first, as everywhere). */
  async function lockEntry(tx: Tx, orderId: string) {
    const found = await entryOfOrder(tx, orderId);
    if (!found) return null;
    const account = await lockAccount(tx, found.accountId);
    const [entry] = await tx
      .select()
      .from(commerceSupplierCreditEntries)
      .where(eq(commerceSupplierCreditEntries.id, found.id))
      .for('update');
    return entry ? { account, entry } : null;
  }

  async function assertPaymentInput(input: PaymentInput): Promise<void> {
    const today = todayOf(ctx);
    const earliest = istDate(new Date(clock.now().getTime() - PAYMENT_BACKDATE_DAYS * 86_400_000));
    if (input.receivedOn > today || input.receivedOn < earliest) {
      throw refusal(
        'SUPPLIER_CREDIT_PAYMENT_DAY',
        422,
        'A payment is dated today or a day in the past year, never ahead.',
      );
    }
    if (input.amountPaise <= 0n || input.amountPaise > MAX_PAYMENT_PAISE) {
      throw refusal(
        'SUPPLIER_CREDIT_PAYMENT_AMOUNT',
        422,
        'The payment is not an amount above zero.',
      );
    }
  }

  const sameRequest = (row: CreditPayment, accountId: string, input: PaymentInput) =>
    row.accountId === accountId &&
    row.amountPaise === input.amountPaise &&
    row.receivedOn === input.receivedOn &&
    row.method === input.method;

  async function paymentByKey(supplierOrgId: string, key: string) {
    const [row] = await db
      .select()
      .from(commerceSupplierCreditPayments)
      .where(
        and(
          eq(commerceSupplierCreditPayments.supplierOrgId, supplierOrgId),
          eq(commerceSupplierCreditPayments.requestKey, key),
        ),
      );
    return row;
  }

  return {
    assertTakes: (
      account: CreditAccount,
      open: readonly CreditEntry[],
      totalPaise: bigint,
      hasApproval: boolean,
    ) =>
      assertTakes(
        ctx,
        account,
        open,
        totalPaise,
        deps.overLimits.mayAsk(account.supplierOrgId),
        hasApproval,
      ),

    /**
     * SC2: the checkout's entries, in its transaction under the account's lock: what is available
     * is read after the lock and the order amounts taken from it, so two checkouts at once never
     * together exceed the limit (or the approval used). A checkout that does not commit takes nothing.
     */
    async take(
      tx: Tx,
      prepared: PreparedCredit,
      input: { checkoutId: string; orders: readonly CreditOrder[]; actor: Actor },
    ): Promise<CreditEntry[]> {
      let account = await lockAccount(tx, prepared.accountId);
      const open = await openEntriesOf(tx, account.id);
      const total = input.orders.reduce((sum, o) => sum + o.amountPaise, 0n);
      const fits = capacityFor(availableOf(account.limitPaise, exposureOf(open)), total).fits;
      assertTakes(
        ctx,
        account,
        open,
        total,
        deps.overLimits.mayAsk(account.supplierOrgId),
        !fits && prepared.overLimitId !== null,
      );
      let overLimitId: string | null = null;
      if (!fits) {
        overLimitId = prepared.overLimitId;
        await deps.overLimits.use(
          tx,
          account.id,
          overLimitId!,
          total,
          input.checkoutId,
          input.actor,
        );
      }
      const at = clock.now();
      // MP2: an MSME supplier's order falls due within the MSMED Act's days, whatever the account's.
      const msme = msmeRuleOf(ctx);
      const udyamNumber = isMsme(msme, prepared.udyamNumber) ? prepared.udyamNumber : null;
      const termsDays = cappedDays(
        account.termsDays,
        msmeMaxDays(msme, udyamNumber, account.writtenAgreement),
      );
      const entries: CreditEntry[] = [];
      for (const order of input.orders) {
        const [row] = await tx
          .insert(commerceSupplierCreditEntries)
          .values({
            id: newId('cce'),
            accountId: account.id,
            orderId: order.orderId,
            checkoutId: input.checkoutId,
            holdId: order.holdId,
            amountPaise: order.amountPaise,
            termsDays,
            udyamNumber,
            writtenAgreement: account.writtenAgreement,

            reversedPaise: 0n,
            paidPaise: 0n,
            status: 'open',
            disputed: false,
            overLimitId,
            reversalIds: [],
            remindedOffsets: [],
            version: 1,
            createdAt: at,
            updatedAt: at,
          })
          .returning();
        // §12: the order drawn on the book; money paid ahead that it takes moves nothing there.
        await writeMovement(tx, {
          account,
          kind: 'drawn',
          amountPaise: signedFor('drawn', order.amountPaise),
          occurredAt: at,
          orderId: order.orderId,
          ref: row!.id,
          postedAt: at,
        });
        const taken = await takeRecorded(tx, account, row!);
        account = taken.account;
        entries.push(taken.entry);
        await ctx.audit(
          tx,
          input.actor,
          'commerce.supplier_credit.entry_placed',
          aggregateOf(row!.id, 'supplier_credit_entry'),
          {
            accountId: account.id,
            orderId: order.orderId,
            amountPaise: String(order.amountPaise),
            overLimitId,
          },
        );
      }
      return entries;
    },

    /** D8: the order was delivered in full: its due day is the account's terms later. */
    async delivered(tx: Tx, order: Pick<MaterialsOrder, 'id' | 'deliveredAt'>): Promise<void> {
      const locked = await lockEntry(tx, order.id);
      if (!locked || locked.entry.deliveredOn !== null) return;
      const deliveredOn = istDate(order.deliveredAt ?? clock.now());
      await patchEntry(ctx, tx, locked.entry, {
        deliveredOn,
        dueOn: dueDay(deliveredOn, locked.entry.termsDays),
      });
    },

    /** D12, SC3: what Payments refunded of the order's hold, taken off what is owed once, by its id. */
    async refunded(
      tx: Tx,
      orderId: string,
      holdId: string,
      refundId: string,
      amountPaise: bigint,
    ): Promise<void> {
      const locked = await lockEntry(tx, orderId);
      if (!locked || locked.entry.holdId !== holdId) return;
      await reduce(tx, locked.account, locked.entry, `refund:${refundId}`, amountPaise, null);
    },

    /** An order of a checkout that lapsed unpaid is reversed in full, and its approval given back. */
    async lapsed(tx: Tx, checkoutId: string): Promise<void> {
      const rows = await tx
        .select({ orderId: commerceSupplierCreditEntries.orderId })
        .from(commerceSupplierCreditEntries)
        .where(eq(commerceSupplierCreditEntries.checkoutId, checkoutId));
      for (const { orderId } of rows) {
        const locked = await lockEntry(tx, orderId);
        if (!locked) continue;
        await reduce(
          tx,
          locked.account,
          locked.entry,
          `lapse:${checkoutId}`,
          locked.entry.amountPaise,
          null,
        );
      }
      if (rows.length > 0) await deps.overLimits.giveBack(tx, checkoutId);
    },

    /**
     * D10: a payment the supplier says it received: allocated oldest due first, or to the entries it
     * names; what no entry takes stays on the account. The same key again answers the same payment.
     */
    async record(
      supplierOrgId: string,
      accountId: string,
      input: PaymentInput,
      actor: Actor,
    ): Promise<CreditPayment> {
      await deps.accounts.visible(accountId, { kind: 'supplier', orgId: supplierOrgId });
      const replay = await paymentByKey(supplierOrgId, input.requestKey);
      const mismatch = () =>
        refusal('IDEMPOTENCY_MISMATCH', 409, 'This key was used for another payment.');
      if (replay) {
        if (!sameRequest(replay, accountId, input)) throw mismatch();
        return replay;
      }
      await assertPaymentInput(input);
      try {
        return await db.transaction(async (tx) => {
          const account = await lockAccount(tx, accountId);
          const open = await openEntriesOf(tx, accountId);
          const entries: Open[] = open.map((e) => ({
            id: e.id,
            owedPaise: owedOn(e),
            dueOn: e.dueOn,
            createdAt: e.createdAt,
          }));
          const problem = input.named
            ? namedProblem(input.amountPaise, entries, input.named)
            : null;
          if (problem) {
            throw refusal(
              'SUPPLIER_CREDIT_ALLOCATION',
              422,
              'The payment cannot be applied as named.',
              {
                reason: problem,
              },
            );
          }
          const applied = allocate(input.amountPaise, entries, input.named);
          const at = clock.now();
          const [payment] = await tx
            .insert(commerceSupplierCreditPayments)
            .values({
              id: newId('ccp'),
              accountId,
              supplierOrgId,
              amountPaise: input.amountPaise,
              receivedOn: input.receivedOn,
              method: input.method,
              reference: input.reference,
              note: input.note,
              allocations: applied.allocations,
              unallocatedPaise: applied.unallocatedPaise,
              status: 'recorded',
              recordedBy: actor.id,
              requestKey: input.requestKey,
              version: 1,
              createdAt: at,
              updatedAt: at,
            })
            .returning();
          for (const share of applied.allocations) {
            const entry = open.find((e) => e.id === share.entryId)!;
            const paidPaise = entry.paidPaise + BigInt(share.paise);
            await patchEntry(ctx, tx, entry, {
              paidPaise,
              status: entryStatus({ ...entry, paidPaise }),
            });
          }
          if (applied.unallocatedPaise > 0n) {
            await patchAccount(ctx, tx, account, {
              unallocatedPaise: account.unallocatedPaise + applied.unallocatedPaise,
            });
          }
          // §12: the whole payment comes off the book on the day it was received; what no order
          // took is paid ahead.
          await writeMovement(tx, {
            account,
            kind: 'paid',
            amountPaise: signedFor('paid', input.amountPaise),
            occurredAt: paymentDatedAt(input.receivedOn),
            paymentId: payment!.id,
            ref: payment!.id,
            postedAt: at,
          });
          await ctx.audit(
            tx,
            actor,
            'commerce.supplier_credit.payment_recorded',
            aggregateOf(accountId),
            {
              paymentId: payment!.id,
              amountPaise: String(input.amountPaise),
              entries: applied.allocations.length,
              unallocatedPaise: String(applied.unallocatedPaise),
            },
          );
          return payment!;
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        const winner = await paymentByKey(supplierOrgId, input.requestKey);
        if (!winner) throw error;
        if (!sameRequest(winner, accountId, input)) throw mismatch();
        return winner;
      }
    },

    /** D10: a payment recorded wrongly is reversed with a reason: its allocations undone, never edited. */
    async reverse(
      supplierOrgId: string,
      accountId: string,
      paymentId: string,
      reason: string,
      actor: Actor,
    ): Promise<CreditPayment> {
      await deps.accounts.visible(accountId, { kind: 'supplier', orgId: supplierOrgId });
      return db.transaction(async (tx) => {
        const account = await lockAccount(tx, accountId);
        const [payment] = await tx
          .select()
          .from(commerceSupplierCreditPayments)
          .where(
            and(
              eq(commerceSupplierCreditPayments.id, paymentId),
              eq(commerceSupplierCreditPayments.accountId, accountId),
            ),
          )
          .for('update');
        if (!payment) throw new AppError('NOT_FOUND', 404, 'No such payment.');
        if (payment.status === 'reversed') return payment;
        let undone = payment.unallocatedPaise;
        for (const share of payment.allocations as CreditAllocation[]) {
          const [entry] = await tx
            .select()
            .from(commerceSupplierCreditEntries)
            .where(eq(commerceSupplierCreditEntries.id, share.entryId))
            .for('update');
          if (!entry) continue;
          undone += BigInt(share.paise);
          const paidPaise = entry.paidPaise - BigInt(share.paise);
          await patchEntry(ctx, tx, entry, {
            paidPaise,
            status: entryStatus({ ...entry, paidPaise }),
          });
        }
        await patchAccount(ctx, tx, account, {
          unallocatedPaise: account.unallocatedPaise - payment.unallocatedPaise,
        });
        const at = clock.now();
        const [updated] = await tx
          .update(commerceSupplierCreditPayments)
          .set({
            status: 'reversed',
            reversedBy: actor.id,
            reversedAt: at,
            reverseReason: reason,
            version: payment.version + 1,
            updatedAt: at,
          })
          .where(eq(commerceSupplierCreditPayments.id, paymentId))
          .returning();
        // §12: what the payment had paid and kept ahead is owed again, from now.
        await writeMovement(tx, {
          account,
          kind: 'payment_reversed',
          amountPaise: undone,
          occurredAt: at,
          paymentId,
          ref: paymentId,
          postedAt: at,
        });
        await ctx.audit(
          tx,
          actor,
          'commerce.supplier_credit.payment_reversed',
          aggregateOf(accountId),
          {
            paymentId,
            amountPaise: String(payment.amountPaise),
            reason,
          },
        );
        return updated!;
      });
    },

    /** D10: the buyer says a payment is not theirs: a note to the supplier; nothing changes by itself. */
    async flag(
      buyerOrgId: string,
      accountId: string,
      paymentId: string,
      note: string,
      actor: Actor,
    ): Promise<CreditPayment> {
      await deps.accounts.visible(accountId, { kind: 'buyer', orgId: buyerOrgId });
      return db.transaction(async (tx) => {
        await lockAccount(tx, accountId);
        const [payment] = await tx
          .select()
          .from(commerceSupplierCreditPayments)
          .where(
            and(
              eq(commerceSupplierCreditPayments.id, paymentId),
              eq(commerceSupplierCreditPayments.accountId, accountId),
            ),
          )
          .for('update');
        if (!payment) throw new AppError('NOT_FOUND', 404, 'No such payment.');
        if (payment.flaggedAt) return payment;
        const at = clock.now();
        const [updated] = await tx
          .update(commerceSupplierCreditPayments)
          .set({
            flaggedBy: actor.id,
            flaggedAt: at,
            flagNote: note,
            version: payment.version + 1,
            updatedAt: at,
          })
          .where(eq(commerceSupplierCreditPayments.id, paymentId))
          .returning();
        await ctx.audit(
          tx,
          actor,
          'commerce.supplier_credit.payment_flagged',
          aggregateOf(accountId),
          {
            paymentId,
          },
        );
        return updated!;
      });
    },

    /** The orders' ids whose entries a sweep stamps with a due day (delivered, none yet). */
    async undated(limit: number): Promise<{ orderId: string; deliveredAt: Date }[]> {
      const rows = await db
        .select({
          orderId: commerceSupplierCreditEntries.orderId,
          deliveredAt: materialsOrders.deliveredAt,
        })
        .from(commerceSupplierCreditEntries)
        .innerJoin(materialsOrders, eq(materialsOrders.id, commerceSupplierCreditEntries.orderId))
        .where(
          and(
            eq(commerceSupplierCreditEntries.status, 'open'),
            sql`${commerceSupplierCreditEntries.deliveredOn} is null`,
            sql`${materialsOrders.deliveredAt} is not null`,
          ),
        )
        .limit(limit);
      return rows.flatMap((r) =>
        r.deliveredAt ? [{ orderId: r.orderId, deliveredAt: r.deliveredAt }] : [],
      );
    },
  };
}

export type CreditLedger = ReturnType<typeof createCreditLedger>;
