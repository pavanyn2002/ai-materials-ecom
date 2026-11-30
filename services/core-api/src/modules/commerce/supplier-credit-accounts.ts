// A supplier's credit accounts (docs/design/supplier-credit.md D2, D3, D15, Q7; TD-17): its own
// switch, opening an account for a verified buying business with a limit and terms, changing,
// pausing and closing it, the buyer's acceptance of the terms in force, and the reads of an account
// by its buyer, its supplier and Ops. A buyer or supplier who is not a party to an account finds it
// absent (SC7). Nothing here moves money.
import { AppError, newId } from '@platform/kernel';
import type { Tx } from '@platform/outbox';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  commerceSupplierCreditAccounts,
  commerceSupplierCreditEntries,
  commerceSupplierCreditOverLimits,
  commerceSupplierCreditPayments,
  commerceSupplierCreditSuppliers,
  type CreditAccount,
  type CreditAccountStatus,
  type CreditEntry,
  type CreditOverLimit,
  type CreditPayment,
  type CreditSupplier,
} from './schema-supplier-credit';
import type { TradePricing } from './ports';
import {
  CREDIT_DEFAULT_TERMS,
  CREDIT_ENABLED,
  CREDIT_MAX_LIMIT,
  CREDIT_REQUIRE_ACCEPTANCE,
} from './supplier-credit-settings';
import { cappedDays, msmeMaxDays, overCap } from './msme-payment-rules';
import { standingOf, takesOrders, termsAccepted, type Standing } from './supplier-credit-rules';
import {
  accountNotFound,
  aggregateOf,
  entriesByAccount,
  figuresOf,
  lockAccount,
  msmeRuleOf,
  overdueRuleOf,
  patchAccount,
  supplierScope,
  todayOf,
  type CreditContext,
  type Figures,
} from './supplier-credit-store';
import type { Actor } from './store';

const LIST_LIMIT = 200;
const DETAIL_ENTRIES = 200;
const DETAIL_PAYMENTS = 100;

/** An account as its parties see it: its terms and figures. */
export interface AccountView extends Figures {
  id: string;
  supplierOrgId: string;
  buyerOrgId: string;
  supplierName: string | null;
  buyerName: string | null;
  status: CreditAccountStatus;
  limitPaise: bigint;
  termsDays: number;
  termsVersion: number;
  /** Q7: the buyer accepted the terms now in force. */
  accepted: boolean;
  acceptedAt: Date | null;
  unallocatedPaise: bigint;
  pausedReason: string | null;
  /** FG-03 (MP1): the days are agreed with the buyer in writing, as the supplier says. */
  writtenAgreement: boolean;
  /** The supplier's Udyam number, null when it gave none. */
  udyamNumber: string | null;
  /** MP1: the most days the buyer may be given to pay; null when the MSMED Act's days do not apply. */
  msmeMaxDays: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface EntryView {
  id: string;
  orderId: string;
  amountPaise: bigint;
  reversedPaise: bigint;
  paidPaise: bigint;
  owedPaise: bigint;
  status: CreditEntry['status'];
  standing: Standing;
  deliveredOn: string | null;
  dueOn: string | null;
  /** MP2: the order's days, capped for an MSME supplier, and whether it was placed under the Act. */
  termsDays: number;
  msme: boolean;
  createdAt: Date;
}

export interface AccountDetail {
  account: AccountView;
  entries: EntryView[];
  payments: CreditPayment[];
  overLimits: CreditOverLimit[];
}

/** One order's entry on credit and the account it is on (TD-12's payment views). */
export interface OrderCredit {
  accountId: string;
  entry: EntryView;
}

/** Who looks at an account: its buyer, its supplier or Ops; each finds only its own. */
export type Viewer = { kind: 'buyer' | 'supplier'; orgId: string } | { kind: 'ops' };

/** Opening needs a limit; changing may change any of these. */
export interface PutInput {
  limitPaise?: bigint | undefined;
  termsDays?: number | undefined;
  status?: CreditAccountStatus | undefined;
  pausedReason?: string | undefined;
  /** FG-03 (MP1): the days are agreed with the buyer in writing. */
  writtenAgreement?: boolean | undefined;
}

const unavailable = (message: string) => new AppError('SUPPLIER_CREDIT_UNAVAILABLE', 422, message);

export function createCreditAccounts(
  ctx: CreditContext,
  deps: {
    trade?: Pick<TradePricing, 'buyers'> | undefined;
    names?: ((orgIds: readonly string[]) => Promise<Map<string, string>>) | undefined;
    /** Network: a supplier's Udyam number (CP3), null when it gave none. Unset: none has one. */
    udyamOf?: ((orgId: string) => Promise<string | null>) | undefined;
  },
) {
  const { db, clock, settings } = ctx;
  const now = () => clock.now();
  const featureOn = () => settings.at(CREDIT_ENABLED, now());

  async function nameMap(orgIds: readonly string[]): Promise<Map<string, string>> {
    if (!deps.names || orgIds.length === 0) return new Map();
    return deps.names([...new Set(orgIds)]).catch(() => new Map<string, string>());
  }

  /** MP1: the supplier's Udyam number as Network has it now; null when none, or none is wired. */
  async function udyamOf(supplierOrgId: string): Promise<string | null> {
    return deps.udyamOf ? deps.udyamOf(supplierOrgId) : null;
  }

  /** Udyam numbers for the suppliers a list shows; a failed read shows none (display only). */
  async function udyamMap(orgIds: readonly string[]): Promise<Map<string, string | null>> {
    const unique = [...new Set(orgIds)];
    const found = await Promise.all(
      unique.map((id) => udyamOf(id).catch((): string | null => null)),
    );
    return new Map(unique.map((id, i) => [id, found[i] ?? null]));
  }

  /** MP1, MP2: the days asked for are within an MSME supplier's cap, or the refusal. */
  function assertMsmeDays(udyamNumber: string | null, termsDays: number, written: boolean): void {
    const max = msmeMaxDays(msmeRuleOf(ctx), udyamNumber, written);
    if (overCap(termsDays, max)) {
      throw new AppError(
        'SUPPLIER_CREDIT_MSME_DAYS',
        422,
        written
          ? `As a registered MSME you may give at most ${max} days to pay, agreed in writing.`
          : `As a registered MSME you may give at most ${max} days to pay without a written agreement.`,
        { maxDays: max, writtenAgreement: written },
      );
    }
  }

  function viewOf(
    account: CreditAccount,
    entries: readonly CreditEntry[],
    names: ReadonlyMap<string, string>,
    udyams: ReadonlyMap<string, string | null> = new Map(),
  ): AccountView {
    const udyamNumber = udyams.get(account.supplierOrgId) ?? null;
    const required = settings.at(
      CREDIT_REQUIRE_ACCEPTANCE,
      now(),
      supplierScope(account.supplierOrgId),
    );
    return {
      ...figuresOf(account, entries, todayOf(ctx), overdueRuleOf(ctx, account.supplierOrgId)),
      id: account.id,
      supplierOrgId: account.supplierOrgId,
      buyerOrgId: account.buyerOrgId,
      supplierName: names.get(account.supplierOrgId) ?? null,
      buyerName: names.get(account.buyerOrgId) ?? null,
      status: account.status,
      limitPaise: account.limitPaise,
      termsDays: account.termsDays,
      termsVersion: account.termsVersion,
      accepted: termsAccepted(account, required),
      acceptedAt: account.acceptedAt,
      unallocatedPaise: account.unallocatedPaise,
      pausedReason: account.pausedReason,
      writtenAgreement: account.writtenAgreement,
      udyamNumber,
      msmeMaxDays: msmeMaxDays(msmeRuleOf(ctx), udyamNumber, account.writtenAgreement),
      createdAt: account.createdAt,
      updatedAt: account.updatedAt,
    };
  }

  async function views(accounts: readonly CreditAccount[]): Promise<AccountView[]> {
    const [byAccount, names, udyams] = await Promise.all([
      entriesByAccount(
        db,
        accounts.map((a) => a.id),
      ),
      nameMap(accounts.flatMap((a) => [a.supplierOrgId, a.buyerOrgId])),
      udyamMap(accounts.map((a) => a.supplierOrgId)),
    ]);
    return accounts.map((a) => viewOf(a, byAccount.get(a.id) ?? [], names, udyams));
  }

  /** SC7: an account is its parties' alone; anyone else gets 404, never 403. */
  async function visible(accountId: string, viewer: Viewer): Promise<CreditAccount> {
    const [row] = await db
      .select()
      .from(commerceSupplierCreditAccounts)
      .where(eq(commerceSupplierCreditAccounts.id, accountId));
    if (!row) throw accountNotFound();
    if (viewer.kind === 'buyer' && row.buyerOrgId !== viewer.orgId) throw accountNotFound();
    if (viewer.kind === 'supplier' && row.supplierOrgId !== viewer.orgId) throw accountNotFound();
    return row;
  }

  /** D2: only a verified business can hold an account; a person cannot. */
  async function assertVerifiedBuyer(buyerOrgId: string): Promise<void> {
    const verified = deps.trade ? await deps.trade.buyers([buyerOrgId]) : [];
    if (verified.length === 0) {
      throw new AppError(
        'SUPPLIER_CREDIT_BUYER_UNVERIFIED',
        422,
        'Credit is opened for a verified business only.',
      );
    }
  }

  function assertLimit(supplierOrgId: string, limitPaise: bigint): void {
    const max = BigInt(settings.at(CREDIT_MAX_LIMIT, now(), supplierScope(supplierOrgId)));
    if (limitPaise <= 0n || limitPaise > max) {
      throw new AppError(
        'SUPPLIER_CREDIT_LIMIT',
        422,
        'The limit is above what one account may be given, or is not a positive amount.',
        { maxPaise: String(max) },
      );
    }
  }

  const assertTerms = (days: number): void => {
    if (!Number.isInteger(days) || days < 1 || days > 180) {
      throw new AppError('SUPPLIER_CREDIT_TERMS_DAYS', 422, 'The terms are 1 to 180 days.');
    }
  };

  async function lockPair(tx: Tx, supplierOrgId: string, buyerOrgId: string) {
    const [row] = await tx
      .select()
      .from(commerceSupplierCreditAccounts)
      .where(
        and(
          eq(commerceSupplierCreditAccounts.supplierOrgId, supplierOrgId),
          eq(commerceSupplierCreditAccounts.buyerOrgId, buyerOrgId),
        ),
      )
      .for('update');
    return row;
  }

  async function offeredOf(supplierOrgId: string): Promise<{ offered: boolean; version: number }> {
    const [row] = await db
      .select()
      .from(commerceSupplierCreditSuppliers)
      .where(eq(commerceSupplierCreditSuppliers.supplierOrgId, supplierOrgId));
    return { offered: row?.offered ?? false, version: row?.version ?? 0 };
  }

  return {
    views,
    viewOf,
    visible,
    udyamOf,

    /** D3: the supplier's own switch; off until it opts in. */
    offered: offeredOf,

    /** D3: a supplier opts in or out. Out stops new orders; what is owed stays owed. */
    async setOffered(supplierOrgId: string, offered: boolean, actor: Actor) {
      if (offered && !featureOn()) {
        throw unavailable('Supplier credit is not on offer yet.');
      }
      return db.transaction(async (tx) => {
        const at = now();
        const [row] = await tx
          .insert(commerceSupplierCreditSuppliers)
          .values({ supplierOrgId, offered, updatedBy: actor.id, version: 1, updatedAt: at })
          .onConflictDoUpdate({
            target: commerceSupplierCreditSuppliers.supplierOrgId,
            set: {
              offered,
              updatedBy: actor.id,
              version: sql`${commerceSupplierCreditSuppliers.version} + 1`,
              updatedAt: at,
            },
          })
          .returning();
        await ctx.audit(
          tx,
          actor,
          'commerce.supplier_credit.offer_set',
          aggregateOf(supplierOrgId, 'supplier'),
          {
            offered,
          },
        );
        return {
          offered: (row as CreditSupplier).offered,
          version: (row as CreditSupplier).version,
        };
      });
    },

    /**
     * D2, D3: opens the account for this buyer, or changes the one that exists (a closed one is
     * closed for good). A new limit or new days make new terms, which the buyer accepts again (Q7).
     */
    async put(
      supplierOrgId: string,
      buyerOrgId: string,
      input: PutInput,
      actor: Actor,
    ): Promise<AccountView> {
      if (supplierOrgId === buyerOrgId) {
        throw new AppError(
          'SUPPLIER_CREDIT_BUYER',
          422,
          'A supplier cannot give credit to itself.',
        );
      }
      if (input.termsDays !== undefined) assertTerms(input.termsDays);
      if (input.limitPaise !== undefined) assertLimit(supplierOrgId, input.limitPaise);
      // MP1: read before the lock; Network's party row is not the account's.
      const udyamNumber = await udyamOf(supplierOrgId);
      const account = await db
        .transaction(async (tx) => {
          const current = await lockPair(tx, supplierOrgId, buyerOrgId);
          if (!current) return create(tx, supplierOrgId, buyerOrgId, input, udyamNumber, actor);
          return change(tx, current, input, udyamNumber, actor);
        })
        .catch((error: unknown) => {
          // Two first requests at once: the second finds the account the first made.
          const code =
            (error as { cause?: { code?: string }; code?: string }).cause?.code ??
            (error as { code?: string }).code;
          if (code !== '23505') throw error;
          throw new AppError(
            'SUPPLIER_CREDIT_EXISTS',
            409,
            'This account was just opened; look again and change it.',
          );
        });
      const [view] = await views([account]);
      return view!;
    },

    /** Q7: the buyer accepts the limit and days now in force. */
    async accept(buyerOrgId: string, accountId: string, actor: Actor): Promise<AccountView> {
      await visible(accountId, { kind: 'buyer', orgId: buyerOrgId });
      const account = await db.transaction(async (tx) => {
        const row = await lockAccount(tx, accountId);
        if (row.acceptedVersion === row.termsVersion) return row;
        const updated = await patchAccount(ctx, tx, row, {
          acceptedVersion: row.termsVersion,
          acceptedBy: actor.id,
          acceptedAt: now(),
        });
        await ctx.audit(tx, actor, 'commerce.supplier_credit.terms_accepted', aggregateOf(row.id), {
          termsVersion: row.termsVersion,
          limitPaise: String(row.limitPaise),
          termsDays: row.termsDays,
        });
        return updated;
      });
      const [view] = await views([account]);
      return view!;
    },

    /** D15: Ops pause an account with a reason; they never change a limit or record a payment. */
    async pauseByOps(accountId: string, reason: string, actor: Actor): Promise<AccountView> {
      const account = await db.transaction(async (tx) => {
        const row = await lockAccount(tx, accountId);
        if (row.status === 'closed') {
          throw new AppError('SUPPLIER_CREDIT_CLOSED', 409, 'This account is closed.');
        }
        if (row.status === 'paused' && row.opsHold) return row;
        const updated = await patchAccount(ctx, tx, row, {
          status: 'paused',
          pausedReason: reason,
          opsHold: true,
        });
        await ctx.audit(tx, actor, 'commerce.supplier_credit.paused_by_ops', aggregateOf(row.id), {
          before: row.status,
          reason,
        });
        return updated;
      });
      const [view] = await views([account]);
      return view!;
    },

    /** D15: Ops lift their own pause; the account is active again with its terms as they were. */
    async resumeByOps(accountId: string, actor: Actor): Promise<AccountView> {
      const account = await db.transaction(async (tx) => {
        const row = await lockAccount(tx, accountId);
        if (!row.opsHold) return row;
        const updated = await patchAccount(ctx, tx, row, {
          status: 'active',
          pausedReason: null,
          opsHold: false,
        });
        await ctx.audit(
          tx,
          actor,
          'commerce.supplier_credit.resumed_by_ops',
          aggregateOf(row.id),
          {},
        );
        return updated;
      });
      const [view] = await views([account]);
      return view!;
    },

    /** The accounts a business has with its suppliers (buyer) or gives its buyers (supplier). */
    async listFor(viewer: Exclude<Viewer, { kind: 'ops' }>): Promise<AccountView[]> {
      const mine =
        viewer.kind === 'buyer'
          ? eq(commerceSupplierCreditAccounts.buyerOrgId, viewer.orgId)
          : eq(commerceSupplierCreditAccounts.supplierOrgId, viewer.orgId);
      const rows = await db
        .select()
        .from(commerceSupplierCreditAccounts)
        .where(mine)
        .orderBy(desc(commerceSupplierCreditAccounts.updatedAt))
        .limit(LIST_LIMIT);
      return views(rows);
    },

    /** D15: Ops read every account, optionally those with a status. */
    async listForOps(status?: CreditAccountStatus): Promise<AccountView[]> {
      const rows = await db
        .select()
        .from(commerceSupplierCreditAccounts)
        .where(status ? eq(commerceSupplierCreditAccounts.status, status) : undefined)
        .orderBy(desc(commerceSupplierCreditAccounts.updatedAt))
        .limit(LIST_LIMIT);
      return views(rows);
    },

    /** One account with its entries, payments and approvals, for a party of it, or Ops. */
    async detail(accountId: string, viewer: Viewer): Promise<AccountDetail> {
      const account =
        viewer.kind === 'ops' ? await visibleToOps(accountId) : await visible(accountId, viewer);
      const [entries, payments, overLimits, names, udyams] = await Promise.all([
        db
          .select()
          .from(commerceSupplierCreditEntries)
          .where(eq(commerceSupplierCreditEntries.accountId, accountId))
          .orderBy(desc(commerceSupplierCreditEntries.createdAt))
          .limit(DETAIL_ENTRIES),
        db
          .select()
          .from(commerceSupplierCreditPayments)
          .where(eq(commerceSupplierCreditPayments.accountId, accountId))
          .orderBy(
            desc(commerceSupplierCreditPayments.receivedOn),
            desc(commerceSupplierCreditPayments.createdAt),
          )
          .limit(DETAIL_PAYMENTS),
        db
          .select()
          .from(commerceSupplierCreditOverLimits)
          .where(
            and(
              eq(commerceSupplierCreditOverLimits.accountId, accountId),
              inArray(commerceSupplierCreditOverLimits.status, ['asked', 'approved']),
            ),
          )
          .orderBy(asc(commerceSupplierCreditOverLimits.createdAt)),
        nameMap([account.supplierOrgId, account.buyerOrgId]),
        udyamMap([account.supplierOrgId]),
      ]);
      const all = await db
        .select()
        .from(commerceSupplierCreditEntries)
        .where(eq(commerceSupplierCreditEntries.accountId, accountId));
      const today = todayOf(ctx);
      return {
        account: viewOf(account, all, names, udyams),
        entries: entries.map((e) => entryViewOf(e, today)),
        payments,
        overLimits,
      };
    },

    /** Whether the supplier has opted in and the feature is on, for a checkout (D3). */
    async takesNewOrders(account: CreditAccount): Promise<boolean> {
      if (!featureOn() || !takesOrders(account.status)) return false;
      return (await offeredOf(account.supplierOrgId)).offered;
    },

    /**
     * TD-12's payment views: the entry of one order on credit, with its account, as the order's
     * buyer, supplier and Ops see it; null for an order with no entry. The caller has already
     * found the order as that party's (its routes answer 404 otherwise, SC7).
     */
    async ofOrder(orderId: string): Promise<OrderCredit | null> {
      const [row] = await db
        .select()
        .from(commerceSupplierCreditEntries)
        .where(eq(commerceSupplierCreditEntries.orderId, orderId));
      return row ? { accountId: row.accountId, entry: entryViewOf(row, todayOf(ctx)) } : null;
    },

    /** The account between this supplier and buyer, if any. */
    async between(supplierOrgId: string, buyerOrgId: string): Promise<CreditAccount | undefined> {
      const [row] = await db
        .select()
        .from(commerceSupplierCreditAccounts)
        .where(
          and(
            eq(commerceSupplierCreditAccounts.supplierOrgId, supplierOrgId),
            eq(commerceSupplierCreditAccounts.buyerOrgId, buyerOrgId),
          ),
        );
      return row;
    },
  };

  async function visibleToOps(accountId: string): Promise<CreditAccount> {
    const [row] = await db
      .select()
      .from(commerceSupplierCreditAccounts)
      .where(eq(commerceSupplierCreditAccounts.id, accountId));
    if (!row) throw accountNotFound();
    return row;
  }

  async function create(
    tx: Tx,
    supplierOrgId: string,
    buyerOrgId: string,
    input: PutInput,
    udyamNumber: string | null,
    actor: Actor,
  ): Promise<CreditAccount> {
    if (!featureOn()) throw unavailable('Supplier credit is not on offer yet.');
    const [supplier] = await tx
      .select()
      .from(commerceSupplierCreditSuppliers)
      .where(eq(commerceSupplierCreditSuppliers.supplierOrgId, supplierOrgId));
    if (!supplier?.offered) {
      throw unavailable('Switch on credit for your business before opening an account.');
    }
    if (input.limitPaise === undefined) {
      throw new AppError('SUPPLIER_CREDIT_LIMIT', 422, 'Give the account a limit.');
    }
    await assertVerifiedBuyer(buyerOrgId);
    const at = now();
    const writtenAgreement = input.writtenAgreement ?? false;
    // MP1: the default days never above an MSME supplier's cap; days asked for are refused above it.
    const termsDays =
      input.termsDays ??
      cappedDays(
        settings.at(CREDIT_DEFAULT_TERMS, at, supplierScope(supplierOrgId)),
        msmeMaxDays(msmeRuleOf(ctx), udyamNumber, writtenAgreement),
      );
    assertMsmeDays(udyamNumber, termsDays, writtenAgreement);
    const paused = input.status === 'paused';
    if (paused && !input.pausedReason) {
      throw new AppError('SUPPLIER_CREDIT_PAUSE_REASON', 422, 'Say why the account is paused.');
    }
    if (input.status === 'closed') {
      throw new AppError('SUPPLIER_CREDIT_CLOSED', 422, 'An account is opened active or paused.');
    }
    const [row] = await tx
      .insert(commerceSupplierCreditAccounts)
      .values({
        id: newId('cca'),
        supplierOrgId,
        buyerOrgId,
        status: paused ? 'paused' : 'active',
        limitPaise: input.limitPaise,
        termsDays,
        termsVersion: 1,
        unallocatedPaise: 0n,
        openedBy: actor.id,
        pausedReason: paused ? (input.pausedReason ?? null) : null,
        opsHold: false,
        writtenAgreement,
        version: 1,
        createdAt: at,
        updatedAt: at,
      })
      .returning();
    await ctx.audit(tx, actor, 'commerce.supplier_credit.opened', aggregateOf(row!.id), {
      supplierOrgId,
      buyerOrgId,
      limitPaise: String(input.limitPaise),
      termsDays,
      writtenAgreement,
    });
    return row!;
  }

  async function change(
    tx: Tx,
    current: CreditAccount,
    input: PutInput,
    udyamNumber: string | null,
    actor: Actor,
  ): Promise<CreditAccount> {
    if (current.status === 'closed') {
      throw new AppError('SUPPLIER_CREDIT_CLOSED', 409, 'This account is closed.');
    }
    // D15: what Ops paused, the supplier does not reopen.
    if (current.opsHold && input.status !== undefined && input.status !== current.status) {
      throw new AppError(
        'SUPPLIER_CREDIT_OPS_HOLD',
        409,
        'Ops paused this account; ask them to resume it.',
      );
    }
    const status = input.status ?? current.status;
    if (status === 'paused' && !input.pausedReason && current.status !== 'paused') {
      throw new AppError('SUPPLIER_CREDIT_PAUSE_REASON', 422, 'Say why the account is paused.');
    }
    const limitPaise = input.limitPaise ?? current.limitPaise;
    const termsDays = input.termsDays ?? current.termsDays;
    const writtenAgreement = input.writtenAgreement ?? current.writtenAgreement;
    // MP1: new days or a new word on the agreement are checked against the cap; a pause or close
    // of an account whose days predate the supplier's Udyam number is not (its orders are capped).
    if (input.termsDays !== undefined || input.writtenAgreement !== undefined) {
      assertMsmeDays(udyamNumber, termsDays, writtenAgreement);
    }
    const termsChanged =
      limitPaise !== current.limitPaise ||
      termsDays !== current.termsDays ||
      writtenAgreement !== current.writtenAgreement;
    const updated = await patchAccount(ctx, tx, current, {
      status,
      limitPaise,
      termsDays,
      termsVersion: termsChanged ? current.termsVersion + 1 : current.termsVersion,
      writtenAgreement,
      pausedReason: status === 'paused' ? (input.pausedReason ?? current.pausedReason) : null,
    });
    await ctx.audit(tx, actor, 'commerce.supplier_credit.changed', aggregateOf(current.id), {
      before: {
        status: current.status,
        limitPaise: String(current.limitPaise),
        termsDays: current.termsDays,
        writtenAgreement: current.writtenAgreement,
      },
      after: { status, limitPaise: String(limitPaise), termsDays, writtenAgreement },
    });
    return updated;
  }

  function entryViewOf(e: CreditEntry, today: string): EntryView {
    return {
      id: e.id,
      orderId: e.orderId,
      amountPaise: e.amountPaise,
      reversedPaise: e.reversedPaise,
      paidPaise: e.paidPaise,
      owedPaise: e.status === 'open' ? e.amountPaise - e.reversedPaise - e.paidPaise : 0n,
      status: e.status,
      standing: standingOf(e, today),
      deliveredOn: e.deliveredOn,
      dueOn: e.dueOn,
      termsDays: e.termsDays,
      msme: e.udyamNumber !== null,
      createdAt: e.createdAt,
    };
  }
}

export type CreditAccounts = ReturnType<typeof createCreditAccounts>;
