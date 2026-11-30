// Payment intents (payments-ledger.md §4.2, §6): an intent opens a hold in `requested` and an
// aggregator order the customer pays into. Nothing is posted until the capture webhook arrives.
// A marketplace checkout's intent has a share per seller order (§4.5, marketplace-orders.md §6):
// one aggregator order, one hold per share, funded by the one capture and voided together.
// Providers from the console (adaptability.md §8, R3-33): a new intent's order goes to the
// aggregator instance taking new work (a second one only once every active payee is ready there,
// readiness.ts) and the intent keeps it: its capture, virtual account, refunds and payouts stay on
// that instance after a switch.
import { HoldHeldV1, IntentExpiredV1 } from '@platform/contracts';
import { AppError, newId, type Clock, type Edition } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, asc, eq, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { holds, paymentIntents, providerEvents, type HoldPurpose } from '../db/schema';
import { assertIntentOn } from '../edition';
import type { EscrowService } from '../escrow/escrow';
import { kindProviders, type KindProviders } from '../provider-instances';
import { MAX_EVENT_ATTEMPTS } from '../webhooks';
import { creditsOf, type TransferCredit } from './transfer-credits';
import {
  ProviderUnavailableError,
  type EmiRestriction,
  type PaymentProvider,
} from '../providers/types';
import {
  audit,
  hashOf,
  idempotencyMismatch,
  intentMachine,
  isUniqueViolation,
  lockHold,
  scopedKey,
  updateHold,
  SYSTEM,
  type Actor,
  type Hold,
} from './shared';

export type Intent = typeof paymentIntents.$inferSelect;

/** One seller order's part of a checkout's payment: its own hold. */
export interface IntentShare {
  purposeRef: string;
  /** What the hold holds: the order's full price. */
  amountPaise: bigint;
  /**
   * What {Brand} pays into this hold for its promotion (promotions.md §5): the customer pays the
   * share less this. At most the share less one rupee (P6 is Commerce's; a paisa is the floor here).
   */
  contributionPaise?: bigint | undefined;
  /** The hold's own purpose (an installation's `quick_job`, installation.md §6); else the intent's. */
  purpose?: HoldPurpose | undefined;
}

export interface CreateIntentInput {
  customerRef: string;
  purpose: HoldPurpose;
  purposeRef: string;
  /** What the customer pays: the aggregator order's amount. */
  amountPaise: bigint;
  /**
   * A hold per share instead of one for the whole amount; the shares less their contributions
   * add up to it.
   */
  shares?: readonly IntentShare[] | undefined;
  /**
   * `bank_transfer`: a virtual account for this intent alone instead of a checkout order
   * (bank-transfers.md), paid within the bank-transfer window: one hold, or a marketplace
   * checkout's shares (purpose `order`: material-bank-transfer.md T1).
   *
   * `supplier_credit` (supplier-credit.md D1, TD-17): a marketplace checkout's shares on the
   * supplier's own credit. No aggregator order and nothing for the customer to pay: the holds open
   * in the supplier's custody and are held once the caller settles the intent after its checkout
   * commits (`settleSupplierCredit`). Purpose `order`, shares only, with no promotion's
   * contribution, EMI plan or lender.
   */
  method?: 'checkout' | 'bank_transfer' | 'bank_escrow' | 'supplier_credit' | undefined;
  /**
   * `bank_escrow` (bank-escrow.md EB2): the project whose escrow sub-account the milestone is
   * paid into, and the vendor the tripartite agreement names. Required with that method only.
   */
  escrow?: { projectRef: string; vendorRef: string } | undefined;
  /**
   * A no-cost EMI checkout (financing.md §4, F3): the aggregator's order is paid by this EMI plan
   * only. Checkout intents only.
   */
  emi?: EmiRestriction | undefined;
  /**
   * `lender` (trade-credit.md TC4): the customer's lender pays this bank transfer's account on
   * their behalf. Such an intent may carry shares, one hold per share funded from the one credit
   * (a marketplace checkout bought on trade credit), and keeps the checkout's window: the lender
   * pays by API, not a person at their bank. Bank transfers only.
   */
  payer?: 'lender' | undefined;
  /**
   * When the customer's time to pay ends: core-api sends it from the register
   * (`checkout.payment.window_minutes`, `payments.bank_transfer.window_hours`; configuration.md
   * S3). Without it, the configured window applies. Not part of the request's hash, so a retry
   * a moment later replays the intent.
   */
  expiresAt?: Date | undefined;
}

/** The earliest and latest a caller's `expiresAt` may be, from now (the env's bounds). */
export const EXPIRY_BOUNDS = {
  checkout: { minMs: 5 * 60_000, maxMs: 24 * 3_600_000 },
  bank_transfer: { minMs: 3_600_000, maxMs: 14 * 24 * 3_600_000 },
} as const;

const contributionOf = (share: IntentShare): bigint => share.contributionPaise ?? 0n;

export interface IntentServiceDeps {
  db: Db;
  clock: Clock;
  provider: PaymentProvider;
  /** The aggregator's instances (adaptability.md §8); unset: the environment's alone. */
  providers?: KindProviders<PaymentProvider> | undefined;
  /** How long the customer has to pay before the hold is voided. */
  intentTtlMs: number;
  /** How long a bank-transfer intent stays open (bank-transfers.md Q1). */
  bankTransferWindowMs: number;
  /** Bank escrow's deposits (bank-escrow.md EB2); without it `bank_escrow` is refused. */
  escrow?: Pick<EscrowService, 'prepareDeposit' | 'recordDeposit'> | undefined;
  /** editions.md §4.3: the purposes and methods of a product it leaves out are refused. */
  edition?: Edition | undefined;
}

/** What an intent created or replayed: its first hold, and every hold it funds. */
export interface OpenedIntent {
  intent: Intent;
  hold: Hold;
  holds: Hold[];
}

const EXPIRY_BATCH = 100;
/**
 * The most holds one intent funds (its split's shares): a provider bound, so code. A checkout ships
 * from at most ten consignments (core-api's `commerce.cart.max_consignments`, under the database's
 * ten, marketplace-orders.md §2), which with their installations stay within these twenty.
 */
export const MAX_SHARES = 20;

/** The holds an intent funds, in the order they were opened. */
export const holdsOfIntent = (exec: Db | Tx, intentId: string): Promise<Hold[]> =>
  exec
    .select()
    .from(holds)
    .where(eq(holds.paymentIntentId, intentId))
    .orderBy(asc(holds.createdAt), asc(holds.id));

/** Shares name their orders once, hold something each, and add up to the intent. */
function checkShares(input: CreateIntentInput): readonly IntentShare[] {
  if (!input.shares) {
    return [{ purposeRef: input.purposeRef, amountPaise: input.amountPaise }];
  }
  const refs = new Set(input.shares.map((s) => s.purposeRef));
  if (
    input.shares.length === 0 ||
    input.shares.length > MAX_SHARES ||
    refs.size !== input.shares.length ||
    input.shares.some((s) => s.amountPaise <= 0n) ||
    input.shares.some((s) => contributionOf(s) < 0n || contributionOf(s) >= s.amountPaise)
  ) {
    throw new AppError(
      'SHARES_INVALID',
      422,
      `Give 1 to ${MAX_SHARES} shares, each for its own reference and above zero, with any contribution below its share.`,
    );
  }
  const total = input.shares.reduce((acc, s) => acc + s.amountPaise - contributionOf(s), 0n);
  if (total !== input.amountPaise) {
    throw new AppError(
      'SHARES_MISMATCH',
      422,
      `The shares less their contributions add up to ${total} paise, not the intent's ${input.amountPaise}.`,
    );
  }
  return input.shares;
}

/**
 * supplier-credit.md D1: a credit intent is a marketplace checkout's shares and nothing else: no
 * aggregator order exists for it, so no EMI plan, lender, escrow or promotion contribution can
 * ride on it, and an installation's hold (another purpose) is paid some other way.
 */
function assertCreditIntent(input: CreateIntentInput): void {
  const plain =
    input.purpose === 'order' &&
    input.shares !== undefined &&
    input.emi === undefined &&
    input.payer === undefined &&
    input.escrow === undefined &&
    input.shares.every((s) => contributionOf(s) === 0n && (s.purpose ?? 'order') === 'order');
  if (!plain) {
    throw new AppError(
      'SUPPLIER_CREDIT_INVALID',
      422,
      "Supplier credit funds an order checkout's shares only, with no promotion, EMI plan or lender.",
    );
  }
}

/** The intent's stand-in for an aggregator order: none exists, and its reference is its own. */
const creditOrder = (intentId: string) => ({
  providerOrderRef: `credit_${intentId}`,
  checkout: { kind: 'supplier_credit' } as Record<string, unknown>,
});

export function createIntentService(deps: IntentServiceDeps) {
  /** The caller's end within the bounds (a minute's leeway for its clock), else the window. */
  function expiryOf(input: CreateIntentInput, transfer: boolean, now: Date): Date {
    const window = transfer ? deps.bankTransferWindowMs : deps.intentTtlMs;
    if (!input.expiresAt) return new Date(now.getTime() + window);
    const bounds = EXPIRY_BOUNDS[transfer ? 'bank_transfer' : 'checkout'];
    const ms = input.expiresAt.getTime() - now.getTime();
    if (ms < bounds.minMs - 60_000 || ms > bounds.maxMs + 60_000) {
      throw new AppError(
        'EXPIRY_INVALID',
        422,
        'The time to pay is outside what Payments allows for this method.',
      );
    }
    return input.expiresAt;
  }

  const { db, clock, provider } = deps;
  const providers = deps.providers ?? kindProviders('payments', provider, (p) => p.name);
  /** §8: the aggregator instance taking new work now; none ready is an outage, never another. */
  function aggregatorFor(intentId: string) {
    const chosen = providers.current({ key: intentId });
    if (!chosen) {
      throw new AppError('PROVIDER_UNAVAILABLE', 503, 'Payments are briefly unavailable. Retry.');
    }
    return chosen;
  }
  async function byKey(key: string, hash: string): Promise<OpenedIntent | null> {
    const [intent] = await db
      .select()
      .from(paymentIntents)
      .where(eq(paymentIntents.idempotencyKey, key));
    if (!intent) return null;
    if (intent.requestHash !== hash) throw idempotencyMismatch();
    const funded = await holdsOfIntent(db, intent.id);
    const hold = funded.find((h) => h.id === intent.holdId) ?? funded[0];
    return { intent, hold: hold as Hold, holds: funded };
  }

  /** Bank escrow's side (EB2): the project's sub-account and a deposit at the bank. */
  async function createDeposit(
    intentId: string,
    input: CreateIntentInput,
    closeBy: Date,
    actor: Actor,
  ) {
    if (!deps.escrow || !input.escrow) {
      throw new AppError('ESCROW_BANK_NOT_CONFIGURED', 422, 'Bank escrow is not set up yet.');
    }
    return deps.escrow.prepareDeposit(
      {
        intentId,
        customerRef: input.customerRef,
        projectRef: input.escrow.projectRef,
        vendorRef: input.escrow.vendorRef,
        amountPaise: input.amountPaise,
        closeBy,
      },
      actor,
    );
  }

  /** The aggregator's side: a checkout order, or a virtual account for a bank transfer (B1). */
  async function createOrder(
    intentId: string,
    input: CreateIntentInput,
    closeBy: Date,
    at: PaymentProvider,
  ) {
    try {
      if (input.method === 'bank_transfer') {
        const va = await at.createVirtualAccount({
          intentId,
          amountPaise: input.amountPaise,
          customerRef: input.customerRef,
          closeBy,
        });
        return {
          providerOrderRef: va.providerVaRef,
          checkout: {
            kind: 'bank_transfer',
            // The account's reference: a lender paying it names it (financing.md §4).
            vaRef: va.providerVaRef,
            accountNumber: va.accountNumber,
            ifsc: va.ifsc,
            beneficiaryName: va.beneficiaryName,
            upiId: va.upiId,
            upiQr: va.upiQr,
            amountPaise: input.amountPaise.toString(),
            closesAt: closeBy.toISOString(),
          } as Record<string, unknown>,
        };
      }
      return await at.createOrder({
        intentId,
        amountPaise: input.amountPaise,
        customerRef: input.customerRef,
        ...(input.emi ? { emi: input.emi } : {}),
      });
    } catch (error) {
      if (error instanceof ProviderUnavailableError) {
        throw new AppError('PROVIDER_UNAVAILABLE', 503, 'Payments are briefly unavailable. Retry.');
      }
      throw error;
    }
  }

  return {
    async create(
      input: CreateIntentInput,
      actor: Actor,
      idempotencyKey: string,
    ): Promise<OpenedIntent> {
      if (deps.edition) assertIntentOn(deps.edition, input);
      const key = scopedKey(actor, idempotencyKey);
      const escrowed = input.method === 'bank_escrow';
      const credit = input.method === 'supplier_credit';
      if (credit) assertCreditIntent(input);
      // A deposit stays open as long as a bank transfer's account (bank-escrow.md Q3).
      const transfer = input.method === 'bank_transfer' || escrowed;
      const lenderPaid = input.payer === 'lender';
      if (lenderPaid && input.method !== 'bank_transfer') {
        throw new AppError('PAYER_INVALID', 422, "A lender pays a bank transfer's account only.");
      }
      // A checkout's (purpose `order`) transfer may pay its shares, whether a lender (TC4) or the
      // buyer (material-bank-transfer.md T1) sends it; so may a milestone's, whose second share is
      // the handover's defect-liability holdback (core-api defect-holdback.md H2). Escrow never.
      const sharedPurpose = input.purpose === 'order' || input.purpose === 'milestone';
      if (transfer && input.shares && (escrowed || (!lenderPaid && !sharedPurpose))) {
        throw new AppError('SHARES_INVALID', 422, 'A bank transfer pays one hold, not shares.');
      }
      if (transfer && input.emi) {
        throw new AppError('EMI_INVALID', 422, 'An EMI plan is for the checkout, not a transfer.');
      }
      if (
        escrowed !== (input.escrow !== undefined) ||
        (escrowed && input.purpose !== 'milestone')
      ) {
        throw new AppError(
          'ESCROW_INVALID',
          422,
          'Bank escrow funds a project milestone, and names its project and vendor.',
        );
      }
      // A bank transfer hashes its method, so a checkout's key never replays as one.
      const request = [
        input.customerRef,
        input.purpose,
        input.purposeRef,
        input.amountPaise,
        ...(escrowed
          ? ['bank_escrow', input.escrow!.projectRef, input.escrow!.vendorRef]
          : transfer
            ? ['bank_transfer']
            : credit
              ? ['supplier_credit']
              : []),
        // An EMI plan hashes only when there is one, so earlier keys still replay.
        ...(input.emi ? [['emi', input.emi.tenureMonths, input.emi.issuer ?? null]] : []),
        // A lender payer likewise.
        ...(lenderPaid ? [['payer', 'lender']] : []),
      ];
      // A single hold hashes as before, so keys stored before shares existed still replay.
      // Contributions hash only when there are any, so earlier keys still replay.
      const promoted = input.shares?.some((s) => contributionOf(s) > 0n) ?? false;
      // Shares' own purposes hash only when there are any, likewise.
      const purposed = input.shares?.some((s) => s.purpose !== undefined) ?? false;
      const hash = hashOf(
        input.shares
          ? [
              ...request,
              input.shares.map((s) => [
                s.purposeRef,
                s.amountPaise,
                ...(promoted ? [contributionOf(s)] : []),
                ...(purposed ? [s.purpose ?? input.purpose] : []),
              ]),
            ]
          : request,
      );
      const replay = await byKey(key, hash);
      if (replay) return replay;
      const shares = checkShares(input);

      const intentId = newId('pi');
      const holdIds = shares.map(() => newId('hold'));
      const holdId = holdIds[0]!;
      const now = clock.now();
      // A lender's transfer keeps the checkout's window (TC4).
      const expiresAt = expiryOf(input, transfer && !lenderPaid, now);
      // An order left unpaid because of a lost race below simply expires at the aggregator (or
      // its deposit at the bank, which closes itself).
      const deposit = escrowed ? await createDeposit(intentId, input, expiresAt, actor) : null;
      // A deposit is the bank's: its project account keeps its bank instance (deposits.ts).
      const at = deposit || credit ? { instance: null, provider } : aggregatorFor(intentId);
      const order =
        deposit ??
        (credit
          ? creditOrder(intentId)
          : await createOrder(intentId, input, expiresAt, at.provider));
      try {
        return await db.transaction(async (tx) => {
          const opened = await tx
            .insert(holds)
            .values(
              shares.map((share, i) => ({
                id: holdIds[i]!,
                customerRef: input.customerRef,
                purpose: share.purpose ?? input.purpose,
                purposeRef: share.purposeRef,
                amountPaise: share.amountPaise,
                contributionPaise: contributionOf(share),
                status: 'requested' as const,
                paymentIntentId: intentId,
                custody: escrowed
                  ? ('escrow_bank' as const)
                  : credit
                    ? ('supplier_credit' as const)
                    : ('pa' as const),
                // Their order is the shares' order (holdsOfIntent).
                createdAt: new Date(now.getTime() + i),
                updatedAt: now,
              })),
            )
            .returning();
          const hold = opened.find((h) => h.id === holdId);
          const [intent] = await tx
            .insert(paymentIntents)
            .values({
              id: intentId,
              customerRef: input.customerRef,
              holdId,
              amountPaise: input.amountPaise,
              status: 'created',
              provider: credit ? 'supplier_credit' : at.provider.name,
              providerInstance: at.instance,
              providerOrderRef: order.providerOrderRef,
              checkout: order.checkout,
              methodRequested: escrowed
                ? ('bank_escrow' as const)
                : transfer
                  ? ('bank_transfer' as const)
                  : credit
                    ? ('supplier_credit' as const)
                    : ('checkout' as const),
              emiPlan: input.emi
                ? {
                    tenureMonths: input.emi.tenureMonths,
                    ...(input.emi.issuer ? { issuer: input.emi.issuer } : {}),
                  }
                : null,
              expiresAt,
              idempotencyKey: key,
              requestHash: hash,
              createdBy: actor.ref,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          if (deposit) {
            await deps.escrow!.recordDeposit(
              tx,
              { intentId, holdId, accountId: deposit.accountId },
              actor,
            );
          }
          await audit(
            tx,
            actor,
            'payment_intent.created',
            { type: 'payment_intent', id: intentId },
            {
              holdId,
              purpose: input.purpose,
              purposeRef: input.purposeRef,
              amountPaise: input.amountPaise.toString(),
              ...(input.emi ? { emi: input.emi } : {}),
              ...(lenderPaid ? { payer: 'lender' } : {}),
              ...(escrowed ? { method: 'bank_escrow', projectRef: input.escrow!.projectRef } : {}),
              ...(credit ? { method: 'supplier_credit' } : {}),
              ...(input.shares
                ? {
                    shares: shares.map((s, i) => ({
                      holdId: holdIds[i],
                      purposeRef: s.purposeRef,
                      ...(s.purpose ? { purpose: s.purpose } : {}),
                      amountPaise: s.amountPaise.toString(),
                      ...(contributionOf(s) > 0n
                        ? { contributionPaise: contributionOf(s).toString() }
                        : {}),
                    })),
                  }
                : {}),
            },
            clock,
          );
          return { intent: intent as Intent, hold: hold as Hold, holds: opened as Hold[] };
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        const winner = await byKey(key, hash);
        if (!winner) throw error;
        return winner;
      }
    },

    async get(id: string): Promise<Intent> {
      const [intent] = await db.select().from(paymentIntents).where(eq(paymentIntents.id, id));
      if (!intent) throw new AppError('NOT_FOUND', 404, 'Payment intent not found.');
      return intent;
    },

    /** A bank transfer's credits with what became of each (material-bank-transfer.md T12). */
    credits: (id: string): Promise<TransferCredit[]> => creditsOf(db, id),

    /**
     * Closes the virtual accounts of bank-transfer intents that are paid or expired (§5): a
     * credit after this is refused by the bank, and one that slips through is refunded as late.
     */
    async closeVirtualAccounts(): Promise<number> {
      const due = await db
        .select({
          id: paymentIntents.id,
          ref: paymentIntents.providerOrderRef,
          instance: paymentIntents.providerInstance,
        })
        .from(paymentIntents)
        .where(
          and(
            eq(paymentIntents.methodRequested, 'bank_transfer'),
            inArray(paymentIntents.status, ['captured', 'expired']),
            isNull(paymentIntents.vaClosedAt),
          ),
        )
        // The least recently tried first, so accounts that keep failing do not block the rest.
        .orderBy(asc(paymentIntents.updatedAt))
        .limit(EXPIRY_BATCH);
      let closed = 0;
      for (const { id, ref, instance } of due) {
        try {
          // §8: at the instance the account was opened at; one no longer in force is retried.
          const at = providers.of(instance);
          if (!at) throw new ProviderUnavailableError('closeVirtualAccount');
          await at.closeVirtualAccount(ref);
        } catch {
          // Tried again on a later pass, after the others.
          await db
            .update(paymentIntents)
            .set({ updatedAt: clock.now() })
            .where(eq(paymentIntents.id, id));
          continue;
        }
        await db
          .update(paymentIntents)
          .set({ vaClosedAt: clock.now(), updatedAt: clock.now() })
          .where(eq(paymentIntents.id, id));
        closed += 1;
      }
      return closed;
    },

    /** Expires unpaid intents and voids their holds; returns how many it expired. */
    async expireDue(): Promise<number> {
      const due = await db
        .select({ id: paymentIntents.id })
        .from(paymentIntents)
        .where(
          and(eq(paymentIntents.status, 'created'), lte(paymentIntents.expiresAt, clock.now())),
        )
        .orderBy(asc(paymentIntents.expiresAt))
        .limit(EXPIRY_BATCH);
      let expired = 0;
      for (const { id } of due) {
        if ((await expireOne(id)) === 'expired') expired += 1;
      }
      return expired;
    },

    /**
     * The caller gives up an unpaid intent now (bank-transfers.md §3: a customer switching to the
     * checkout): it expires as if its time had come; a payment after this is late and refunded.
     */
    async cancel(id: string): Promise<Intent> {
      const [intent] = await db.select().from(paymentIntents).where(eq(paymentIntents.id, id));
      if (!intent) throw new AppError('NOT_FOUND', 404, 'Payment intent not found.');
      if (intent.status === 'created' && (await expireOne(id)) === 'waiting') {
        throw new AppError(
          'PAYMENT_PROCESSING',
          409,
          'A payment for this has just arrived and is being processed; try again in a minute.',
        );
      }
      const [after] = await db.select().from(paymentIntents).where(eq(paymentIntents.id, id));
      if (after!.status === 'captured') {
        throw new AppError('INTENT_PAID', 409, 'This payment has just been made.');
      }
      return after!;
    },

    /**
     * supplier-credit.md D1, SC1: the caller's checkout committed its credit; the intent's holds
     * are held at once in the supplier's custody, with nothing posted, collected or paid. The
     * same call again answers as the intent stands; one expired or given up is refused (409), so
     * the caller lapses its order. The lock on the intent makes two calls one.
     */
    async settleSupplierCredit(id: string, actor: Actor): Promise<OpenedIntent> {
      return db.transaction(async (tx) => {
        const [intent] = await tx
          .select()
          .from(paymentIntents)
          .where(eq(paymentIntents.id, id))
          .for('update');
        if (!intent) throw new AppError('NOT_FOUND', 404, 'Payment intent not found.');
        if (intent.methodRequested !== 'supplier_credit') {
          throw new AppError(
            'SUPPLIER_CREDIT_INVALID',
            422,
            'This intent is not on supplier credit.',
          );
        }
        const funded = await holdsOfIntent(tx, id);
        const first = funded.find((h) => h.id === intent.holdId) ?? funded[0];
        if (intent.status === 'captured') return { intent, hold: first as Hold, holds: funded };
        if (intent.status !== 'created' || intent.expiresAt <= clock.now()) {
          throw new AppError(
            'INTENT_EXPIRED',
            409,
            'The time to place this order on credit ran out.',
          );
        }
        const now = clock.now();
        const [captured] = await tx
          .update(paymentIntents)
          .set({
            status: 'captured',
            capturedPaise: intent.amountPaise,
            capturedAt: now,
            updatedAt: now,
          })
          .where(eq(paymentIntents.id, id))
          .returning();
        const held: Hold[] = [];
        for (const share of funded) {
          const hold = await updateHold(
            tx,
            await lockHold(tx, share.id),
            { status: 'held', heldAt: now },
            clock,
          );
          held.push(hold);
          await enqueueEvent(
            tx,
            HoldHeldV1,
            {
              data: { holdId: hold.id, purpose: hold.purpose, purposeRef: hold.purposeRef },
              producer: 'payments',
            },
            clock,
          );
        }
        await audit(
          tx,
          actor,
          'payment_intent.supplier_credit_settled',
          { type: 'payment_intent', id },
          { holds: held.map((h) => h.id) },
          clock,
        );
        const primary = held.find((h) => h.id === intent.holdId) ?? held[0];
        return { intent: captured as Intent, hold: primary as Hold, holds: held };
      });
    },
  };

  /** One unpaid intent expired and its holds voided, in its own transaction; false if paid. */
  /**
   * A payment for the intent the aggregator or the bank reported in time but that waits to be
   * processed (parked, and still retried): the intent does not expire under it, so a credit made
   * in time is never refunded as late (bank-escrow.md M2, bank transfers too). Once the event has
   * given up its retries, the intent expires and the payment, when processed, is late.
   */
  async function paymentWaiting(tx: Tx, providerOrderRef: string): Promise<boolean> {
    const keyed = (key: string) =>
      sql`${providerEvents.event} ->> ${sql.raw(`'${key}'`)} = ${providerOrderRef}`;
    const [waiting] = await tx
      .select({ id: providerEvents.id })
      .from(providerEvents)
      .where(
        and(
          isNull(providerEvents.processedAt),
          lt(providerEvents.attempts, MAX_EVENT_ATTEMPTS),
          or(keyed('providerOrderRef'), keyed('providerVaRef'), keyed('providerDepositRef')),
        ),
      )
      .limit(1);
    return waiting !== undefined;
  }

  async function expireOne(id: string): Promise<'expired' | 'paid' | 'waiting'> {
    return db.transaction(async (tx) => {
      const [intent] = await tx
        .select()
        .from(paymentIntents)
        .where(eq(paymentIntents.id, id))
        .for('update');
      // A capture may have landed since the scan; it wins.
      if (!intent || !intentMachine.can(intent.status, 'expired')) return 'paid';
      if (await paymentWaiting(tx, intent.providerOrderRef)) return 'waiting';
      await tx
        .update(paymentIntents)
        .set({ status: 'expired', updatedAt: clock.now() })
        .where(eq(paymentIntents.id, id));
      // Every share's hold is voided, and each one's caller hears of its own (§4.5).
      for (const { id: holdId } of await holdsOfIntent(tx, intent.id)) {
        const hold = await lockHold(tx, holdId);
        if (hold.status !== 'requested') continue;
        await updateHold(tx, hold, { status: 'void', voidedAt: clock.now() }, clock);
        await enqueueEvent(
          tx,
          IntentExpiredV1,
          {
            data: {
              intentId: id,
              holdId: hold.id,
              purpose: hold.purpose,
              purposeRef: hold.purposeRef,
            },
            producer: 'payments',
          },
          clock,
        );
      }
      await audit(
        tx,
        SYSTEM,
        'payment_intent.expired',
        { type: 'payment_intent', id },
        null,
        clock,
      );
      return 'expired';
    });
  }
}

export type IntentService = ReturnType<typeof createIntentService>;
