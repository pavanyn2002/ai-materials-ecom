// Provider instances in core-api (docs/design/adaptability.md §8, D-ADAPT-14): the test connection
// (core-api's kinds here, other services' through their internal route), the activation guard
// (a passed test of that revision within 24 hours), and the running instances: built from the
// items in force with their secrets read by name, so modules send new work to the active instance
// and keep in-flight work on the one that started it.
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import {
  createProviderInstances,
  INSTANCE_KEY,
  PROVIDER_KINDS,
  ProviderInstanceBody,
  TEST_FAILURE_TEXT,
  TEST_FAILURES,
  testInstance,
  type AdapterRegistry,
  type DeployEnv,
  type InstanceSpec,
  type ProviderService,
  type ProviderSet,
  type SecretsPort,
  type TestFailure,
  type TestResult,
} from '@platform/kernel/providers';
import type { Db } from '@platform/outbox';
import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import {
  canonicalJson,
  configItems,
  type ActivationGuard,
  type ConfigItem,
  type Customise,
  type ItemActor,
} from '../customise';
import { PROVIDER_INSTANCE_KIND, type ProviderInstanceKind } from './kind';
import { providerTests, type ProviderTest } from './schema';

/** §8: a test counts for activation this long. */
export const TEST_FRESH_MS = 24 * 3_600_000;
/** How often the running instances look at the register (as its cache, C9). */
export const PROVIDERS_REFRESH_MS = 10_000;

/** The body without `active`, normalised, for comparing two revisions. */
const restOf = (body: unknown): string | null => {
  const parsed = ProviderInstanceBody.safeParse(body);
  if (!parsed.success) return null;
  const { active: _active, ...rest } = parsed.data;
  return canonicalJson(rest);
};

/**
 * A revision that only stops new work (`active` true → false, nothing else changed) against the
 * one in force: always safe, and what a broken provider needs at once, so no test is asked.
 */
export function onlyStopsNewWork(draft: unknown, inForce: unknown): boolean {
  const before = ProviderInstanceBody.safeParse(inForce);
  const after = ProviderInstanceBody.safeParse(draft);
  if (!before.success || !after.success) return false;
  if (!before.data.active || after.data.active) return false;
  const rest = restOf(draft);
  return rest !== null && rest === restOf(inForce);
}

/**
 * §8: activation needs a passed test of that revision within 24 hours, and its latest test must
 * be that pass: a later failure (a credential revoked since) refuses it until it passes again. A
 * revision that only stops the instance's new work needs none (two people still decide it).
 */
export function providerTestGuard(): ActivationGuard {
  return {
    kind: PROVIDER_INSTANCE_KIND,
    async check(tx, row, now) {
      const [inForce]: Pick<ConfigItem, 'body'>[] = await tx
        .select({ body: configItems.body })
        .from(configItems)
        .where(
          and(
            eq(configItems.kind, row.kind),
            eq(configItems.key, row.key),
            eq(configItems.status, 'active'),
          ),
        )
        .limit(1);
      if (inForce && onlyStopsNewWork(row.body, inForce.body)) return;
      const [latest] = await tx
        .select({ ok: providerTests.ok })
        .from(providerTests)
        .where(
          and(
            eq(providerTests.itemId, row.id),
            gte(providerTests.testedAt, new Date(now.getTime() - TEST_FRESH_MS)),
          ),
        )
        .orderBy(desc(providerTests.testedAt), desc(providerTests.id))
        .limit(1);
      if (!latest?.ok) {
        throw new AppError(
          'PROVIDER_TEST_REQUIRED',
          409,
          'Test this provider instance, and see it pass, within 24 hours before activating it.',
        );
      }
    },
  };
}

/** Another service's test of an instance of its kind (`POST /internal/providers/test`). */
export type RemoteTester = (service: ProviderService, spec: InstanceSpec) => Promise<TestResult>;

/** What the console sees of a test: never a secret or the provider's answer. */
export interface TestOutcome {
  itemId: string;
  revision: number;
  ok: boolean;
  reason: TestFailure | null;
  message: string | null;
  testedAt: Date;
}

const outcomeOf = (row: ProviderTest): TestOutcome => ({
  itemId: row.itemId,
  revision: row.revision,
  ok: row.ok,
  reason: row.reason,
  message: row.reason ? TEST_FAILURE_TEXT[row.reason] : null,
  testedAt: row.testedAt,
});

/** A remote answer is trusted only for its shape: ok, or a reason from the list. */
const safeRemote = (result: TestResult): TestResult =>
  result.ok || (TEST_FAILURES as readonly string[]).includes(result.reason)
    ? result
    : { ok: false, reason: 'failed' };

export function createProviderTests(deps: {
  db: Db;
  clock: Clock;
  customise: Pick<Customise, 'item'>;
  adapters: AdapterRegistry;
  secrets: SecretsPort;
  env: DeployEnv;
  production: boolean;
  remote?: RemoteTester | undefined;
  timeoutMs?: number | undefined;
}) {
  const { db, clock } = deps;

  async function run(spec: InstanceSpec): Promise<TestResult> {
    const service = PROVIDER_KINDS[spec.kind as keyof typeof PROVIDER_KINDS];
    if (service === 'core-api') {
      return testInstance(deps.adapters, spec, {
        secrets: deps.secrets,
        env: deps.env,
        production: deps.production,
        clock,
        timeoutMs: deps.timeoutMs,
      });
    }
    if (!deps.remote) return { ok: false, reason: 'unreachable' };
    try {
      return safeRemote(await deps.remote(service, spec));
    } catch {
      return { ok: false, reason: 'unreachable' };
    }
  }

  return {
    /**
     * §8: the adapter's test with the secrets read now, for a draft or an instance in force (a
     * rotated secret is re-tested). Stored and audited: the result only.
     */
    async test(itemId: string, actor: ItemActor): Promise<TestOutcome> {
      const row = await deps.customise.item(itemId);
      if (row.kind !== PROVIDER_INSTANCE_KIND) {
        throw new AppError('NOT_FOUND', 404, 'No such provider instance.');
      }
      if (row.status !== 'draft' && row.status !== 'active') {
        throw new AppError(
          'INVALID_TRANSITION',
          409,
          'Only a draft or an instance in force is tested.',
        );
      }
      const body = ProviderInstanceBody.safeParse(row.body);
      const result: TestResult = body.success
        ? await run({ ...body.data, name: INSTANCE_KEY.exec(row.key)?.[2] })
        : { ok: false, reason: 'config_invalid' };
      const now = clock.now();
      const reason = result.ok ? null : result.reason;
      const adapter = body.success ? body.data.adapter : 'unknown';
      return db.transaction(async (tx) => {
        const [saved] = await tx
          .insert(providerTests)
          .values({
            id: newId('pvt'),
            itemId: row.id,
            key: row.key,
            revision: row.revision,
            adapter,
            ok: result.ok,
            reason,
            testedBy: actor.id,
            testedAt: now,
          })
          .returning();
        await writeAudit(
          tx,
          {
            actor: { type: 'staff', id: actor.id },
            action: 'providers.instance.tested',
            aggregate: { type: 'config_item', id: row.id },
            after: { key: row.key, revision: row.revision, adapter, ok: result.ok, reason },
            ...(actor.requestId ? { requestId: actor.requestId } : {}),
          },
          clock,
        );
        return outcomeOf(saved!);
      });
    },

    /** Each revision's latest test, for the console. */
    async latest(itemIds: readonly string[]): Promise<TestOutcome[]> {
      if (itemIds.length === 0) return [];
      const rows = await db
        .select()
        .from(providerTests)
        .where(inArray(providerTests.itemId, [...itemIds]))
        .orderBy(desc(providerTests.testedAt));
      const seen = new Set<string>();
      return rows.flatMap((row) => {
        if (seen.has(row.itemId)) return [];
        seen.add(row.itemId);
        return [outcomeOf(row)];
      });
    },
  };
}

export type ProviderTests = ReturnType<typeof createProviderTests>;

/**
 * core-api's running instances (§8): built from the `provider_instance` items in force, rebuilt
 * when the register or a secret changes, so new work takes the instance activated and in-flight
 * work keeps its own. With none in force each kind is the environment's provider, as before.
 */
export function createCoreProviders(deps: {
  customise: Pick<Customise, 'active'>;
  kind: ProviderInstanceKind;
  adapters: AdapterRegistry;
  secrets: SecretsPort;
  clock: Clock;
  env: DeployEnv;
  production: boolean;
  logger?: Logger | false | undefined;
}) {
  const instances = createProviderInstances({
    adapters: deps.adapters,
    secrets: deps.secrets,
    clock: deps.clock,
    production: deps.production,
    env: deps.env,
    // The key and the reason only: never a setting or a secret.
    onProblem: (key, problem) => {
      if (deps.logger) deps.logger.warn({ key, problem }, 'provider instance not ready');
    },
  });
  let timer: ReturnType<typeof setInterval> | undefined;

  const items = () =>
    deps.customise.active(deps.kind).map((item) => ({
      key: item.key,
      itemId: item.itemId,
      revision: item.revision,
      body: item.body,
    }));

  async function sync(): Promise<void> {
    try {
      await instances.sync(items());
    } catch (err) {
      if (deps.logger) deps.logger.error({ err }, 'provider instances sync failed');
    }
  }

  return {
    /** Builds the instances in force, then keeps them current. */
    async start(): Promise<void> {
      await sync();
      timer ??= setInterval(() => void sync(), PROVIDERS_REFRESH_MS);
      timer.unref?.();
    },
    stop(): void {
      if (timer) clearInterval(timer);
      timer = undefined;
    },
    /** Reads the register again now (after an activation here, and in tests). */
    sync,
    set: <P>(kind: string, fallback?: P, nameOf?: (provider: P) => string): ProviderSet<P> =>
      instances.set(kind, fallback, nameOf),
    states: () => instances.states(),
  };
}

export type CoreProviders = ReturnType<typeof createCoreProviders>;
