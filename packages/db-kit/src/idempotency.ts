// Idempotent requests (Stripe's model, https://docs.stripe.com/api/idempotent_requests): a client
// sends an `Idempotency-Key` with a POST that creates something, and a retry or a double click
// with the same key gets the first result back instead of creating it twice.
//
// The work and its stored result commit in one transaction, the form Brandur describes for
// requests that change only the local database (https://brandur.org/idempotency-keys). There is
// no "started" state to strand: a crash before the commit leaves no key and no booking, so the
// retry runs afresh; after the commit the retry gets the stored result. Work that calls another
// system does that first, outside the transaction (ADR-0023).
import { createHash } from 'node:crypto';
import { AppError, IDEMPOTENCY_KEY_PATTERN, systemClock, type Clock } from '@platform/kernel';
import { and, eq, lt } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { integer, jsonb, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** Include in each service's Drizzle schema that takes idempotency keys. */
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    /** The operation and the caller, e.g. `bookForLead:usr_…`: one caller's keys never meet another's. */
    scope: text('scope').notNull(),
    key: text('key').notNull(),
    /** SHA-256 of the request, so a key reused for something else is caught. */
    requestHash: text('request_hash').notNull(),
    responseStatus: integer('response_status').notNull(),
    /** The response as sent: the same shape the caller already received, nothing more. */
    responseBody: jsonb('response_body').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.scope, t.key] })],
);

/** Results are kept this long (Stripe keeps at least 24 hours). */
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

type Db = Pick<NodePgDatabase, 'transaction' | 'delete'>;
export type IdempotencyTx = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0];

/** JSON with sorted keys, so the same request always hashes the same. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** SHA-256 of a request's canonical JSON: the same request always gives the same hash. */
export const requestHash = (request: unknown): string =>
  createHash('sha256').update(canonical(request)).digest('hex');

export interface IdempotentResult<T> {
  status: number;
  body: T;
  /** True when this is the stored result of an earlier request with the key. */
  replayed: boolean;
}

/**
 * Runs `work` in a transaction, once per `(scope, key)`; without a key it just runs in one. The
 * key is claimed first, so a second request with it waits for the first to finish and then gets
 * its result. Any error rolls the whole request back, key included, so the client may retry.
 */
export async function idempotent<T>(
  db: Db,
  options: { scope: string; key: string | undefined; request: unknown; clock?: Clock },
  work: (tx: IdempotencyTx) => Promise<{ status: number; body: T }>,
): Promise<IdempotentResult<T>> {
  const { key, scope } = options;
  if (!key) return db.transaction(async (tx) => ({ ...(await work(tx)), replayed: false }));
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw new AppError(
      'IDEMPOTENCY_KEY_INVALID',
      400,
      'Idempotency-Key must be 8–128 letters, digits, - or _.',
    );
  }
  const clock = options.clock ?? systemClock;
  const hash = requestHash(options.request);

  return db.transaction(async (tx) => {
    // The primary key makes a concurrent request with this key wait here until this one commits
    // (then it replays) or rolls back (then it runs).
    const claimed = await tx
      .insert(idempotencyKeys)
      .values({
        scope,
        key,
        requestHash: hash,
        // Placeholders, set below before the commit; nobody else ever sees them.
        responseStatus: 0,
        responseBody: {},
        createdAt: clock.now(),
      })
      .onConflictDoNothing()
      .returning({ key: idempotencyKeys.key });
    if (claimed.length === 0) {
      const [row] = await tx
        .select()
        .from(idempotencyKeys)
        .where(and(eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.key, key)));
      if (!row || row.requestHash !== hash) {
        throw new AppError(
          'IDEMPOTENCY_KEY_REUSED',
          422,
          'This Idempotency-Key was used for a different request.',
        );
      }
      return { status: row.responseStatus, body: row.responseBody as T, replayed: true };
    }
    const result = await work(tx);
    await tx
      .update(idempotencyKeys)
      .set({ responseStatus: result.status, responseBody: result.body as unknown })
      .where(and(eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.key, key)));
    return { ...result, replayed: false };
  });
}

/**
 * The stored result for a key, if a request with it already finished. Routes whose checks would
 * refuse a retry (the work changed the state they check) look here first, so the retry still
 * gets the first result. The same key with a different request is refused, as in `idempotent`.
 */
export async function storedResult<T>(
  db: Pick<NodePgDatabase, 'select'>,
  options: { scope: string; key: string | undefined; request: unknown },
): Promise<IdempotentResult<T> | undefined> {
  if (!options.key) return undefined;
  const [row] = await db
    .select()
    .from(idempotencyKeys)
    .where(and(eq(idempotencyKeys.scope, options.scope), eq(idempotencyKeys.key, options.key)));
  if (!row) return undefined;
  const hash = requestHash(options.request);
  if (row.requestHash !== hash) {
    throw new AppError(
      'IDEMPOTENCY_KEY_REUSED',
      422,
      'This Idempotency-Key was used for a different request.',
    );
  }
  return { status: row.responseStatus, body: row.responseBody as T, replayed: true };
}

/** Deletes results older than the TTL; returns how many went. */
export async function pruneIdempotencyKeys(db: Db, clock: Clock = systemClock): Promise<number> {
  const removed = await db
    .delete(idempotencyKeys)
    .where(lt(idempotencyKeys.createdAt, new Date(clock.now().getTime() - IDEMPOTENCY_TTL_MS)))
    .returning({ key: idempotencyKeys.key });
  return removed.length;
}
