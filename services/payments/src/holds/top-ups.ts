// Top-ups (docs/design/partial-payments.md D4, D5, D9; plan TD-16): a later payment into a
// hold that is already held, so an order's deposit and its balance rest in one hold. A top-up is
// an intent that opens no hold of its own: its capture adds to the hold it names (capture.ts).
// Here too: the payments a hold rests on and what each can still take back, which a refund of a
// topped-up hold is routed by (refunds.ts).
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, inArray, notInArray } from 'drizzle-orm';
import { holds, paymentIntents, refunds } from '../db/schema';
import { kindProviders, type KindProviders } from '../provider-instances';
import { ProviderUnavailableError, type PaymentProvider } from '../providers/types';
import { EXPIRY_BOUNDS, type Intent } from './intents';
import {
  audit,
  hashOf,
  idempotencyMismatch,
  instanceOfHold,
  isUniqueViolation,
  lockHold,
  scopedKey,
  type Actor,
  type Hold,
} from './shared';

/** One payment a hold rests on: the one that funded it, or a captured top-up. */
export interface HoldPayment {
  intentId: string;
  kind: 'first' | 'top_up';
  /** The aggregator's payment: where a refund of this part goes back to. */
  paymentRef: string;
  /** What the customer's payment brought into this hold. */
  amountPaise: bigint;
  capturedAt: Date | null;
  /** What has gone back to it, or is on its way: the hold's and {Brand}'s own refunds. */
  refundedPaise: bigint;
}

/** The hold's captured top-ups, oldest first. */
export const topUpsOf = (exec: Db | Tx, holdId: string): Promise<Intent[]> =>
  exec
    .select()
    .from(paymentIntents)
    .where(and(eq(paymentIntents.topUpHoldId, holdId), eq(paymentIntents.status, 'captured')))
    .orderBy(asc(paymentIntents.capturedAt), asc(paymentIntents.id));

/**
 * The payments a hold rests on, oldest first (D9); none before its first capture. The first
 * payment's part is what the hold held before any top-up, less {Brand}'s contribution (a split
 * intent's one capture funds several holds, so the intent's own amount is not this hold's).
 */
export async function paymentsOfHold(exec: Db | Tx, hold: Hold): Promise<HoldPayment[]> {
  const [first] = await exec
    .select()
    .from(paymentIntents)
    .where(eq(paymentIntents.id, hold.paymentIntentId));
  if (!first?.providerPaymentRef) return [];
  const topUps = await topUpsOf(exec, hold.id);
  const added = topUps.reduce((sum, t) => sum + (t.capturedPaise ?? 0n), 0n);
  // Refunds that failed or were refused took nothing; an excess payment's is another payment's.
  const taken = await exec
    .select({ paymentRef: refunds.providerPaymentRef, amountPaise: refunds.amountPaise })
    .from(refunds)
    .where(
      and(
        eq(refunds.holdId, hold.id),
        inArray(refunds.kind, ['hold', 'platform']),
        notInArray(refunds.status, ['failed', 'rejected']),
      ),
    );
  const refundedTo = (ref: string) =>
    taken.filter((r) => r.paymentRef === ref).reduce((sum, r) => sum + r.amountPaise, 0n);
  return [
    {
      intentId: first.id,
      kind: 'first' as const,
      paymentRef: first.providerPaymentRef,
      amountPaise: hold.amountPaise - hold.contributionPaise - added,
      capturedAt: first.capturedAt,
      refundedPaise: refundedTo(first.providerPaymentRef),
    },
    ...topUps.map((t) => ({
      intentId: t.id,
      kind: 'top_up' as const,
      paymentRef: t.providerPaymentRef ?? '',
      amountPaise: t.capturedPaise ?? 0n,
      capturedAt: t.capturedAt,
      refundedPaise: refundedTo(t.providerPaymentRef ?? ''),
    })),
  ];
}

/** One part of a refund: the payment it goes back to and how much. */
export interface RefundPart {
  paymentRef: string;
  amountPaise: bigint;
}

const roomOf = (p: HoldPayment): bigint => {
  const room = p.amountPaise - p.refundedPaise;
  return room > 0n ? room : 0n;
};

/**
 * D9: where a refund of a topped-up hold goes. The latest payment that can take all of it, the
 * balance before the deposit; when none can, it is split, the latest first. Pure. The parts add
 * up to the amount whenever the payments together have room for it (the hold's own checks say
 * so first); otherwise to what there is room for.
 */
export function routeRefund(payments: readonly HoldPayment[], amountPaise: bigint): RefundPart[] {
  const latestFirst = [...payments].reverse();
  const whole = latestFirst.find((p) => roomOf(p) >= amountPaise);
  if (whole) return [{ paymentRef: whole.paymentRef, amountPaise }];
  const parts: RefundPart[] = [];
  let left = amountPaise;
  for (const payment of latestFirst) {
    const take = roomOf(payment) < left ? roomOf(payment) : left;
    if (take <= 0n) continue;
    parts.push({ paymentRef: payment.paymentRef, amountPaise: take });
    left -= take;
  }
  return parts;
}

/** The single payment with the most room, the latest among equals: {Brand}'s own refund (D9). */
export function roomiest(payments: readonly HoldPayment[]): RefundPart | null {
  let best: RefundPart | null = null;
  for (const payment of [...payments].reverse()) {
    if (roomOf(payment) > (best?.amountPaise ?? 0n)) {
      best = { paymentRef: payment.paymentRef, amountPaise: roomOf(payment) };
    }
  }
  return best;
}

export interface TopUpServiceDeps {
  db: Db;
  clock: Clock;
  provider: PaymentProvider;
  /** The aggregator's instances (adaptability.md §8); unset: the environment's alone. */
  providers?: KindProviders<PaymentProvider> | undefined;
  /** How long the customer has to pay when the caller names no end. */
  intentTtlMs: number;
}

export function createTopUpService(deps: TopUpServiceDeps) {
  const { db, clock, provider } = deps;
  const providers = deps.providers ?? kindProviders('payments', provider, (p) => p.name);

  /** The caller's end within a checkout's bounds (a minute's leeway), else the window. */
  function expiryOf(expiresAt: Date | undefined, now: Date): Date {
    if (!expiresAt) return new Date(now.getTime() + deps.intentTtlMs);
    const ms = expiresAt.getTime() - now.getTime();
    const bounds = EXPIRY_BOUNDS.checkout;
    if (ms < bounds.minMs - 60_000 || ms > bounds.maxMs + 60_000) {
      throw new AppError(
        'EXPIRY_INVALID',
        422,
        'The time to pay is outside what Payments allows for this method.',
      );
    }
    return expiresAt;
  }

  /** D5: only an order's hold at the aggregator, while it is held. */
  function assertToppable(hold: Hold): void {
    if (hold.purpose !== 'order' || hold.custody !== 'pa') {
      throw new AppError(
        'TOP_UP_PURPOSE',
        422,
        "Only an order's hold at the aggregator takes a later payment.",
      );
    }
    if (hold.status !== 'held') {
      throw new AppError(
        'HOLD_INVALID_TRANSITION',
        409,
        `A ${hold.status} hold takes no later payment.`,
      );
    }
  }

  /**
   * D5: one open top-up per hold at a time. An unpaid one stays open, whatever its time, until
   * it is expired here (the sweep) or given up by its caller: its time passing alone does not
   * make room for another, so two payments of one balance are never both live.
   */
  async function assertNoneOpen(exec: Db | Tx, holdId: string): Promise<void> {
    const [open] = await exec
      .select({ id: paymentIntents.id })
      .from(paymentIntents)
      .where(and(eq(paymentIntents.topUpHoldId, holdId), eq(paymentIntents.status, 'created')))
      .limit(1);
    if (open) {
      throw new AppError(
        'TOP_UP_OPEN',
        409,
        'Another payment into this hold is open; it must be paid, expire or be given up first.',
      );
    }
  }

  async function byKey(key: string, hash: string): Promise<Intent | null> {
    const [intent] = await db
      .select()
      .from(paymentIntents)
      .where(eq(paymentIntents.idempotencyKey, key));
    if (!intent) return null;
    if (intent.requestHash !== hash) throw idempotencyMismatch();
    return intent;
  }

  async function holdOf(id: string): Promise<Hold> {
    const [hold] = await db.select().from(holds).where(eq(holds.id, id));
    if (!hold) throw new AppError('NOT_FOUND', 404, 'Hold not found.');
    return hold;
  }

  return {
    /**
     * D4: an aggregator order for `amountPaise` more into the hold. The same key replays it;
     * another key while one is open is refused (D5). The order is made where the hold's first
     * payment was taken, so its refunds and payouts stay on one aggregator instance (§8).
     */
    async create(
      holdId: string,
      input: { amountPaise: bigint; expiresAt?: Date | undefined },
      actor: Actor,
      idempotencyKey: string,
    ): Promise<{ intent: Intent; hold: Hold }> {
      const key = scopedKey(actor, idempotencyKey);
      // The end is not hashed, so a retry a moment later replays the intent (as intents.ts).
      const hash = hashOf(['top_up', holdId, input.amountPaise]);
      const replay = await byKey(key, hash);
      if (replay) return { intent: replay, hold: await holdOf(holdId) };

      const now = clock.now();
      const before = await holdOf(holdId);
      // Asked before the aggregator is, so a refusal leaves no order behind; again under the lock.
      assertToppable(before);
      await assertNoneOpen(db, holdId);
      const expiresAt = expiryOf(input.expiresAt, now);
      const instance = await instanceOfHold(db, holdId);
      const at = providers.of(instance);
      if (!at) {
        throw new AppError('PROVIDER_UNAVAILABLE', 503, 'Payments are briefly unavailable. Retry.');
      }
      const intentId = newId('pi');
      let order: { providerOrderRef: string; checkout: Record<string, unknown> };
      try {
        order = await at.createOrder({
          intentId,
          amountPaise: input.amountPaise,
          customerRef: before.customerRef,
        });
      } catch (error) {
        if (error instanceof ProviderUnavailableError) {
          throw new AppError(
            'PROVIDER_UNAVAILABLE',
            503,
            'Payments are briefly unavailable. Retry.',
          );
        }
        throw error;
      }
      try {
        // An order left unpaid by a refusal below simply expires at the aggregator.
        return await db.transaction(async (tx) => {
          const hold = await lockHold(tx, holdId);
          assertToppable(hold);
          await assertNoneOpen(tx, holdId);
          const [intent] = await tx
            .insert(paymentIntents)
            .values({
              id: intentId,
              customerRef: hold.customerRef,
              // The hold it adds to; it opens none of its own (holdsOfIntent stays empty).
              holdId: hold.id,
              topUpHoldId: hold.id,
              topUpBasePaise: hold.amountPaise,
              amountPaise: input.amountPaise,
              status: 'created',
              provider: at.name,
              providerInstance: instance,
              providerOrderRef: order.providerOrderRef,
              checkout: order.checkout,
              methodRequested: 'checkout',
              expiresAt,
              idempotencyKey: key,
              requestHash: hash,
              createdBy: actor.ref,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          await audit(
            tx,
            actor,
            'payment_intent.created',
            { type: 'payment_intent', id: intentId },
            {
              holdId: hold.id,
              topUpHoldId: hold.id,
              purpose: hold.purpose,
              purposeRef: hold.purposeRef,
              amountPaise: input.amountPaise.toString(),
              basePaise: hold.amountPaise.toString(),
            },
            clock,
          );
          return { intent: intent as Intent, hold };
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        const winner = await byKey(key, hash);
        if (!winner) throw error;
        return { intent: winner, hold: await holdOf(holdId) };
      }
    },

    /** The payments the hold rests on, for its view (D11). */
    async payments(hold: Hold): Promise<HoldPayment[]> {
      return paymentsOfHold(db, hold);
    },
  };
}

export type TopUpService = ReturnType<typeof createTopUpService>;
