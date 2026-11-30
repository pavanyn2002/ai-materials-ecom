// Transactional outbox (PRD §14.3 rule 5, plan §5.5): events are written in the same
// transaction as the change, relayed later with retries, and consumed at most once per consumer.
import { currentTraceContext, withConsumerSpan } from '@platform/telemetry';
import { parseEvent, type EventDefinition, type KnownEvent } from '@platform/contracts';
import { newId, scrubErrorText, systemClock, wallTime, type Clock } from '@platform/kernel';
import { and, asc, eq, lte } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { z } from 'zod';
import { currentEventCause } from './cause';
import { consumedEvents, outboxEvents } from './tables';

export type Db = NodePgDatabase;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Anything with an `id` and a `type`; the relay sends the stored envelope as-is. */
export interface EventEnvelope {
  readonly id: string;
  readonly type: string;
}

export interface EventTransport {
  send(envelope: EventEnvelope): Promise<void>;
}

export interface EnqueueInput<TData extends z.ZodObject> {
  data: z.input<TData>;
  producer: string;
  requestId?: string;
}

/** Validates and stores an event. Pass the transaction handle that makes the change. */
export async function enqueueEvent<TType extends string, TData extends z.ZodObject>(
  db: Pick<Db, 'insert'>,
  definition: EventDefinition<TType, TData>,
  input: EnqueueInput<TData>,
  clock: Clock = systemClock,
): Promise<z.infer<EventDefinition<TType, TData>['schema']>> {
  // The real time even inside a request staging's fixed-clock hook moved (ADR-0021).
  const now = wallTime(clock);
  // An automation's action marks what it causes (adaptability.md §6.3): one pass, never a loop.
  const cause = currentEventCause();
  const envelope = definition.schema.parse({
    id: newId('evt'),
    type: definition.type,
    occurredAt: now.toISOString(),
    producer: input.producer,
    ...(input.requestId ? { requestId: input.requestId } : {}),
    ...currentTraceContext(),
    ...(cause ? { causedBy: cause } : {}),
    data: input.data,
  });
  await db.insert(outboxEvents).values({
    id: envelope.id,
    type: envelope.type,
    envelope,
    createdAt: now,
    nextAttemptAt: now,
  });
  return envelope;
}

export interface RelayOptions {
  db: Db;
  transport: EventTransport;
  clock?: Clock;
  batchSize?: number;
  /** After this many failed sends the event is marked `dead` and alarmed on. */
  maxAttempts?: number;
}

export interface RelayResult {
  published: number;
  retried: number;
  dead: number;
}

const BACKOFF_BASE_MS = 1_000;
const BACKOFF_CAP_MS = 15 * 60_000;
const backoffMs = (attempts: number): number =>
  Math.min(BACKOFF_BASE_MS * 2 ** (attempts - 1), BACKOFF_CAP_MS);

/**
 * Sends one batch of due events. Rows are locked with SKIP LOCKED, so any number of relays can
 * run at once without sending an event twice. Order is oldest first but is not guaranteed after
 * retries: consumers must not depend on ordering.
 */
export async function relayOutbox(options: RelayOptions): Promise<RelayResult> {
  const { db, transport, clock = systemClock, batchSize = 50, maxAttempts = 10 } = options;
  const now = clock.now();

  return db.transaction(async (tx) => {
    const due = await tx
      .select()
      .from(outboxEvents)
      .where(and(eq(outboxEvents.status, 'pending'), lte(outboxEvents.nextAttemptAt, now)))
      .orderBy(asc(outboxEvents.createdAt))
      .limit(batchSize)
      .for('update', { skipLocked: true });

    const result: RelayResult = { published: 0, retried: 0, dead: 0 };
    for (const row of due) {
      try {
        await transport.send(row.envelope as EventEnvelope);
        await tx
          .update(outboxEvents)
          .set({ status: 'published', publishedAt: now, lastError: null })
          .where(eq(outboxEvents.id, row.id));
        result.published += 1;
      } catch (error) {
        const attempts = row.attempts + 1;
        const isDead = attempts >= maxAttempts;
        await tx
          .update(outboxEvents)
          .set({
            attempts,
            status: isDead ? 'dead' : 'pending',
            nextAttemptAt: new Date(now.getTime() + backoffMs(attempts)),
            lastError: scrubErrorText(error instanceof Error ? error.message : String(error)).slice(
              0,
              500,
            ),
          })
          .where(eq(outboxEvents.id, row.id));
        if (isDead) result.dead += 1;
        else result.retried += 1;
      }
    }
    return result;
  });
}

export interface ConsumeOptions<P = undefined> {
  /** Stable consumer name, e.g. `comms.notifications`. */
  consumer: string;
  raw: unknown;
  /**
   * Network lookups the handler needs (another service's API), run before the transaction so a
   * transaction never waits on the network (the inbox pattern). Skipped for a message already
   * consumed. It must not change anything: it may run again when the message is retried.
   */
  prepare?: (event: KnownEvent) => Promise<P>;
  /** Runs inside the same transaction as the dedupe record, with what `prepare` returned. */
  handle: (event: KnownEvent, tx: Tx, prepared: P) => Promise<void>;
  clock?: Clock;
}

/**
 * Validates a message and runs the handler at most once per consumer. Throws on invalid or
 * unknown messages and on handler failure, so the queue retries and finally dead-letters it.
 */
export async function consumeEvent<P = undefined>(
  db: Db,
  options: ConsumeOptions<P>,
): Promise<'handled' | 'duplicate'> {
  const parsed = parseEvent(options.raw);
  if (!parsed.ok) {
    throw new Error(`${parsed.error}: cannot consume message of type ${String(parsed.type)}`);
  }
  const clock = options.clock ?? systemClock;
  const event = parsed.event;

  // The handler runs in a span that continues the producer's trace (R0-13).
  return withConsumerSpan(`consume ${event.type}`, event, async (span) => {
    span.setAttributes({ 'messaging.consumer.group.name': options.consumer, 'event.id': event.id });
    let prepared = undefined as P;
    if (options.prepare) {
      const [seen] = await db
        .select({ eventId: consumedEvents.eventId })
        .from(consumedEvents)
        .where(
          and(eq(consumedEvents.eventId, event.id), eq(consumedEvents.consumer, options.consumer)),
        );
      if (seen) return 'duplicate' as const;
      prepared = await options.prepare(event);
    }
    return db.transaction(async (tx) => {
      const inserted = await tx
        .insert(consumedEvents)
        .values({ eventId: event.id, consumer: options.consumer, consumedAt: clock.now() })
        .onConflictDoNothing()
        .returning({ eventId: consumedEvents.eventId });
      if (inserted.length === 0) return 'duplicate' as const;
      await options.handle(event, tx, prepared);
      return 'handled' as const;
    });
  });
}

/** Seconds since the oldest event still waiting to be sent was written; 0 when none waits. */
export async function oldestPendingSeconds(db: Db, now: Date = new Date()): Promise<number> {
  const [row] = await db
    .select({ createdAt: outboxEvents.createdAt })
    .from(outboxEvents)
    .where(eq(outboxEvents.status, 'pending'))
    .orderBy(asc(outboxEvents.createdAt))
    .limit(1);
  return row ? Math.max(0, Math.round((now.getTime() - row.createdAt.getTime()) / 1000)) : 0;
}
