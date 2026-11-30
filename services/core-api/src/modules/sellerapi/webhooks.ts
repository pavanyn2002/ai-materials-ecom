// Sellers' webhooks (docs/design/seller-api.md §3, §5): endpoints with sealed secrets, one delivery
// per endpoint and event written in the consumer's transaction, the sender (a core-api job) with
// its retries and dead-letter list, the delivery log, replays, and the log's retention.
import type { KnownEvent } from '@platform/contracts';
import { writeAudit, type Sealer } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import {
  afterFailure,
  attemptDelivery,
  checkWebhookUrl,
  newWebhookSecret,
  URL_REFUSALS,
  webhookBody,
  type WebhookTransport,
} from '../automations';
import type { Actor } from './ports';
import {
  sellerapiWebhookAttempts,
  sellerapiWebhookDeliveries,
  sellerapiWebhookEndpoints,
  type DeliveryStatus,
  type WebhookDelivery,
  type WebhookEndpoint,
} from './schema';
import { webhookFromEvent, type WebhookType } from './webhook-rules';

/** At most this many endpoints per seller (§2.2). */
export const MAX_ENDPOINTS = 5;
/** A secret's overlap after rotation (W2). */
export const SECRET_OVERLAP_MS = 24 * 3_600_000;
/** Q6: delivered and dead deliveries, with their log, are kept this long. */
export const RETENTION_MS = 30 * 24 * 3_600_000;
const BATCH = 20;
const PARALLEL = 5;
/** A claimed delivery is not claimed again for this long (§5.3). */
const LEASE_MS = 2 * 60_000;

export interface WebhookDeps {
  db: Db;
  clock: Clock;
  sealer: Sealer;
  transport: WebhookTransport;
  /** Development only: host:port pairs reachable over plain HTTP (config refuses it in production). */
  insecureHosts?: readonly string[] | undefined;
  /** The retry jitter's randomness; tests fix it. */
  random?: (() => number) | undefined;
}

const notFound = (what = 'webhook') => new AppError('NOT_FOUND', 404, `No such ${what}.`);

export function createWebhooks(deps: WebhookDeps) {
  const { db, clock, sealer, transport } = deps;
  const insecureHosts = (deps.insecureHosts ?? []).map((h) => h.toLowerCase());
  const random = deps.random ?? Math.random;

  const audit = (tx: Tx, actor: Actor, action: string, id: string, after: object) =>
    writeAudit(
      tx,
      {
        actor: { type: actor.type, id: actor.id },
        action,
        aggregate: {
          type: action.startsWith('sellerapi.delivery') ? 'webhook_delivery' : 'webhook_endpoint',
          id,
        },
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  function checkedUrl(url: string): string {
    const checked = checkWebhookUrl(url, insecureHosts);
    if (!checked.ok) {
      throw new AppError('URL_REFUSED', 422, URL_REFUSALS[checked.reason], {
        reason: checked.reason,
      });
    }
    return checked.url.toString();
  }

  async function endpointOf(exec: Db | Tx, sellerOrgId: string, id: string, lock = false) {
    const query = exec
      .select()
      .from(sellerapiWebhookEndpoints)
      .where(
        and(
          eq(sellerapiWebhookEndpoints.id, id),
          eq(sellerapiWebhookEndpoints.sellerOrgId, sellerOrgId),
        ),
      );
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw notFound();
    return row;
  }

  async function deliveryOf(exec: Db | Tx, sellerOrgId: string, id: string, lock = false) {
    const query = exec
      .select()
      .from(sellerapiWebhookDeliveries)
      .where(
        and(
          eq(sellerapiWebhookDeliveries.id, id),
          eq(sellerapiWebhookDeliveries.sellerOrgId, sellerOrgId),
        ),
      );
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw notFound('delivery');
    return row;
  }

  /** The secrets a delivery is signed with now: the current, and the previous in its overlap. */
  function secretsOf(endpoint: WebhookEndpoint, now: Date): string[] {
    const current = sealer.open(endpoint.secretSealed);
    const previous =
      endpoint.previousSecretSealed &&
      endpoint.previousSecretUntil &&
      endpoint.previousSecretUntil > now
        ? [sealer.open(endpoint.previousSecretSealed)]
        : [];
    return [current, ...previous];
  }

  /** One attempt of one delivery, logged; the delivery moves on (§3). */
  async function attempt(delivery: WebhookDelivery): Promise<void> {
    const [endpoint] = await db
      .select()
      .from(sellerapiWebhookEndpoints)
      .where(eq(sellerapiWebhookEndpoints.id, delivery.endpointId));
    const now = clock.now();
    if (!endpoint || endpoint.status !== 'active') {
      // §3: an endpoint disabled while deliveries waited dead-letters them; no request is made.
      await db
        .update(sellerapiWebhookDeliveries)
        .set({ status: 'dead', deadAt: now, lastError: 'endpoint_disabled' })
        .where(
          and(
            eq(sellerapiWebhookDeliveries.id, delivery.id),
            eq(sellerapiWebhookDeliveries.status, 'pending'),
          ),
        );
      return;
    }
    // The shared attempt (delivery.ts): W1 checked again, signed (W2), sent pinned.
    const { statusCode, snippet, error, durationMs } = await attemptDelivery({
      url: endpoint.url,
      secrets: secretsOf(endpoint, now),
      body: JSON.stringify(delivery.payload),
      id: delivery.eventId,
      type: delivery.type,
      now,
      transport,
      insecureHosts,
    });
    const at = clock.now();
    const attempts = delivery.attempts + 1;
    await db.transaction(async (tx) => {
      await tx.insert(sellerapiWebhookAttempts).values({
        deliveryId: delivery.id,
        attempt: attempts,
        at,
        statusCode,
        durationMs,
        error,
        responseSnippet: snippet,
      });
      const next =
        error === null
          ? { status: 'delivered' as const, deliveredAt: at }
          : afterFailure(attempts, at, random);
      await tx
        .update(sellerapiWebhookDeliveries)
        .set({
          attempts,
          lastAttemptAt: at,
          lastStatusCode: statusCode,
          lastError: error,
          ...(next.status === 'delivered'
            ? { status: 'delivered', deliveredAt: next.deliveredAt }
            : next.status === 'dead'
              ? { status: 'dead', deadAt: at }
              : { status: 'pending', nextAttemptAt: next.nextAttemptAt }),
        })
        .where(
          and(
            eq(sellerapiWebhookDeliveries.id, delivery.id),
            eq(sellerapiWebhookDeliveries.status, 'pending'),
          ),
        );
    });
  }

  return {
    endpoints: {
      list: (sellerOrgId: string) =>
        db
          .select()
          .from(sellerapiWebhookEndpoints)
          .where(eq(sellerapiWebhookEndpoints.sellerOrgId, sellerOrgId))
          .orderBy(asc(sellerapiWebhookEndpoints.createdAt)),

      get: (sellerOrgId: string, id: string) => endpointOf(db, sellerOrgId, id),

      /** The latest delivery of each endpoint, for the list. */
      async lastDeliveries(endpointIds: readonly string[]) {
        if (endpointIds.length === 0) return new Map<string, WebhookDelivery>();
        const rows = await db
          .selectDistinctOn([sellerapiWebhookDeliveries.endpointId])
          .from(sellerapiWebhookDeliveries)
          .where(inArray(sellerapiWebhookDeliveries.endpointId, [...endpointIds]))
          .orderBy(
            sellerapiWebhookDeliveries.endpointId,
            desc(sellerapiWebhookDeliveries.createdAt),
          );
        return new Map(rows.map((r) => [r.endpointId, r]));
      },

      /** W1 at save; the secret is answered this once. */
      async create(
        sellerOrgId: string,
        input: {
          url: string;
          events: readonly WebhookType[];
          description?: string | null | undefined;
        },
        actor: Actor,
      ): Promise<{ endpoint: WebhookEndpoint; secret: string }> {
        const url = checkedUrl(input.url);
        const secret = newWebhookSecret();
        return db.transaction(async (tx) => {
          // One create at a time per seller, so two at once cannot both pass the cap.
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${`sellerapi-webhooks:${sellerOrgId}`}, 0))`,
          );
          const [{ count } = { count: 0 }] = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(sellerapiWebhookEndpoints)
            .where(eq(sellerapiWebhookEndpoints.sellerOrgId, sellerOrgId));
          if (count >= MAX_ENDPOINTS) {
            throw new AppError(
              'TOO_MANY_ENDPOINTS',
              409,
              `A business has at most ${MAX_ENDPOINTS} webhook endpoints.`,
            );
          }
          const now = clock.now();
          const [endpoint] = await tx
            .insert(sellerapiWebhookEndpoints)
            .values({
              id: newId('whe'),
              sellerOrgId,
              url,
              description: input.description ?? null,
              events: [...new Set(input.events)],
              secretSealed: sealer.seal(secret),
              status: 'active',
              createdBy: actor.id,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          await audit(tx, actor, 'sellerapi.webhook.created', endpoint!.id, {
            sellerOrgId,
            url,
            events: endpoint!.events,
          });
          return { endpoint: endpoint!, secret };
        });
      },

      async update(
        sellerOrgId: string,
        id: string,
        input: {
          url?: string | undefined;
          events?: readonly WebhookType[] | undefined;
          description?: string | null | undefined;
          status?: 'active' | 'disabled' | undefined;
        },
        actor: Actor,
      ): Promise<WebhookEndpoint> {
        const url = input.url === undefined ? undefined : checkedUrl(input.url);
        return db.transaction(async (tx) => {
          await endpointOf(tx, sellerOrgId, id, true);
          const [row] = await tx
            .update(sellerapiWebhookEndpoints)
            .set({
              ...(url !== undefined ? { url } : {}),
              ...(input.events ? { events: [...new Set(input.events)] } : {}),
              ...(input.description !== undefined ? { description: input.description } : {}),
              ...(input.status ? { status: input.status } : {}),
              updatedAt: clock.now(),
            })
            .where(eq(sellerapiWebhookEndpoints.id, id))
            .returning();
          await audit(tx, actor, 'sellerapi.webhook.updated', id, {
            url: row!.url,
            events: row!.events,
            status: row!.status,
          });
          return row!;
        });
      },

      /** W2: a new secret, once; the previous is signed with too for 24 hours. */
      async rotateSecret(
        sellerOrgId: string,
        id: string,
        actor: Actor,
      ): Promise<{ endpoint: WebhookEndpoint; secret: string }> {
        const secret = newWebhookSecret();
        return db.transaction(async (tx) => {
          const current = await endpointOf(tx, sellerOrgId, id, true);
          const now = clock.now();
          const until = new Date(now.getTime() + SECRET_OVERLAP_MS);
          const [row] = await tx
            .update(sellerapiWebhookEndpoints)
            .set({
              secretSealed: sealer.seal(secret),
              previousSecretSealed: current.secretSealed,
              previousSecretUntil: until,
              updatedAt: now,
            })
            .where(eq(sellerapiWebhookEndpoints.id, id))
            .returning();
          await audit(tx, actor, 'sellerapi.webhook.secret_rotated', id, {
            previousUntil: until.toISOString(),
          });
          return { endpoint: row!, secret };
        });
      },

      async remove(sellerOrgId: string, id: string, actor: Actor): Promise<void> {
        await db.transaction(async (tx) => {
          const current = await endpointOf(tx, sellerOrgId, id, true);
          await tx.delete(sellerapiWebhookEndpoints).where(eq(sellerapiWebhookEndpoints.id, id));
          await audit(tx, actor, 'sellerapi.webhook.deleted', id, { url: current.url });
        });
      },

      /** A `ping` for the next run of the sender. */
      async test(sellerOrgId: string, id: string, actor: Actor): Promise<WebhookDelivery> {
        return db.transaction(async (tx) => {
          const endpoint = await endpointOf(tx, sellerOrgId, id);
          if (endpoint.status !== 'active') {
            throw new AppError('ENDPOINT_DISABLED', 409, 'Turn this endpoint on first.');
          }
          const now = clock.now();
          const eventId = newId('evt');
          const [delivery] = await tx
            .insert(sellerapiWebhookDeliveries)
            .values({
              id: newId('whd'),
              endpointId: id,
              sellerOrgId,
              eventId,
              type: 'ping',
              payload: webhookBody({
                eventId,
                type: 'ping',
                createdAt: now,
                data: { endpointId: id },
              }),
              status: 'pending',
              attempts: 0,
              nextAttemptAt: now,
              createdAt: now,
            })
            .returning();
          await audit(tx, actor, 'sellerapi.webhook.tested', id, { deliveryId: delivery!.id });
          return delivery!;
        });
      },
    },

    deliveries: {
      /** The latest 100; `dead` is the dead-letter list (W4). */
      list: (
        sellerOrgId: string,
        filter: { endpointId?: string | undefined; status?: DeliveryStatus | undefined },
      ) =>
        db
          .select()
          .from(sellerapiWebhookDeliveries)
          .where(
            and(
              eq(sellerapiWebhookDeliveries.sellerOrgId, sellerOrgId),
              filter.endpointId
                ? eq(sellerapiWebhookDeliveries.endpointId, filter.endpointId)
                : undefined,
              filter.status ? eq(sellerapiWebhookDeliveries.status, filter.status) : undefined,
            ),
          )
          .orderBy(desc(sellerapiWebhookDeliveries.createdAt), desc(sellerapiWebhookDeliveries.id))
          .limit(100),

      /** A delivery with its log. */
      async get(sellerOrgId: string, id: string) {
        const delivery = await deliveryOf(db, sellerOrgId, id);
        const attempts = await db
          .select()
          .from(sellerapiWebhookAttempts)
          .where(eq(sellerapiWebhookAttempts.deliveryId, id))
          .orderBy(asc(sellerapiWebhookAttempts.attempt), asc(sellerapiWebhookAttempts.at));
        return { delivery, attempts };
      },

      /** §3: a dead or delivered delivery goes again with its event's id (W4). */
      async replay(sellerOrgId: string, id: string, actor: Actor): Promise<WebhookDelivery> {
        return db.transaction(async (tx) => {
          const delivery = await deliveryOf(tx, sellerOrgId, id, true);
          if (delivery.status === 'pending') {
            throw new AppError('INVALID_TRANSITION', 409, 'This delivery is still being tried.');
          }
          const endpoint = await endpointOf(tx, sellerOrgId, delivery.endpointId);
          if (endpoint.status !== 'active') {
            throw new AppError('ENDPOINT_DISABLED', 409, 'Turn its endpoint on first.');
          }
          const [row] = await tx
            .update(sellerapiWebhookDeliveries)
            .set({
              status: 'pending',
              attempts: 0,
              nextAttemptAt: clock.now(),
              deliveredAt: null,
              deadAt: null,
              replays: delivery.replays + 1,
            })
            .where(eq(sellerapiWebhookDeliveries.id, id))
            .returning();
          await audit(tx, actor, 'sellerapi.delivery.replayed', id, {
            from: delivery.status,
            eventId: delivery.eventId,
          });
          return row!;
        });
      },
    },

    /**
     * §5.1, in the consumer's transaction: one delivery per active endpoint of the seller that
     * subscribed to the type; the unique (endpoint, event) makes a second pass a no-op (W3).
     */
    async handleEvent(event: KnownEvent, tx: Tx): Promise<number> {
      const hook = webhookFromEvent(
        event as unknown as { type: string; data: Record<string, unknown> },
      );
      if (!hook) return 0;
      const endpoints = (
        await tx
          .select()
          .from(sellerapiWebhookEndpoints)
          .where(
            and(
              eq(sellerapiWebhookEndpoints.sellerOrgId, hook.sellerOrgId),
              eq(sellerapiWebhookEndpoints.status, 'active'),
            ),
          )
      ).filter((e) => e.events.includes(hook.type));
      if (endpoints.length === 0) return 0;
      const now = clock.now();
      const payload = webhookBody({
        eventId: event.id,
        type: hook.type,
        createdAt: new Date(event.occurredAt),
        data: hook.data,
      });
      const inserted = await tx
        .insert(sellerapiWebhookDeliveries)
        .values(
          endpoints.map((e) => ({
            id: newId('whd'),
            endpointId: e.id,
            sellerOrgId: hook.sellerOrgId,
            eventId: event.id,
            type: hook.type,
            payload,
            status: 'pending' as const,
            attempts: 0,
            nextAttemptAt: now,
            createdAt: now,
          })),
        )
        .onConflictDoNothing()
        .returning({ id: sellerapiWebhookDeliveries.id });
      return inserted.length;
    },

    /**
     * The sender (§5.3): up to 20 due deliveries, leased for two minutes so no other instance
     * takes them, sent five at a time. Returns how many were tried.
     */
    async sendDue(): Promise<number> {
      const now = clock.now();
      const claimed = await db.transaction(async (tx) => {
        const due = await tx
          .select()
          .from(sellerapiWebhookDeliveries)
          .where(
            and(
              eq(sellerapiWebhookDeliveries.status, 'pending'),
              lte(sellerapiWebhookDeliveries.nextAttemptAt, now),
            ),
          )
          .orderBy(asc(sellerapiWebhookDeliveries.nextAttemptAt))
          .limit(BATCH)
          .for('update', { skipLocked: true });
        if (due.length > 0) {
          await tx
            .update(sellerapiWebhookDeliveries)
            .set({ nextAttemptAt: new Date(now.getTime() + LEASE_MS) })
            .where(
              inArray(
                sellerapiWebhookDeliveries.id,
                due.map((d) => d.id),
              ),
            );
        }
        return due;
      });
      for (let i = 0; i < claimed.length; i += PARALLEL) {
        await Promise.all(claimed.slice(i, i + PARALLEL).map((d) => attempt(d)));
      }
      return claimed.length;
    },

    /** Q6: delivered and dead deliveries older than 30 days go, with their log. */
    async sweep(): Promise<number> {
      const before = new Date(clock.now().getTime() - RETENTION_MS);
      const gone = await db
        .delete(sellerapiWebhookDeliveries)
        .where(
          and(
            inArray(sellerapiWebhookDeliveries.status, ['delivered', 'dead']),
            sql`coalesce(${sellerapiWebhookDeliveries.lastAttemptAt}, ${sellerapiWebhookDeliveries.createdAt}) < ${before}`,
          ),
        )
        .returning({ id: sellerapiWebhookDeliveries.id });
      return gone.length;
    },
  };
}

export type Webhooks = ReturnType<typeof createWebhooks>;
