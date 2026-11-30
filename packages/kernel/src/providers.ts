// Providers chosen from the console (docs/design/adaptability.md §8, D-ADAPT-14): adapters ship in
// the image and are declared once with `defineAdapter`; a `provider_instance` item names one with
// its non-secret configuration and the Secrets Manager names of its credentials, never their
// values. Each service builds the instances of its own kinds from the items in force, reading their
// secrets by name (cached, never logged or returned), and answers which instance takes new work and
// which one a record's in-flight work stays with. With no instance in force, the service's
// environment-configured provider is the implicit default, as before. Server-only.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { publicUrlProblem } from './addresses';
import type { Clock } from './clock';

/** Every provider kind (§8) and the service that calls it, so holds its adapters and secrets. */
export const PROVIDER_KINDS = {
  payments: 'payments',
  escrow_bank: 'payments',
  einvoice: 'payments',
  email: 'comms',
  sms: 'comms',
  whatsapp: 'comms',
  push: 'comms',
  esign: 'core-api',
  lender: 'core-api',
  logistics: 'core-api',
  verification: 'core-api',
  gst_lookup: 'core-api',
  video: 'core-api',
  lead_ads: 'core-api',
  call: 'core-api',
  transcription: 'core-api',
  ai: 'core-api',
} as const;
export type ProviderKind = keyof typeof PROVIDER_KINDS;
export type ProviderService = (typeof PROVIDER_KINDS)[ProviderKind];
const KIND_NAMES = Object.keys(PROVIDER_KINDS) as [ProviderKind, ...ProviderKind[]];
export const isProviderKind = (kind: string): kind is ProviderKind =>
  Object.hasOwn(PROVIDER_KINDS, kind);

/**
 * The adapters another service ships, by name, so core-api can refuse a draft naming one that does
 * not exist; their configuration is checked by that service when the instance is tested. Payments'
 * (the aggregator, the escrow bank, e-invoicing) and Comms' senders (R3-33).
 */
export const REMOTE_ADAPTERS: Readonly<Partial<Record<ProviderKind, readonly string[]>>> = {
  payments: ['mock', 'razorpay'],
  escrow_bank: ['mock'],
  einvoice: ['mock', 'gsp'],
  email: ['log', 'smtp', 'ses'],
  sms: ['log', 'mock'],
  whatsapp: ['log', 'mock'],
  push: ['webpush'],
};

export const DEPLOY_ENVS = ['development', 'staging', 'production'] as const;
export type DeployEnv = (typeof DEPLOY_ENVS)[number];

export const ADAPTER_NAME = /^[a-z][a-z0-9_-]{1,29}$/;
/** An instance's name: its key is `<kind>:<name>`, its webhooks arrive at `…/<kind>/<name>`. */
export const INSTANCE_NAME = /^[a-z][a-z0-9-]{1,29}$/;
export const INSTANCE_KEY = /^([a-z][a-z0-9_]{1,39}):([a-z][a-z0-9-]{1,29})$/;
/** A Secrets Manager name: `<env>/providers/<kind>/<name>`, maybe one more part (`/webhook`). */
export const SECRET_NAME =
  /^(development|staging|production)\/providers\/[a-z][a-z0-9_]{1,39}\/[a-z][a-z0-9-]{1,29}(\/[a-z][a-z0-9-]{0,29})?$/;
/** The key of the inbound webhooks' signing secret, in `webhookSecretRef` (else `secretRef`). */
export const WEBHOOK_SECRET_KEY = 'WEBHOOK_SECRET';

const SecretRef = z.string().regex(SECRET_NAME, 'a name <env>/providers/<kind>/<name>');
const ConfigValue = z.union([
  z.string().max(500),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.string().max(200)).max(50),
]);

/**
 * A `provider_instance` item's body (§8): never a secret value. `active` takes new work; an
 * instance in force with `active: false` still finishes the work pinned to it and takes its
 * webhooks. `routing` shares new work between active instances and narrows one to cities.
 */
export const ProviderInstanceBody = z.strictObject({
  kind: z.enum(KIND_NAMES),
  adapter: z.string().regex(ADAPTER_NAME),
  /** The adapter's own non-secret settings: account ids, sender ids, endpoints. */
  config: z
    .record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/), ConfigValue)
    .refine((config) => Object.keys(config).length <= 50, 'at most 50 settings')
    .default({}),
  /** The Secrets Manager name of a JSON object holding the adapter's `secretNames`. */
  secretRef: SecretRef.optional(),
  /** Where `WEBHOOK_SECRET` is, when not in `secretRef`'s object. */
  webhookSecretRef: SecretRef.optional(),
  active: z.boolean(),
  routing: z
    .strictObject({
      /** This instance's share of new work among the active instances that serve it, 1–100. */
      share: z.number().int().min(1).max(100).default(100),
      /** Only work in these cities (empty: everywhere). */
      cities: z
        .array(z.string().regex(/^[a-z][a-z0-9-]{1,39}$/))
        .max(100)
        .default([]),
    })
    .optional(),
});
export type ProviderInstanceBody = z.output<typeof ProviderInstanceBody>;

/**
 * An adapter's endpoint setting (a GSP's API base, a bank's host): `https` to a public host, no
 * credentials, no local name or private address literal (W1, as the sellers' webhooks). An
 * adapter that sends its secrets there also binds them to the host in the secret itself.
 */
export const providerUrl = () =>
  z.url().max(500).refine(isPublicHttpsUrl, 'an https address on a public host');

function isPublicHttpsUrl(value: string): boolean {
  try {
    return publicUrlProblem(new URL(value)) === null;
  } catch {
    return false;
  }
}

// ---- A5: no secret value in a body --------------------------------------------------------------

const SECRET_KEY = new RegExp(
  [
    'secret',
    'password',
    'passwd',
    'passphrase',
    'token',
    'api[-_]?key',
    'private[-_]?key',
    'access[-_]?key',
    'signing[-_]?key',
    'credential',
    'auth[-_]?(key|code)',
  ].join('|'),
  'i',
);
const SECRET_VALUES: readonly (readonly [RegExp, string])[] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
  [/^eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*$/, 'a signed token'],
  [/^(sk|rk)_(live|test)_/i, 'an API secret key'],
  [/^sk-[A-Za-z0-9_-]{16,}/, 'an API secret key'],
  [/^(AKIA|ASIA)[0-9A-Z]{16}$/, 'an AWS access key'],
  [/^bearer\s+\S+/i, 'a bearer token'],
  [/^[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s@]+@/i, 'a URL with a password'],
  [
    /[?&](key|token|secret|signature|sig|password|api_key|apikey|access_token)=/i,
    'a URL carrying a credential',
  ],
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Bits per character: a random key is near the most its alphabet allows, a word far below. */
function entropy(text: string): number {
  const counts = new Map<string, number>();
  for (const ch of text) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) bits -= (n / text.length) * Math.log2(n / text.length);
  return bits;
}

/** What a string value looks like when it looks like a credential; null otherwise. */
export function secretLike(value: string): string | null {
  const text = value.trim();
  for (const [pattern, what] of SECRET_VALUES) if (pattern.test(text)) return what;
  if (UUID.test(text)) return null;
  if (text.length >= 40 && /^[0-9a-f]+$/i.test(text)) return 'a key in hex';
  if (text.length >= 32 && /^[A-Za-z0-9+/=_-]+$/.test(text) && entropy(text) >= 4.2) {
    return 'a random key';
  }
  return null;
}

/**
 * A5 (§8): a body holds names of secrets, never their values. Every field whose name says it is a
 * credential, and every value that looks like one, is refused with where it is.
 */
export function secretProblems(value: unknown, path = 'config'): string[] {
  if (typeof value === 'string') {
    const what = secretLike(value);
    return what ? [`${path} looks like ${what}: put it in the secret secretRef names`] : [];
  }
  if (Array.isArray(value)) return value.flatMap((v, i) => secretProblems(v, `${path}.${i}`));
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, v]) =>
    SECRET_KEY.test(key)
      ? [`${path}.${key} names a credential: put it in the secret secretRef names`]
      : secretProblems(v, `${path}.${key}`),
  );
}

// ---- Adapters ----------------------------------------------------------------------------------

/** Why a test failed, in words the console may show: never a secret or a provider's answer. */
export const TEST_FAILURES = [
  'adapter_unknown',
  'not_for_production',
  'config_invalid',
  'secret_name_invalid',
  'secret_missing',
  'secret_unreadable',
  'unreachable',
  'credentials_refused',
  'timeout',
  'unexpected_answer',
  'failed',
] as const;
export type TestFailure = (typeof TEST_FAILURES)[number];
export const TEST_FAILURE_TEXT: Readonly<Record<TestFailure, string>> = {
  adapter_unknown: 'This release has no such adapter for this kind.',
  not_for_production: 'This adapter is a stand-in and is not allowed in production.',
  config_invalid: "The settings do not fit the adapter's, or hold a secret.",
  secret_name_invalid: 'A secret name is not under this environment, kind and instance.',
  secret_missing: 'A secret, or a key the adapter needs in it, is missing.',
  secret_unreadable: 'A secret could not be read (access or format).',
  unreachable: 'The provider could not be reached.',
  credentials_refused: 'The provider refused the credentials.',
  timeout: 'The provider did not answer in time.',
  unexpected_answer: 'The provider answered in a way the adapter did not expect.',
  failed: 'The test failed.',
};
export type TestResult = { ok: true } | { ok: false; reason: TestFailure };

/** An adapter's `test` throws this to name the reason; anything else it throws is `failed`. */
export class ProviderTestError extends Error {
  readonly reason: TestFailure;
  constructor(reason: TestFailure) {
    super(TEST_FAILURE_TEXT[reason]);
    this.name = 'ProviderTestError';
    this.reason = reason;
  }
}

/** What an adapter is built or tested with; the secrets are held in memory only. */
export interface AdapterContext<C> {
  config: C;
  /** The keys of `secretRef`'s object that the adapter names in `secretNames`. */
  secrets: Readonly<Record<string, string>>;
  /** The inbound webhooks' signing secret, for an adapter that takes webhooks; else null. */
  webhookSecret: string | null;
  clock: Clock;
}

/**
 * An adapter (`defineAdapter`): a provider the image ships for a kind. `create` builds the
 * provider the module calls; `test` makes the cheapest call that proves the configuration and
 * credentials work, without side effects, and throws ProviderTestError to say why not.
 */
export interface Adapter<P = unknown, C = unknown> {
  kind: ProviderKind;
  name: string;
  /** The console's name for it. */
  label: string;
  /** Its non-secret settings (`config` on the instance). */
  configSchema: z.ZodType<C>;
  /** The keys it reads from `secretRef`'s JSON object. */
  secretNames: readonly string[];
  /** Takes signed webhooks: needs `WEBHOOK_SECRET`. */
  webhooks: boolean;
  /** False for a stand-in (a mock): refused in production, as the `config.ts` refinements. */
  production: boolean;
  /** What it can do, for the console and for kinds whose adapters differ (`eway_bills`, …). */
  capabilities: readonly string[];
  create(ctx: AdapterContext<C>): P;
  test(ctx: AdapterContext<C> & { signal: AbortSignal }): Promise<void>;
}

/** Declares an adapter; typed so `create` and `test` see the schema's output. */
export const defineAdapter = <P, S extends z.ZodType>(
  adapter: Omit<Adapter<P, z.output<S>>, 'configSchema'> & { configSchema: S },
): Adapter<P, z.output<S>> => adapter as unknown as Adapter<P, z.output<S>>;

export type AnyAdapter = Adapter<unknown, unknown>;

/** Why a list of adapters cannot be registered: a bad name or kind, a duplicate. */
export function adapterProblems(adapters: readonly AnyAdapter[]): string[] {
  const seen = new Set<string>();
  return adapters.flatMap((a) => {
    const id = `${a.kind}:${a.name}`;
    const problems: string[] = [];
    if (!isProviderKind(a.kind)) problems.push(`${id}: not a provider kind`);
    if (!ADAPTER_NAME.test(a.name)) problems.push(`${id}: not an adapter name`);
    if (seen.has(id)) problems.push(`${id}: declared twice`);
    if (a.secretNames.includes(WEBHOOK_SECRET_KEY)) {
      problems.push(`${id}: ${WEBHOOK_SECRET_KEY} is read through webhooks: true`);
    }
    seen.add(id);
    return problems;
  });
}

export interface AdapterRegistry {
  get(kind: string, name: string): AnyAdapter | undefined;
  ofKind(kind: string): AnyAdapter[];
  all(): AnyAdapter[];
  /** The kinds this service has adapters for: the instances it builds. */
  kinds(): ReadonlySet<string>;
}

/** The adapters by kind and name; throws on any problem (a wiring mistake). */
export function createAdapterRegistry(adapters: readonly AnyAdapter[]): AdapterRegistry {
  const problems = adapterProblems(adapters);
  if (problems.length > 0) throw new Error(`Provider adapters: ${problems.join('; ')}`);
  const byId = new Map(adapters.map((a) => [`${a.kind}:${a.name}`, a]));
  const kinds = new Set(adapters.map((a) => a.kind as string));
  return {
    get: (kind, name) => byId.get(`${kind}:${name}`),
    ofKind: (kind) => adapters.filter((a) => a.kind === kind),
    all: () => [...adapters],
    kinds: () => kinds,
  };
}

// ---- Secrets by name ---------------------------------------------------------------------------

/** Reads a secret by name: a JSON object of strings. Never logs or returns it elsewhere. */
export interface SecretsPort {
  read(name: string): Promise<Readonly<Record<string, string>>>;
}

/** The secret does not exist or has no value yet (the owner has not put it). */
export class SecretMissingError extends Error {
  constructor(name: string) {
    super(`The secret ${name} does not exist or has no value.`);
    this.name = 'SecretMissingError';
  }
}

/** The secret's text as an object of strings; its content is never put in an error. */
export function parseSecret(name: string, text: string | undefined | null): Record<string, string> {
  if (!text) throw new SecretMissingError(name);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`The secret ${name} is not JSON.`);
  }
  const object = z.record(z.string(), z.string()).safeParse(parsed);
  if (!object.success) throw new Error(`The secret ${name} is not a JSON object of strings.`);
  return object.data;
}

/** Local and CI: the environment variable named after the secret holds its JSON. */
export const secretEnvName = (name: string): string =>
  `PROVIDER_SECRET_${name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;

export function envSecrets(
  env: Readonly<Record<string, string | undefined>> = process.env,
): SecretsPort {
  return { read: async (name) => parseSecret(name, env[secretEnvName(name)]) };
}

/**
 * AWS: `GetSecretValue` by name through the service's task role, which Terraform lets read
 * `<env>/providers/<its kinds>/*` only. `getSecretString` answers undefined for a missing secret.
 */
export function secretsManagerSecrets(
  getSecretString: (name: string) => Promise<string | undefined>,
): SecretsPort {
  return { read: async (name) => parseSecret(name, await getSecretString(name)) };
}

/** How long a secret read is kept: a rotated value is taken within this, with no redeploy. */
export const SECRET_TTL_MS = 5 * 60_000;

/** Successful reads kept for the TTL; one read at a time per name. */
export function cachedSecrets(
  port: SecretsPort,
  options: { ttlMs?: number | undefined; clock?: Clock | undefined } = {},
): SecretsPort & { forget(name?: string): void } {
  const ttl = options.ttlMs ?? SECRET_TTL_MS;
  const now = () => (options.clock ? options.clock.now().getTime() : Date.now());
  const held = new Map<string, { value: Readonly<Record<string, string>>; until: number }>();
  const reading = new Map<string, Promise<Readonly<Record<string, string>>>>();
  return {
    async read(name) {
      const hit = held.get(name);
      if (hit && now() < hit.until) return hit.value;
      let pending = reading.get(name);
      if (!pending) {
        pending = port
          .read(name)
          .then((value) => {
            held.set(name, { value: Object.freeze({ ...value }), until: now() + ttl });
            return held.get(name)!.value;
          })
          .finally(() => reading.delete(name));
        reading.set(name, pending);
      }
      return pending;
    },
    forget(name) {
      if (name === undefined) held.clear();
      else held.delete(name);
    },
  };
}

// ---- Testing an instance -----------------------------------------------------------------------

/** What a test or a build needs of an instance: its body's fields and, when known, its name. */
export interface InstanceSpec {
  kind: string;
  adapter: string;
  config: unknown;
  secretRef?: string | undefined;
  webhookSecretRef?: string | undefined;
  /** The instance's name (`<kind>:<name>`'s second part): its secrets live under it. */
  name?: string | undefined;
}

class InstanceProblem extends Error {
  readonly reason: TestFailure;
  constructor(reason: TestFailure) {
    super(TEST_FAILURE_TEXT[reason]);
    this.reason = reason;
  }
}

/**
 * A secret name under `<env>/providers/<kind>/<name>` (and nowhere else). Without the instance's
 * name no secret fits: a caller that leaves it out cannot reach another instance's credentials.
 */
function secretNameFits(ref: string, spec: InstanceSpec, env: DeployEnv | undefined): boolean {
  if (!SECRET_NAME.test(ref)) return false;
  const [refEnv, , kind, name] = ref.split('/');
  if (env !== undefined && refEnv !== env) return false;
  if (kind !== spec.kind) return false;
  return spec.name !== undefined && name === spec.name;
}

interface Prepared {
  adapter: AnyAdapter;
  config: unknown;
  secrets: Record<string, string>;
  webhookSecret: string | null;
}

/** The adapter, its parsed settings and its secrets, or the reason it cannot be built. */
async function prepare(
  adapters: AdapterRegistry,
  spec: InstanceSpec,
  options: { secrets: SecretsPort; production: boolean; env?: DeployEnv | undefined },
): Promise<Prepared> {
  const adapter = adapters.get(spec.kind, spec.adapter);
  if (!adapter) throw new InstanceProblem('adapter_unknown');
  if (options.production && !adapter.production) throw new InstanceProblem('not_for_production');
  const parsed = adapter.configSchema.safeParse(spec.config ?? {});
  if (!parsed.success || secretProblems(spec.config).length > 0) {
    throw new InstanceProblem('config_invalid');
  }
  for (const ref of [spec.secretRef, spec.webhookSecretRef]) {
    if (ref !== undefined && !secretNameFits(ref, spec, options.env)) {
      throw new InstanceProblem('secret_name_invalid');
    }
  }
  const read = async (ref: string) => {
    try {
      return await options.secrets.read(ref);
    } catch (error) {
      throw new InstanceProblem(
        error instanceof SecretMissingError ? 'secret_missing' : 'secret_unreadable',
      );
    }
  };
  const main = spec.secretRef ? await read(spec.secretRef) : {};
  const secrets: Record<string, string> = {};
  for (const key of adapter.secretNames) {
    const value = main[key];
    if (!value) throw new InstanceProblem('secret_missing');
    secrets[key] = value;
  }
  let webhookSecret: string | null = null;
  if (adapter.webhooks) {
    const holder = spec.webhookSecretRef ? await read(spec.webhookSecretRef) : main;
    webhookSecret = holder[WEBHOOK_SECRET_KEY] ?? null;
    if (!webhookSecret) throw new InstanceProblem('secret_missing');
  }
  return { adapter, config: parsed.data, secrets, webhookSecret };
}

/** The most a test may take. */
export const TEST_TIMEOUT_MS = 15_000;

/**
 * §8's test connection: the adapter's `test` with the secrets read now. Answers ok or a reason
 * from TEST_FAILURES only, whatever the adapter or the provider said.
 */
export async function testInstance(
  adapters: AdapterRegistry,
  spec: InstanceSpec,
  options: {
    secrets: SecretsPort;
    env: DeployEnv;
    production: boolean;
    clock: Clock;
    timeoutMs?: number | undefined;
  },
): Promise<TestResult> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // The deadline covers the secret reads too: a hung Secrets Manager call is a timeout.
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new InstanceProblem('timeout'));
      }, options.timeoutMs ?? TEST_TIMEOUT_MS);
    });
    const run = async () => {
      const ready = await prepare(adapters, spec, options);
      if (controller.signal.aborted) return;
      await ready.adapter.test({
        config: ready.config,
        secrets: ready.secrets,
        webhookSecret: ready.webhookSecret,
        clock: options.clock,
        signal: controller.signal,
      });
    };
    await Promise.race([run(), timeout]);
    return { ok: true };
  } catch (error) {
    if (error instanceof InstanceProblem || error instanceof ProviderTestError) {
      return { ok: false, reason: error.reason };
    }
    return { ok: false, reason: controller.signal.aborted ? 'timeout' : 'failed' };
  } finally {
    clearTimeout(timer);
  }
}

// ---- Instances at run time ---------------------------------------------------------------------

/** A `provider_instance` item in force, as the register or core-api's internal route gives it. */
export interface InstanceItem {
  key: string;
  itemId: string;
  revision: number;
  body: ProviderInstanceBody;
}

/** The provider a piece of work goes to and the instance to record on it (null: the default). */
export interface Selected<P> {
  instance: string | null;
  provider: P;
}

/** What routes new work: a stable key (the record's id) for the share, its city for `cities`. */
export interface RoutingHint {
  key?: string | undefined;
  city?: string | undefined;
}

/** One kind's providers, as a module reads them. */
export interface ProviderSet<P> {
  readonly kind: string;
  /** Where new work goes; null when nothing can take it now (the module's "unavailable"). */
  current(hint?: RoutingHint): Selected<P> | null;
  /** The provider a record's in-flight work stays with; null (or undefined): the default. */
  of(instance: string | null | undefined): P | null;
  /** Whose webhooks arrive at `…/<kind>/<name>`: an instance, or the default by its name. */
  webhook(name: string): Selected<P> | null;
}

/** Today's behaviour: the environment's provider alone (or none). */
export function staticProviderSet<P>(
  kind: string,
  fallback: P | undefined,
  nameOf?: (provider: P) => string,
): ProviderSet<P> {
  const selected = fallback === undefined ? null : { instance: null, provider: fallback };
  return {
    kind,
    current: () => selected,
    of: (instance) => (instance ? null : (fallback ?? null)),
    webhook: (name) => (selected && nameOf && nameOf(selected.provider) === name ? selected : null),
  };
}

/**
 * A provider that sends each call to the instance taking new work at that moment (or `unavailable`
 * when none can): for kinds whose calls leave nothing in flight to pin (AI, look-ups).
 */
export function switchingProvider<P extends object>(set: ProviderSet<P>, unavailable: P): P {
  return new Proxy(unavailable, {
    get(_target, property) {
      const target = set.current()?.provider ?? unavailable;
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

/** How a kind's owner narrows new work beyond `active` and `routing`. */
export interface SetOptions {
  /**
   * Whether an active instance may take new work yet (the payments aggregator's readiness, §8):
   * one that may not is passed over as if inactive, so the default (or another instance) takes
   * the work. Records already on it and its webhooks are unaffected.
   */
  eligible?: ((key: string) => boolean) | undefined;
}

/** An instance as built here: ready, or why not (never a secret). */
export interface InstanceState {
  key: string;
  itemId: string;
  revision: number;
  kind: string;
  adapter: string;
  active: boolean;
  ready: boolean;
  problem: TestFailure | null;
}

interface Built {
  item: InstanceItem;
  /** Of the item and its secrets' values, so a rotated secret rebuilds the provider. */
  digest: string;
  provider: unknown;
  problem: TestFailure | null;
}

const nameOfKey = (key: string) => INSTANCE_KEY.exec(key)?.[2];
/**
 * What the built provider depends on: its adapter, settings and secrets. A revision that changes
 * only `active` or `routing` keeps the provider (and whatever it holds, a token, a mock's state).
 */
const digestOf = (body: ProviderInstanceBody, parts: unknown) =>
  createHash('sha256')
    .update(JSON.stringify([body.kind, body.adapter, parts]))
    .digest('hex');

/** A stable number for a routing key: the same record always lands on the same instance. */
const bucketOf = (key: string, total: number) =>
  Number.parseInt(createHash('sha256').update(key).digest('hex').slice(0, 8), 16) % total;

/**
 * This service's instances, built from the items in force of the kinds it has adapters for. `sync`
 * reads each instance's secrets (through a cached port, so a rotated value is taken within its TTL)
 * and rebuilds what changed; until a sync succeeds for an item it is not ready.
 */
export function createProviderInstances(options: {
  adapters: AdapterRegistry;
  secrets: SecretsPort;
  clock: Clock;
  production: boolean;
  env?: DeployEnv | undefined;
  /** Told of an instance that cannot be built, by key and reason (never a secret). */
  onProblem?: ((key: string, problem: TestFailure) => void) | undefined;
}) {
  let built = new Map<string, Built>();
  let syncing: Promise<void> | null = null;

  async function buildOne(item: InstanceItem, previous: Built | undefined): Promise<Built> {
    try {
      const ready = await prepare(
        options.adapters,
        { ...item.body, name: nameOfKey(item.key) },
        options,
      );
      const digest = digestOf(item.body, [ready.secrets, ready.webhookSecret, ready.config]);
      if (previous && previous.digest === digest && previous.provider !== null) {
        return { item, digest, provider: previous.provider, problem: null };
      }
      const provider = ready.adapter.create({
        config: ready.config,
        secrets: ready.secrets,
        webhookSecret: ready.webhookSecret,
        clock: options.clock,
      });
      return { item, digest, provider, problem: null };
    } catch (error) {
      const problem =
        error instanceof InstanceProblem || error instanceof ProviderTestError
          ? error.reason
          : 'failed';
      options.onProblem?.(item.key, problem);
      // A secret that cannot be read just now keeps the provider built from the last good read.
      const same = previous?.item.itemId === item.itemId && previous.provider !== null;
      if (same && previous && problem === 'secret_unreadable') return previous;
      return { item, digest: '', provider: null, problem };
    }
  }

  async function syncOnce(items: readonly InstanceItem[]): Promise<void> {
    const mine = items.filter((i) => options.adapters.kinds().has(i.body.kind));
    const next = new Map<string, Built>();
    for (const item of mine) next.set(item.key, await buildOne(item, built.get(item.key)));
    built = next;
  }

  function set<P>(
    kind: string,
    fallback?: P,
    nameOf?: (provider: P) => string,
    options: SetOptions = {},
  ): ProviderSet<P> {
    const ofKind = () => [...built.values()].filter((b) => b.item.body.kind === kind);
    const defaultOne = (): Selected<P> | null =>
      fallback === undefined ? null : { instance: null, provider: fallback };
    // An active instance the kind's owner does not yet let take new work counts as not active.
    const eligible = options.eligible ?? (() => true);
    return {
      kind,
      current(hint) {
        const taking = ofKind().filter((b) => b.item.body.active && eligible(b.item.key));
        if (taking.length === 0) return defaultOne();
        const serving = taking.filter((b) => {
          const cities = b.item.body.routing?.cities ?? [];
          return cities.length === 0 || (hint?.city !== undefined && cities.includes(hint.city));
        });
        if (serving.length === 0) return defaultOne();
        // Fail closed: never the default while an instance meant to take this work is broken.
        const ready = serving
          .filter((b) => b.provider !== null)
          .sort((a, b) => (a.item.key < b.item.key ? -1 : 1));
        if (ready.length === 0) return null;
        const total = ready.reduce((sum, b) => sum + (b.item.body.routing?.share ?? 100), 0);
        let point = hint?.key ? bucketOf(hint.key, total) : Math.floor(Math.random() * total);
        for (const b of ready) {
          point -= b.item.body.routing?.share ?? 100;
          if (point < 0) return { instance: b.item.key, provider: b.provider as P };
        }
        return { instance: ready[0]!.item.key, provider: ready[0]!.provider as P };
      },
      of(instance) {
        if (!instance) return fallback ?? null;
        const b = built.get(instance);
        return b && b.item.body.kind === kind ? ((b.provider as P | null) ?? null) : null;
      },
      webhook(name) {
        const b = built.get(`${kind}:${name}`);
        if (b) {
          return b.provider === null ? null : { instance: b.item.key, provider: b.provider as P };
        }
        return fallback !== undefined && nameOf && nameOf(fallback) === name
          ? { instance: null, provider: fallback }
          : null;
      },
    };
  }

  return {
    /** Builds what the items in force need; one sync at a time (a second waits for the first). */
    async sync(items: readonly InstanceItem[]): Promise<void> {
      while (syncing) await syncing.catch(() => undefined);
      syncing = syncOnce(items).finally(() => {
        syncing = null;
      });
      return syncing;
    },
    set,
    states(): InstanceState[] {
      return [...built.values()].map((b) => ({
        key: b.item.key,
        itemId: b.item.itemId,
        revision: b.item.revision,
        kind: b.item.body.kind,
        adapter: b.item.body.adapter,
        active: b.item.body.active,
        ready: b.provider !== null,
        problem: b.problem,
      }));
    },
  };
}

export type ProviderInstances = ReturnType<typeof createProviderInstances>;
