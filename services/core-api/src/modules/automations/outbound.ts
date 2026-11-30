// Automations' calls outside core-api (docs/design/adaptability.md §6.3; seller-api.md W1–W4):
// webhooks to `webhook_endpoint` items through the seller API's delivery engine (signed, SSRF
// checked and pinned, retried with backoff, then dead-lettered), and notifications through Comms.
// Each call is its own row, so a dead one never holds the run's other actions. Also endpoints'
// sealed secrets (shown once, the previous kept 24 hours) and the 30-day retention.
import { writeAudit, type Sealer } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, inArray, lt, lte, sql } from 'drizzle-orm';
import type { CustomiseReader } from '../customise';
import type { SettingsReader } from '../settings';
import { ENDPOINT_KEY, WEBHOOK_ENDPOINT } from './kinds';
import type { AutomationNotifier, NotifyTarget } from './ports';
import {
  automationDeliveries,
  automationRuns,
  automationWebhookSecrets,
  type AutomationDelivery,
  type CallStatus,
} from './schema';
import { hostAllowed, WEBHOOK_ALLOWED_HOSTS } from './settings';
import { attemptDelivery } from './webhook-delivery';
import { afterFailure, newWebhookSecret, webhookBody } from './webhook-signing';
import type { WebhookTransport } from './webhook-transport';

/** Run logs and finished calls are kept this long (§6.3). */
export const RETENTION_MS = 30 * 24 * 3_600_000;
/** A rotated secret still signs for this long (W2). */
export const SECRET_OVERLAP_MS = 24 * 3_600_000;
const BATCH = 20;
const PARALLEL = 5;
const LEASE_MS = 2 * 60_000;

/** Failures no retry mends: the call is dead at once. */
export const PERMANENT_ERRORS: ReadonlySet<string> = new Set([
  'refused_address',
  'host_not_allowed',
  'invalid_url',
  'endpoint_not_in_force',
  'no_secret',
]);

export interface OutboundDeps {
  db: Db;
  clock: Clock;
  reader: Pick<CustomiseReader, 'at'>;
  settings: SettingsReader;
  sealer: Sealer;
  transport: WebhookTransport;
  notifier?: AutomationNotifier | undefined;
  insecureHosts?: readonly string[] | undefined;
  random?: (() => number) | undefined;
  logger?: Logger | false | undefined;
}

export interface StaffActor {
  id: string;
  requestId?: string | undefined;
}

const notFound = () => new AppError('NOT_FOUND', 404, 'No such call.');

/** What a test call met: delivered (2xx), or the receiver's status and the failure's code. */
export interface TestSendOutcome {
  delivered: boolean;
  statusCode: number | null;
  error: string | null;
  durationMs: number;
}

export function createOutbound(deps: OutboundDeps) {
  const { db, clock, reader, settings, sealer, transport } = deps;
  const random = deps.random ?? Math.random;
  const insecureHosts = (deps.insecureHosts ?? []).map((h) => h.toLowerCase());

  const audit = (
    exec: Tx,
    actor: StaffActor,
    action: string,
    aggregate: { type: string; id: string },
    after: object,
  ) =>
    writeAudit(
      exec,
      {
        actor: { type: 'staff', id: actor.id },
        action,
        aggregate,
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  /** The secrets an endpoint signs with now, or null when it has none yet. */
  async function secretsOf(endpointKey: string, now: Date): Promise<string[] | null> {
    const [row] = await db
      .select()
      .from(automationWebhookSecrets)
      .where(eq(automationWebhookSecrets.endpointKey, endpointKey));
    if (!row) return null;
    const previous =
      row.previousSecretSealed && row.previousSecretUntil && row.previousSecretUntil > now
        ? [sealer.open(row.previousSecretSealed)]
        : [];
    return [sealer.open(row.secretSealed), ...previous];
  }

  /** One signed attempt to a URL, W1 and the allow-list checked at send. */
  function attemptTo(
    url: string,
    secrets: readonly string[],
    payload: Record<string, unknown>,
    id: string,
    now: Date,
  ) {
    const allowed = settings.at(WEBHOOK_ALLOWED_HOSTS);
    return attemptDelivery({
      url,
      secrets,
      body: JSON.stringify(payload),
      id,
      type: String(payload.type ?? 'automation'),
      now,
      transport,
      insecureHosts,
      hostAllowed: (host) => hostAllowed(allowed, host),
    });
  }

  /** A webhook's attempt: the endpoint in force now, its secret, the allow-list, W1 at send. */
  async function sendWebhook(call: AutomationDelivery, now: Date) {
    const endpoint = reader.at(WEBHOOK_ENDPOINT, call.target);
    if (!endpoint) return { error: 'endpoint_not_in_force', statusCode: null };
    const secrets = await secretsOf(call.target, now);
    if (!secrets) return { error: 'no_secret', statusCode: null };
    const outcome = await attemptTo(endpoint.body.url, secrets, call.payload, call.id, now);
    return { error: outcome.error, statusCode: outcome.statusCode };
  }

  /** A notification's attempt through Comms; each target deduped, so a retry never sends twice. */
  async function sendNotice(call: AutomationDelivery) {
    if (!deps.notifier) return { error: 'comms_unavailable', statusCode: null };
    const payload = call.payload as {
      templateKey: string;
      targets: NotifyTarget[];
      variables: Record<string, unknown>;
    };
    try {
      await deps.notifier.send({
        templateKey: payload.templateKey,
        targets: payload.targets,
        variables: payload.variables,
        dedupePrefix: call.id,
      });
      return { error: null, statusCode: null };
    } catch (err) {
      if (deps.logger) deps.logger.warn({ err, call: call.id }, 'automation notification failed');
      return { error: 'comms_failed', statusCode: null };
    }
  }

  /**
   * The call's send; never throws, so a poison call (a secret that will not open, a broken
   * definition) is retried and dead-lettered like any failure instead of holding its lease
   * forever and stopping the rest of the batch.
   */
  async function send(call: AutomationDelivery, now: Date) {
    try {
      return call.kind === 'webhook' ? await sendWebhook(call, now) : await sendNotice(call);
    } catch (err) {
      if (deps.logger) deps.logger.error({ err, call: call.id }, 'automation call failed');
      return { error: 'internal_error', statusCode: null };
    }
  }

  async function attempt(call: AutomationDelivery): Promise<void> {
    const now = clock.now();
    const { error, statusCode } = await send(call, now);
    const at = clock.now();
    const attempts = call.attempts + 1;
    const next =
      error === null
        ? ({ status: 'delivered' } as const)
        : PERMANENT_ERRORS.has(error)
          ? ({ status: 'dead' } as const)
          : afterFailure(attempts, at, random);
    await db
      .update(automationDeliveries)
      .set({
        attempts,
        lastAttemptAt: at,
        lastStatusCode: statusCode,
        lastError: error,
        ...(next.status === 'delivered'
          ? { status: 'delivered', deliveredAt: at }
          : next.status === 'dead'
            ? { status: 'dead', deadAt: at }
            : { status: 'pending', nextAttemptAt: next.nextAttemptAt }),
      })
      .where(and(eq(automationDeliveries.id, call.id), eq(automationDeliveries.status, 'pending')));
  }

  return {
    /** The sender: up to 20 due calls, leased so no other instance takes them, five at a time. */
    async sendDue(): Promise<number> {
      const now = clock.now();
      const claimed = await db.transaction(async (tx) => {
        const due = await tx
          .select()
          .from(automationDeliveries)
          .where(
            and(
              eq(automationDeliveries.status, 'pending'),
              lte(automationDeliveries.nextAttemptAt, now),
            ),
          )
          .orderBy(asc(automationDeliveries.nextAttemptAt))
          .limit(BATCH)
          .for('update', { skipLocked: true });
        if (due.length > 0) {
          await tx
            .update(automationDeliveries)
            .set({ nextAttemptAt: new Date(now.getTime() + LEASE_MS) })
            .where(
              inArray(
                automationDeliveries.id,
                due.map((d) => d.id),
              ),
            );
        }
        return due;
      });
      // One call's failed bookkeeping never stops the others: it is tried again after its lease.
      for (let i = 0; i < claimed.length; i += PARALLEL) {
        const settled = await Promise.allSettled(
          claimed.slice(i, i + PARALLEL).map((c) => attempt(c)),
        );
        for (const s of settled) {
          if (s.status === 'rejected' && deps.logger) {
            deps.logger.error({ err: s.reason }, 'automation call not recorded');
          }
        }
      }
      return claimed.length;
    },

    /** The latest 100 calls; `dead` is the dead-letter list; `endpoint`, one endpoint's log. */
    list: (filter: {
      status?: CallStatus | undefined;
      ruleKey?: string | undefined;
      endpoint?: string | undefined;
    }) =>
      db
        .select()
        .from(automationDeliveries)
        .where(
          and(
            filter.status ? eq(automationDeliveries.status, filter.status) : undefined,
            filter.ruleKey ? eq(automationDeliveries.ruleKey, filter.ruleKey) : undefined,
            filter.endpoint
              ? and(
                  eq(automationDeliveries.kind, 'webhook'),
                  eq(automationDeliveries.target, filter.endpoint),
                )
              : undefined,
          ),
        )
        .orderBy(desc(automationDeliveries.createdAt), desc(automationDeliveries.id))
        .limit(100),

    /** A dead or delivered call goes again, with its own id (receivers drop repeats). */
    async replay(id: string, actor: StaffActor): Promise<AutomationDelivery> {
      return db.transaction(async (tx) => {
        const [call] = await tx
          .select()
          .from(automationDeliveries)
          .where(eq(automationDeliveries.id, id))
          .for('update');
        if (!call) throw notFound();
        if (call.status === 'pending') {
          throw new AppError('INVALID_TRANSITION', 409, 'This call is still being tried.');
        }
        const [row] = await tx
          .update(automationDeliveries)
          .set({
            status: 'pending',
            attempts: 0,
            nextAttemptAt: clock.now(),
            deliveredAt: null,
            deadAt: null,
            replays: call.replays + 1,
          })
          .where(eq(automationDeliveries.id, id))
          .returning();
        await audit(
          tx,
          actor,
          'automations.call.replayed',
          { type: 'automation_call', id },
          {
            from: call.status,
            kind: call.kind,
            target: call.target,
          },
        );
        return row!;
      });
    },

    /**
     * W2: a new secret for an endpoint's key, answered this once; the previous one still signs
     * for 24 hours. The endpoint item may still be a draft (its secret is set before activation).
     */
    async rotateSecret(endpointKey: string, actor: StaffActor): Promise<{ secret: string }> {
      if (!ENDPOINT_KEY.test(endpointKey)) {
        throw new AppError('NOT_FOUND', 404, 'No such webhook endpoint.');
      }
      const secret = newWebhookSecret();
      const now = clock.now();
      await db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(automationWebhookSecrets)
          .where(eq(automationWebhookSecrets.endpointKey, endpointKey))
          .for('update');
        const values = {
          secretSealed: sealer.seal(secret),
          previousSecretSealed: current?.secretSealed ?? null,
          previousSecretUntil: current ? new Date(now.getTime() + SECRET_OVERLAP_MS) : null,
          rotatedBy: actor.id,
          rotatedAt: now,
        };
        await tx
          .insert(automationWebhookSecrets)
          .values({ endpointKey, ...values })
          .onConflictDoUpdate({ target: automationWebhookSecrets.endpointKey, set: values });
        await audit(
          tx,
          actor,
          current ? 'automations.webhook.secret_rotated' : 'automations.webhook.secret_set',
          { type: 'webhook_endpoint', id: endpointKey },
          { previousUntil: values.previousSecretUntil?.toISOString() ?? null },
        );
      });
      return { secret };
    },

    /**
     * A signed `automation.test` call to an endpoint in force, now and outside the queue (R3-29):
     * what the receiver answered. Never retried or logged as a call; audited.
     */
    async testSend(endpointKey: string, actor: StaffActor): Promise<TestSendOutcome> {
      const endpoint = ENDPOINT_KEY.test(endpointKey)
        ? reader.at(WEBHOOK_ENDPOINT, endpointKey)
        : null;
      if (!endpoint) {
        throw new AppError(
          'ENDPOINT_NOT_IN_FORCE',
          409,
          'This endpoint is not in force: activate it before testing it.',
        );
      }
      const now = clock.now();
      const secrets = await secretsOf(endpointKey, now);
      if (!secrets) {
        throw new AppError('WEBHOOK_NO_SECRET', 409, 'Set this endpoint’s signing secret first.');
      }
      const id = newId('evt');
      const payload = webhookBody({
        eventId: id,
        type: 'automation.test',
        createdAt: now,
        data: { endpoint: endpointKey, test: true },
      });
      const outcome = await attemptTo(endpoint.body.url, secrets, payload, id, now);
      await db.transaction((tx) =>
        audit(
          tx,
          actor,
          'automations.webhook.tested',
          { type: 'webhook_endpoint', id: endpointKey },
          { statusCode: outcome.statusCode, error: outcome.error },
        ),
      );
      return {
        delivered: outcome.error === null,
        statusCode: outcome.statusCode,
        error: outcome.error,
        durationMs: outcome.durationMs,
      };
    },

    /** Whether an endpoint has a secret (the console says when it has none). */
    async hasSecret(endpointKey: string): Promise<boolean> {
      const [row] = await db
        .select({ key: automationWebhookSecrets.endpointKey })
        .from(automationWebhookSecrets)
        .where(eq(automationWebhookSecrets.endpointKey, endpointKey));
      return Boolean(row);
    },

    /** §6.3: runs older than 30 days go, with their calls; finished calls likewise. */
    async sweep(): Promise<number> {
      const before = new Date(clock.now().getTime() - RETENTION_MS);
      const calls = await db
        .delete(automationDeliveries)
        .where(
          and(
            inArray(automationDeliveries.status, ['delivered', 'dead']),
            sql`coalesce(${automationDeliveries.lastAttemptAt}, ${automationDeliveries.createdAt}) < ${before}`,
          ),
        )
        .returning({ id: automationDeliveries.id });
      // A run whose call is still being tried stays until the call ends.
      const runs = await db
        .delete(automationRuns)
        .where(
          and(
            lt(automationRuns.createdAt, before),
            sql`not exists (select 1 from ${automationDeliveries} where ${automationDeliveries.runId} = ${automationRuns.id} and ${automationDeliveries.status} = 'pending')`,
          ),
        )
        .returning({ id: automationRuns.id });
      return calls.length + runs.length;
    },
  };
}

export type Outbound = ReturnType<typeof createOutbound>;
