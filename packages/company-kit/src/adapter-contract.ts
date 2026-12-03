// The adapter contract (FE-10): the tests every provider adapter passes, whatever its kind, so a
// company adding one (adapter-starter/) proves it fits the seam before an instance is created in
// Ops. It runs the kernel's own `testInstance` with a fake secrets port, exactly as the console's
// test connection does, so what passes here passes there. Imported only by tests.
import { fixedClock, type Clock } from '@platform/kernel';
import {
  adapterProblems,
  createAdapterRegistry,
  SecretMissingError,
  secretProblems,
  TEST_FAILURES,
  testInstance,
  WEBHOOK_SECRET_KEY,
  type AnyAdapter,
  type DeployEnv,
  type SecretsPort,
  type TestResult,
} from '@platform/kernel/providers';
import { beforeEach, describe, expect, it } from 'vitest';

/** The environment the contract's secret names are under: any but development would do. */
export const CONTRACT_ENV: DeployEnv = 'staging';
/** The instance the contract tests; its secrets live under its name. */
export const CONTRACT_INSTANCE = 'contract-test';
/** Long enough for a slow stub, far shorter than the console's own limit. */
export const CONTRACT_TIMEOUT_MS = 5_000;
const CONTRACT_CLOCK: Clock = fixedClock(new Date('2026-01-01T00:00:00.000Z'));

/** What `describeAdapterContract` tests an adapter with. */
export interface AdapterContractOptions {
  adapter: AnyAdapter;
  /** A valid non-secret configuration, as an instance's `config` would hold it. */
  config: unknown;
  /** One value per key of the adapter's `secretNames` (none for a stand-in). */
  secrets?: Readonly<Record<string, string>> | undefined;
  /** The inbound webhooks' signing secret, for an adapter that takes webhooks. */
  webhookSecret?: string | undefined;
  /** A configuration the adapter must refuse (a bad URL, a missing field). */
  badConfig?: unknown;
  /** Secrets the provider refuses: the test must fail with a safe reason, not pass. */
  wrongSecrets?: Readonly<Record<string, string>> | undefined;
  /** Runs before each test, e.g. to stub `fetch` for an adapter that calls a provider. */
  prepare?: (() => void | Promise<void>) | undefined;
}

/** What one contract run changes from the options: the secret's keys, the environment, the port. */
export interface ContractRun {
  /** The keys the instance's secret holds (default: the secrets and the webhook secret). */
  secret?: Readonly<Record<string, string>> | undefined;
  config?: unknown;
  production?: boolean | undefined;
  /** A port to read secrets through instead of the fake one built from `secret`. */
  port?: SecretsPort | undefined;
}

/** The secret name an instance of a kind uses: `<env>/providers/<kind>/<instance>`. */
export function contractSecretRef(
  kind: string,
  instance: string = CONTRACT_INSTANCE,
  env: DeployEnv = CONTRACT_ENV,
): string {
  return `${env}/providers/${kind}/${instance}`;
}

/**
 * A secrets port over fixed values by secret name, as Secrets Manager answers: a name it does not
 * hold is missing. Each read gets its own copy, so an adapter cannot change what the next reads.
 */
export function fakeSecrets(
  byName: Readonly<Record<string, Readonly<Record<string, string>>>>,
): SecretsPort {
  return {
    async read(name) {
      const found = Object.hasOwn(byName, name) ? byName[name] : undefined;
      if (!found) throw new SecretMissingError(name);
      return { ...found };
    },
  };
}

/** The instance's secret: the adapter's keys and, when it takes webhooks, the webhook secret. */
export function contractSecret(options: AdapterContractOptions): Record<string, string> {
  return {
    ...options.secrets,
    ...(options.webhookSecret === undefined ? {} : { [WEBHOOK_SECRET_KEY]: options.webhookSecret }),
  };
}

/** The secret without one key, to show the adapter cannot be built without it. */
export const withoutKey = (
  secret: Readonly<Record<string, string>>,
  key: string,
): Record<string, string> =>
  Object.fromEntries(Object.entries(secret).filter(([name]) => name !== key));

/** The console's test connection for the options' instance, with a run's changes. */
export async function contractTest(
  options: AdapterContractOptions,
  run: ContractRun = {},
): Promise<TestResult> {
  const { adapter } = options;
  const secretRef = contractSecretRef(adapter.kind);
  const secrets = run.port ?? fakeSecrets({ [secretRef]: run.secret ?? contractSecret(options) });
  return testInstance(
    createAdapterRegistry([adapter]),
    {
      kind: adapter.kind,
      adapter: adapter.name,
      config: 'config' in run ? run.config : options.config,
      secretRef,
      name: CONTRACT_INSTANCE,
    },
    {
      secrets,
      env: CONTRACT_ENV,
      production: run.production ?? adapter.production,
      clock: CONTRACT_CLOCK,
      timeoutMs: CONTRACT_TIMEOUT_MS,
    },
  );
}

/** Whether a text holds any value of the secrets given (an error, an answer, a log line). */
export function leaksSecret(
  text: string,
  ...secrets: readonly Readonly<Record<string, string>>[]
): boolean {
  return secrets
    .flatMap((secret) => Object.values(secret))
    .some((value) => value.length > 0 && text.includes(value));
}

/** A failing answer names a reason from TEST_FAILURES and nothing else. */
function expectSafeFailure(
  result: TestResult,
  ...secrets: readonly Readonly<Record<string, string>>[]
): void {
  expect(result).toEqual({ ok: false, reason: expect.any(String) });
  expect(TEST_FAILURES).toContain((result as { reason?: unknown }).reason);
  expect(leaksSecret(JSON.stringify(result), ...secrets)).toBe(false);
}

/** What the adapter's own `test` throws, as text, or null when it passes. */
async function thrownBy(
  options: AdapterContractOptions,
  secrets: Readonly<Record<string, string>>,
): Promise<string | null> {
  const { adapter } = options;
  try {
    await adapter.test({
      config: adapter.configSchema.parse(options.config),
      secrets,
      webhookSecret: options.webhookSecret ?? null,
      clock: CONTRACT_CLOCK,
      signal: new AbortController().signal,
    });
    return null;
  } catch (error) {
    return error instanceof Error
      ? `${error.name} ${error.message} ${error.stack ?? ''}`
      : 'thrown';
  }
}

function describeRegistration(options: AdapterContractOptions): void {
  const { adapter } = options;
  it('registers on its own and has a label for the console', () => {
    expect(adapterProblems([adapter])).toEqual([]);
    expect(() => createAdapterRegistry([adapter])).not.toThrow();
    expect(adapter.label.trim()).not.toBe('');
  });

  it('takes a configuration that fits its schema and holds no secret', () => {
    expect(adapter.configSchema.safeParse(options.config).success).toBe(true);
    expect(secretProblems(options.config)).toEqual([]);
  });

  it.runIf(options.badConfig !== undefined)('refuses the bad configuration', async () => {
    await expect(contractTest(options, { config: options.badConfig })).resolves.toEqual({
      ok: false,
      reason: 'config_invalid',
    });
  });
}

function describeSecrets(options: AdapterContractOptions): void {
  const { adapter } = options;
  const secret = contractSecret(options);

  it('passes the test connection with its secrets', async () => {
    expect(Object.keys(options.secrets ?? {}).sort()).toEqual([...adapter.secretNames].sort());
    await expect(contractTest(options)).resolves.toEqual({ ok: true });
  });

  it('needs each secret it names: without any one the test answers secret_missing', async () => {
    for (const key of adapter.secretNames) {
      await expect(contractTest(options, { secret: withoutKey(secret, key) })).resolves.toEqual({
        ok: false,
        reason: 'secret_missing',
      });
    }
  });

  it.runIf(adapter.webhooks)('needs the webhook secret, as it takes webhooks', async () => {
    expect(options.webhookSecret).toBeDefined();
    await expect(
      contractTest(options, { secret: withoutKey(secret, WEBHOOK_SECRET_KEY) }),
    ).resolves.toEqual({ ok: false, reason: 'secret_missing' });
  });

  it('builds the provider the module calls from the same context', () => {
    const provider = adapter.create({
      config: adapter.configSchema.parse(options.config),
      secrets: options.secrets ?? {},
      webhookSecret: options.webhookSecret ?? null,
      clock: CONTRACT_CLOCK,
    });
    expect(provider).toBeTypeOf('object');
    expect(provider).not.toBeNull();
  });
}

function describeProduction(options: AdapterContractOptions): void {
  const { adapter } = options;
  it.runIf(!adapter.production)('is refused in production, as a stand-in', async () => {
    await expect(contractTest(options, { production: true })).resolves.toEqual({
      ok: false,
      reason: 'not_for_production',
    });
  });

  it.runIf(adapter.production)('is accepted in production with its secrets', async () => {
    await expect(contractTest(options, { production: true })).resolves.toEqual({ ok: true });
  });
}

function describeSafeFailures(options: AdapterContractOptions): void {
  const secret = contractSecret(options);

  it('answers a secret it cannot read with a safe reason, never the secret', async () => {
    // A port whose error carries the values: the answer must still be the reason alone.
    const leaky: SecretsPort = {
      read: async () => {
        throw new Error(`cannot read ${Object.values(secret).join(',')}`);
      },
    };
    const result = await contractTest(options, { port: leaky });
    expectSafeFailure(result, secret);
    expect(result).toEqual({ ok: false, reason: 'secret_unreadable' });
  });

  const wrong = options.wrongSecrets;
  it.runIf(wrong !== undefined)('fails safely with secrets the provider refuses', async () => {
    const refused = { ...secret, ...wrong };
    expectSafeFailure(await contractTest(options, { secret: refused }), secret, refused);
    // What the adapter throws may reach a log: it names neither the right nor the wrong values.
    const thrown = await thrownBy(options, { ...options.secrets, ...wrong });
    expect(thrown).not.toBeNull();
    expect(leaksSecret(thrown ?? '', secret, refused)).toBe(false);
  });
}

/**
 * Registers the tests every adapter passes, whatever its kind: it registers, its configuration is
 * checked and holds no secret, it needs each secret it names (and the webhook secret when it takes
 * webhooks), a stand-in is refused in production, `create` builds a provider, and a failing test
 * answers a reason from TEST_FAILURES without a secret in it.
 */
export function describeAdapterContract(options: AdapterContractOptions): void {
  const { adapter } = options;
  describe(`the ${adapter.kind} adapter ${adapter.name} meets the adapter contract`, () => {
    if (options.prepare) beforeEach(options.prepare);
    describeRegistration(options);
    describeSecrets(options);
    describeProduction(options);
    describeSafeFailures(options);
  });
}
