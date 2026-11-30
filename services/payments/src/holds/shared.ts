// Pieces every hold flow shares: the state machines (payments-ledger.md §4), row locking with a
// version bump, break recording, actors and request hashing for idempotency keys.
import { createHash } from 'node:crypto';
import type { Principal } from '@platform/authz';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, stateMachine, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { eq, sql } from 'drizzle-orm';
import {
  holds,
  paymentIntents,
  reconciliationBreaks,
  type BreakKind,
  type HoldStatus,
  type IntentStatus,
  type RefundStatus,
} from '../db/schema';

export const holdMachine = stateMachine<HoldStatus>('hold', {
  requested: ['held', 'void'],
  held: ['releasing', 'refunding'],
  releasing: ['released'],
  refunding: ['refunded', 'held'],
  released: [],
  refunded: [],
  void: [],
});

export const intentMachine = stateMachine<IntentStatus>('payment intent', {
  created: ['captured', 'expired'],
  captured: [],
  expired: [],
});

export const refundMachine = stateMachine<RefundStatus>('refund', {
  awaiting_approval: ['requested', 'rejected'],
  requested: ['instructed', 'completed', 'failed'],
  instructed: ['completed', 'failed'],
  completed: [],
  failed: [],
  rejected: [],
});

export type Hold = typeof holds.$inferSelect;

/** Who is acting, reduced to what flows need for permissions, maker-checker and audit. */
export interface Actor {
  /** userId for people, clientId for services, `provider:<name>` or `system` for the service itself. */
  ref: string;
  type: 'user' | 'staff' | 'service' | 'system';
  permissions: readonly string[];
  requestId?: string | undefined;
}

export const actorOf = (principal: Principal, requestId?: string): Actor => ({
  ref: principal.kind === 'service' ? principal.clientId : principal.userId,
  type: principal.kind,
  permissions: principal.permissions,
  requestId,
});

export const SYSTEM: Actor = { ref: 'svc_payments', type: 'system', permissions: [] };

/** Stable hash of a request's meaningful fields, to refuse a reused key with different content. */
export function hashOf(value: unknown): string {
  const json = JSON.stringify(value, (_key, v: unknown) =>
    typeof v === 'bigint' ? v.toString() : v,
  );
  return createHash('sha256').update(json).digest('hex');
}

/** A UTR as banks print it (FG-12, M3): letters and digits, 6 to 32; anything else is dropped. */
export const utrOf = (value: string | undefined): string | null =>
  value && /^[A-Za-z0-9]{6,32}$/.test(value) ? value.toUpperCase() : null;

/** Idempotency keys are scoped to the caller so two clients can never collide. */
export const scopedKey = (actor: Actor, key: string) => `${actor.ref}:${key}`;

export const idempotencyMismatch = () =>
  new AppError(
    'IDEMPOTENCY_MISMATCH',
    409,
    'This Idempotency-Key was used for a different request.',
  );

export function isUniqueViolation(error: unknown): boolean {
  const err = error as { code?: string; cause?: { code?: string } };
  return (err.cause?.code ?? err.code) === '23505';
}

export async function lockHold(tx: Tx, id: string): Promise<Hold> {
  const [hold] = await tx.select().from(holds).where(eq(holds.id, id)).for('update');
  if (!hold) throw new AppError('NOT_FOUND', 404, 'Hold not found.');
  return hold;
}

/**
 * The aggregator instance a hold's money was taken on: its intent's (adaptability.md §8, R3-33).
 * Its refunds and payouts go there, never to another. Null: the environment's aggregator, and every
 * bank escrow hold (whose bank is its project account's).
 */
export async function instanceOfHold(exec: Db | Tx, holdId: string): Promise<string | null> {
  const [row] = await exec
    .select({ instance: paymentIntents.providerInstance })
    .from(holds)
    .innerJoin(paymentIntents, eq(paymentIntents.id, holds.paymentIntentId))
    .where(eq(holds.id, holdId));
  return row?.instance ?? null;
}

/** Updates a locked hold, checking the transition when the status changes. */
export async function updateHold(
  tx: Tx,
  hold: Hold,
  patch: Partial<Omit<Hold, 'id' | 'version' | 'createdAt'>>,
  clock: Clock,
): Promise<Hold> {
  if (patch.status && patch.status !== hold.status) {
    try {
      holdMachine.assert(hold.status, patch.status);
    } catch {
      throw new AppError(
        'HOLD_INVALID_TRANSITION',
        409,
        `A ${hold.status} hold cannot become ${patch.status}.`,
      );
    }
  }
  const [updated] = await tx
    .update(holds)
    .set({ ...patch, version: sql`${holds.version} + 1`, updatedAt: clock.now() })
    .where(eq(holds.id, hold.id))
    .returning();
  return updated as Hold;
}

export async function openBreak(
  tx: Tx,
  input: {
    kind: BreakKind;
    amountPaise: bigint;
    holdId?: string;
    ledgerRef?: string;
    providerRef?: string;
    runId?: string;
    note: string;
  },
  clock: Clock,
): Promise<string> {
  const id = newId('rb');
  await tx.insert(reconciliationBreaks).values({
    id,
    runId: input.runId ?? null,
    kind: input.kind,
    amountPaise: input.amountPaise,
    holdId: input.holdId ?? null,
    ledgerRef: input.ledgerRef ?? null,
    providerRef: input.providerRef ?? null,
    status: 'open',
    note: input.note,
    createdAt: clock.now(),
  });
  return id;
}

export async function audit(
  tx: Tx | Db,
  actor: Actor,
  action: string,
  aggregate: { type: string; id: string },
  after: unknown,
  clock: Clock,
): Promise<void> {
  await writeAudit(
    tx as Tx,
    {
      actor: { type: actor.type, id: actor.ref },
      action,
      aggregate,
      after,
      ...(actor.requestId ? { requestId: actor.requestId } : {}),
    },
    clock,
  );
}
