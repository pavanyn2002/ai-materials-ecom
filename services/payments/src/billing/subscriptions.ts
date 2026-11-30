// The Pro subscription's billing (docs/design/pro-subscription.md §2–§7): the aggregator's monthly
// plan for each total, a vendor's subscription to it (asked for by core-api, authorised by the
// vendor at the aggregator), and each charge recorded once, with its journal entry and {Brand}'s
// invoice in the same transaction (P4). {Brand}'s own takings: no hold, never escrow (W7).
import {
  SubscriptionAuthorisedV1,
  SubscriptionCancelledV1,
  SubscriptionChargedV1,
  SubscriptionHaltedV1,
} from '@platform/contracts';
import { AppError, newId, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, asc, count, eq, gte, inArray, lt } from 'drizzle-orm';
import {
  billingCharges,
  billingPlans,
  billingSubscriptions,
  invoices,
  postings,
  subMerchants,
  type BillingPurpose,
  type BillingRecipient,
  type BillingStatus,
} from '../db/schema';
import {
  audit,
  hashOf,
  idempotencyMismatch,
  isUniqueViolation,
  openBreak,
  scopedKey,
  type Actor,
} from '../holds/shared';
import { einvoiceStatusFor } from '../einvoice/applicability';
import { nextNumber, splitGst } from '../invoices/invoices';
import { postEntry } from '../ledger/journal';
import {
  ProviderUnavailableError,
  type PaymentProvider,
  type ProviderEvent,
} from '../providers/types';
import { financialYearStart } from '../releases/breakdown';
import { openSubMerchant } from '../releases/submerchants';
import { SETTING_KEYS, textOf, type SettingsReader } from '../settings';
import {
  BILLING_SUBSCRIPTION,
  chargeEntry,
  chargesAgainstCap,
  istMonth,
  splitCharge,
  taxAt,
  TOTAL_CHARGES,
} from './rules';

export type BillingSubscription = typeof billingSubscriptions.$inferSelect;
export type BillingCharge = typeof billingCharges.$inferSelect;

export interface CreateSubscriptionInput {
  partyRef: string;
  taxablePaise: bigint;
  gstRateBps: number;
  gstPaise: bigint;
  recipient: BillingRecipient;
  startAt: Date;
  /** Pro's plan unless given (project-billing.md §2). */
  purpose?: BillingPurpose | undefined;
  /** A project fee's project. */
  subjectRef?: string | undefined;
  /** The most charges; Pro's ten years unless given (B1). */
  maxCharges?: number | undefined;
}

type SubscriptionEvent = Extract<
  ProviderEvent,
  {
    type:
      | 'subscription.authenticated'
      | 'subscription.charged'
      | 'subscription.halted'
      | 'subscription.cancelled';
  }
>;
type Charged = Extract<ProviderEvent, { type: 'subscription.charged' }>;

const SAC = /^\d{4,8}$/;
const aggregatorDown = () =>
  new AppError('PROVIDER_UNAVAILABLE', 503, 'Payments are briefly unavailable. Retry.');

export function createBillingService(deps: {
  db: Db;
  clock: Clock;
  provider: PaymentProvider;
  settings: SettingsReader;
}) {
  const { db, clock, provider, settings } = deps;

  async function byId(exec: Db | Tx, id: string): Promise<BillingSubscription> {
    const [row] = await exec
      .select()
      .from(billingSubscriptions)
      .where(eq(billingSubscriptions.id, id));
    if (!row) throw new AppError('NOT_FOUND', 404, 'No such subscription.');
    return row;
  }

  /** The aggregator's plan for this total, made once (`billing_plans` is unique on it). */
  async function planFor(totalPaise: bigint): Promise<{ id: string; providerPlanRef: string }> {
    const find = async () =>
      (
        await db
          .select()
          .from(billingPlans)
          .where(
            and(eq(billingPlans.provider, provider.name), eq(billingPlans.amountPaise, totalPaise)),
          )
      )[0];
    let found = await find();
    if (!found) {
      await db
        .insert(billingPlans)
        .values({
          id: newId('bbp'),
          amountPaise: totalPaise,
          provider: provider.name,
          createdAt: clock.now(),
        })
        .onConflictDoNothing();
      found = (await find())!;
    }
    const plan = found;
    if (plan.providerPlanRef) return { id: plan.id, providerPlanRef: plan.providerPlanRef };
    const made = await reach(() =>
      provider.createPlan({ planId: plan.id, amountPaise: totalPaise, name: 'Pro (monthly)' }),
    );
    await db
      .update(billingPlans)
      .set({ providerPlanRef: made.providerPlanRef })
      .where(eq(billingPlans.id, plan.id));
    return { id: plan.id, providerPlanRef: made.providerPlanRef };
  }

  async function reach<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof ProviderUnavailableError) throw aggregatorDown();
      throw error;
    }
  }

  /** Asks the aggregator for the row's subscription (idempotent on the row) and records it. */
  async function finish(row: BillingSubscription): Promise<BillingSubscription> {
    if (row.providerSubscriptionRef) return row;
    const [plan] = await db.select().from(billingPlans).where(eq(billingPlans.id, row.planId));
    const ref = plan?.providerPlanRef ?? (await planFor(row.totalPaise)).providerPlanRef;
    const made = await reach(() =>
      provider.createSubscription({
        subscriptionId: row.id,
        providerPlanRef: ref,
        startAt: row.startAt,
        totalCount: row.maxCharges,
      }),
    );
    const [updated] = await db
      .update(billingSubscriptions)
      .set({
        providerSubscriptionRef: made.providerSubscriptionRef,
        authUrl: made.authUrl,
        updatedAt: clock.now(),
      })
      .where(eq(billingSubscriptions.id, row.id))
      .returning();
    return updated as BillingSubscription;
  }

  /** A transition; one the machine refuses (a final state) changes nothing (§3). */
  async function move(
    tx: Tx,
    row: BillingSubscription,
    to: BillingStatus,
    patch: Partial<BillingSubscription> = {},
  ): Promise<boolean> {
    if (row.status === to || !BILLING_SUBSCRIPTION.can(row.status, to)) return false;
    await tx
      .update(billingSubscriptions)
      .set({ ...patch, status: to, version: row.version + 1, updatedAt: clock.now() })
      .where(eq(billingSubscriptions.id, row.id));
    return true;
  }

  // A project's fee says so, with its project (project-billing.md §5); Pro's events are as before.
  const refOf = (row: BillingSubscription) => ({
    subscriptionId: row.id,
    partyRef: row.partyRef,
    ...(row.purpose === 'project_fee' && row.subjectRef
      ? { purpose: 'project_fee' as const, subjectRef: row.subjectRef }
      : {}),
  });

  async function lockByRef(tx: Tx, ref: string): Promise<BillingSubscription> {
    const [row] = await tx
      .select()
      .from(billingSubscriptions)
      .where(eq(billingSubscriptions.providerSubscriptionRef, ref))
      .for('update');
    // Not recorded yet (its answer was lost): parked and retried by the sweep (§7).
    if (!row) throw new AppError('NOT_FOUND', 404, `No subscription ${ref} yet.`);
    return row;
  }

  /** P4: the charge, its entry and its invoice, or nothing (the caller's transaction). */
  async function onCharged(tx: Tx, event: Charged, actor: Actor): Promise<void> {
    const row = await lockByRef(tx, event.providerSubscriptionRef);
    // A project's fee is worded as one, with its project (project-billing.md D8).
    const textKind = row.purpose === 'project_fee' ? 'project_fee' : 'subscription';
    const [known] = await tx
      .select({ id: billingCharges.id })
      .from(billingCharges)
      .where(eq(billingCharges.providerPaymentRef, event.providerPaymentRef));
    if (known) return;
    const amountPaise = BigInt(event.amountPaise);
    if (amountPaise <= 0n) {
      throw new AppError('CHARGE_INVALID', 422, 'A subscription charge has an amount.');
    }
    const now = clock.now();
    // Read before any write: unreadable settings park the event, so no charge lacks its invoice.
    const [texts, series, registration] = await Promise.all([
      settings.rows([SETTING_KEYS.feeSac, SETTING_KEYS.text(textKind)], now),
      settings.rows(
        [SETTING_KEYS.prefix('subscription'), SETTING_KEYS.seriesPattern],
        financialYearStart(now),
      ),
      settings.issuerIn(now, row.recipient.stateCode),
    ]);
    // §4.4 (R3-18): whether the issuing registration e-invoices, read before any write too.
    const einvoiceRules = await settings.einvoiceRules(now, registration.issuer.gstin.slice(0, 2));
    const sac = textOf(texts, SETTING_KEYS.feeSac);
    if (!SAC.test(sac)) throw new AppError('SAC_INVALID', 422, `The SAC ${sac} is not valid.`);
    const { taxablePaise, gstPaise } = splitCharge(amountPaise, row);
    const chargeId = newId('bch');
    const entry = await postEntry(
      tx,
      chargeEntry({
        chargeId,
        purpose: row.purpose,
        partyRef: row.partyRef,
        providerPaymentRef: event.providerPaymentRef,
        taxablePaise,
        gstPaise,
        createdBy: actor.ref,
      }),
      clock,
    );
    const { issuer, headOffice } = registration;
    const place = row.recipient.stateCode ?? issuer.gstin.slice(0, 2);
    // A registered vendor's subscription invoice is B2B: it waits for its IRN (§4.4, R3-18).
    const einvoice = einvoiceStatusFor(einvoiceRules, {
      kind: 'subscription',
      issuerRef: null,
      recipientGstin: row.recipient.gstin,
      issuedAt: now,
    });
    const invoiceId = newId('inv');
    await tx.insert(invoices).values({
      id: invoiceId,
      number: await nextNumber(
        tx,
        'subscription',
        now,
        null,
        {
          series: async () => ({
            prefix: textOf(series, SETTING_KEYS.prefix('subscription')),
            pattern: textOf(series, SETTING_KEYS.seriesPattern),
          }),
        },
        headOffice ? null : issuer.gstin,
      ),
      kind: 'subscription',
      issuerGstin: issuer.gstin,
      issuerName: null,
      issuerAddress: null,
      issuerRef: null,
      platformIssuer: issuer,
      recipientKind: 'vendor',
      recipientRef: row.partyRef,
      recipientGstin: row.recipient.gstin,
      recipientName: row.recipient.name,
      recipientAddress: row.recipient.address,
      placeOfSupply: place,
      sacCode: sac,
      description:
        row.purpose === 'project_fee' && row.subjectRef
          ? `${textOf(texts, SETTING_KEYS.text(textKind))} (${row.subjectRef})`
          : textOf(texts, SETTING_KEYS.text(textKind)),
      taxablePaise,
      ...splitGst(gstPaise, place === issuer.gstin.slice(0, 2)),
      totalPaise: amountPaise,
      holdId: chargeId,
      entryId: entry.id,
      issuedAt: now,
      ...einvoice,
    });
    const periodStart = new Date(event.periodStart);
    const periodEnd = new Date(event.periodEnd);
    await tx.insert(billingCharges).values({
      id: chargeId,
      subscriptionId: row.id,
      partyRef: row.partyRef,
      providerPaymentRef: event.providerPaymentRef,
      amountPaise,
      taxablePaise,
      gstPaise,
      periodStart,
      periodEnd,
      entryId: entry.id,
      invoiceId,
      chargedAt: now,
    });
    if (amountPaise !== row.totalPaise) {
      const diff = amountPaise - row.totalPaise;
      await openBreak(
        tx,
        {
          kind: 'AMOUNT_MISMATCH',
          amountPaise: diff < 0n ? -diff : diff,
          ledgerRef: chargeId,
          providerRef: event.providerPaymentRef,
          note: `Subscription ${row.id} charged ${amountPaise}, not its ${row.totalPaise}.`,
        },
        clock,
      );
    }
    await move(tx, row, 'active', { currentPeriodStart: periodStart, currentPeriodEnd: periodEnd });
    // B1: at its most charges the subscription is complete; one past them is Finance's to refund.
    const [counted] = await tx
      .select({ n: count() })
      .from(billingCharges)
      .where(eq(billingCharges.subscriptionId, row.id));
    const against = chargesAgainstCap(counted?.n ?? 0, row.maxCharges);
    if (against === 'complete') await move(tx, await byId(tx, row.id), 'completed');
    else if (against === 'over') {
      await openBreak(
        tx,
        {
          kind: 'CHARGE_OVER_CAP',
          amountPaise,
          ledgerRef: chargeId,
          providerRef: event.providerPaymentRef,
          note: `Subscription ${row.id} charged past its ${row.maxCharges} charges.`,
        },
        clock,
      );
    }
    await audit(
      tx,
      actor,
      'billing.subscription.charged',
      { type: 'billing_subscription', id: row.id },
      { chargeId, invoiceId, amountPaise: amountPaise.toString() },
      clock,
    );
    await enqueueEvent(
      tx,
      SubscriptionChargedV1,
      {
        data: {
          ...refOf(row),
          chargeId,
          invoiceId,
          amountPaise: amountPaise.toString(),
          periodStart: periodStart.toISOString(),
          periodEnd: periodEnd.toISOString(),
        },
        producer: 'payments',
      },
      clock,
    );
  }

  /** The charges of [from, to), each with whether its entry and invoice agree with it (P4). */
  async function checked(exec: Db | Tx, from: Date, to: Date) {
    const charges = await exec
      .select()
      .from(billingCharges)
      .where(and(gte(billingCharges.chargedAt, from), lt(billingCharges.chargedAt, to)))
      .orderBy(asc(billingCharges.chargedAt));
    const ids = charges.map((c) => c.invoiceId);
    const entries = charges.map((c) => c.entryId);
    const issued = ids.length
      ? await exec.select().from(invoices).where(inArray(invoices.id, ids))
      : [];
    const lines = entries.length
      ? await exec.select().from(postings).where(inArray(postings.entryId, entries))
      : [];
    return charges.map((charge) => {
      const invoice = issued.find((i) => i.id === charge.invoiceId);
      const posted = lines.filter((l) => l.entryId === charge.entryId);
      const sum = (account: string) =>
        posted.filter((l) => l.accountCode === account).reduce((a, l) => a + l.amountPaise, 0n);
      const postedPaise = sum('own_funds_at_pa');
      const invoiceGst = invoice ? invoice.cgstPaise + invoice.sgstPaise + invoice.igstPaise : 0n;
      const matched =
        invoice !== undefined &&
        invoice.kind === 'subscription' &&
        invoice.totalPaise === charge.amountPaise &&
        invoice.taxablePaise === charge.taxablePaise &&
        invoiceGst === charge.gstPaise &&
        postedPaise === charge.amountPaise &&
        -sum('subscription_revenue') === charge.taxablePaise &&
        -sum('gst_output_fees_payable') === charge.gstPaise;
      return { charge, invoice, postedPaise, matched };
    });
  }

  return {
    get: (id: string) => byId(db, id),

    chargesOf: (subscriptionId: string): Promise<BillingCharge[]> =>
      db
        .select()
        .from(billingCharges)
        .where(eq(billingCharges.subscriptionId, subscriptionId))
        .orderBy(asc(billingCharges.chargedAt)),

    /**
     * P3: the subscription at its frozen price, once per key (scoped to the caller). The row is
     * written first; the aggregator is asked with the row's id, so a lost answer is finished by
     * the same key, never made twice.
     */
    async create(
      input: CreateSubscriptionInput,
      key: string,
      actor: Actor,
    ): Promise<BillingSubscription> {
      if (input.gstPaise !== taxAt(input.taxablePaise, input.gstRateBps)) {
        throw new AppError('PRICE_INVALID', 422, 'The GST is not the taxable value at its rate.');
      }
      const totalPaise = input.taxablePaise + input.gstPaise;
      const idempotencyKey = scopedKey(actor, key);
      // The start is not part of the request's identity: core-api's retry computes it again from
      // its Clock (now, without a trial or a paid month ahead), and the replay keeps the first.
      const { startAt: _startAt, ...identity } = input;
      const requestHash = hashOf(identity);
      const earlier = async () => {
        const [row] = await db
          .select()
          .from(billingSubscriptions)
          .where(eq(billingSubscriptions.idempotencyKey, idempotencyKey));
        if (row && row.requestHash !== requestHash) throw idempotencyMismatch();
        return row;
      };
      const replay = await earlier();
      if (replay) return finish(replay);
      const [account] = await db.select().from(subMerchants).where(openSubMerchant(input.partyRef));
      if (account?.gstin && input.recipient.gstin && account.gstin !== input.recipient.gstin) {
        throw new AppError('RECIPIENT_INVALID', 422, 'The GSTIN is not the party’s.');
      }
      const plan = await planFor(totalPaise);
      const now = clock.now();
      let row: BillingSubscription;
      try {
        row = await db.transaction(async (tx) => {
          const [inserted] = await tx
            .insert(billingSubscriptions)
            .values({
              id: newId('bsu'),
              partyRef: input.partyRef,
              purpose: input.purpose ?? 'pro_plan',
              subjectRef: input.subjectRef ?? null,
              maxCharges: input.maxCharges ?? TOTAL_CHARGES,
              planId: plan.id,
              taxablePaise: input.taxablePaise,
              gstRateBps: input.gstRateBps,
              gstPaise: input.gstPaise,
              totalPaise,
              recipient: input.recipient,
              provider: provider.name,
              startAt: input.startAt,
              status: 'created',
              idempotencyKey,
              requestHash,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          await audit(
            tx,
            actor,
            'billing.subscription.created',
            { type: 'billing_subscription', id: inserted!.id },
            { partyRef: input.partyRef, totalPaise: totalPaise.toString() },
            clock,
          );
          return inserted as BillingSubscription;
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        // The same key at once: the winner's row.
        row = (await earlier())!;
      }
      return finish(row);
    },

    /** No more charges, at the aggregator first; idempotent. */
    async cancel(id: string, actor: Actor): Promise<BillingSubscription> {
      const found = await byId(db, id);
      if (found.status === 'cancelled' || found.status === 'completed') return found;
      // One whose answer was lost is learnt first (the same id), so it is stopped too.
      const row = await finish(found);
      const ref = row.providerSubscriptionRef!;
      await reach(() => provider.cancelSubscription(ref));
      return db.transaction(async (tx) => {
        const [locked] = await tx
          .select()
          .from(billingSubscriptions)
          .where(eq(billingSubscriptions.id, id))
          .for('update');
        if (await move(tx, locked!, 'cancelled', { cancelledAt: clock.now() })) {
          await audit(
            tx,
            actor,
            'billing.subscription.cancelled',
            { type: 'billing_subscription', id },
            {},
            clock,
          );
          await enqueueEvent(
            tx,
            SubscriptionCancelledV1,
            { data: refOf(locked!), producer: 'payments' },
            clock,
          );
        }
        return byId(tx, id);
      });
    },

    /** The aggregator's subscription webhooks, in the webhook's transaction (P5). */
    async onEvent(tx: Tx, event: SubscriptionEvent, actor: Actor): Promise<void> {
      if (event.type === 'subscription.charged') return onCharged(tx, event, actor);
      const row = await lockByRef(tx, event.providerSubscriptionRef);
      const to: BillingStatus =
        event.type === 'subscription.authenticated'
          ? 'authenticated'
          : event.type === 'subscription.halted'
            ? 'halted'
            : 'cancelled';
      const patch = to === 'cancelled' ? { cancelledAt: clock.now() } : {};
      if (!(await move(tx, row, to, patch))) return;
      await audit(
        tx,
        actor,
        `billing.subscription.${to}`,
        { type: 'billing_subscription', id: row.id },
        {},
        clock,
      );
      const definition =
        to === 'authenticated'
          ? SubscriptionAuthorisedV1
          : to === 'halted'
            ? SubscriptionHaltedV1
            : SubscriptionCancelledV1;
      await enqueueEvent(tx, definition, { data: refOf(row), producer: 'payments' }, clock);
    },

    /** Finance's month (§4): every charge with its entry and invoice, and whether all agree. */
    async reconciliation(month: string) {
      const { from, to } = istMonth(month);
      const rows = await checked(db, from, to);
      const total = (pick: (r: (typeof rows)[number]) => bigint) =>
        rows.reduce((a, r) => a + pick(r), 0n).toString();
      return {
        month,
        charges: rows,
        totals: {
          charged: total((r) => r.charge.amountPaise),
          invoiced: total((r) => r.invoice?.totalPaise ?? 0n),
          posted: total((r) => r.postedPaise),
        },
        reconciled: rows.every((r) => r.matched),
      };
    },

    /** The reconciliation run's check (P4): charges of [from, to) that do not agree. */
    async unmatched(tx: Tx, from: Date, to: Date): Promise<BillingCharge[]> {
      return (await checked(tx, from, to)).filter((r) => !r.matched).map((r) => r.charge);
    },
  };
}

export type BillingService = ReturnType<typeof createBillingService>;
