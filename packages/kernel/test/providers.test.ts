// Providers from the console (docs/design/adaptability.md §8; R3-32): the adapter registry, the
// instance body and its A5 check (no secret value), secrets by name, the test connection's safe
// reasons, and which instance takes new work and which one in-flight work stays with.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fixedClock } from '../src';
import {
  cachedSecrets,
  createAdapterRegistry,
  createProviderInstances,
  defineAdapter,
  envSecrets,
  parseSecret,
  ProviderInstanceBody,
  ProviderTestError,
  providerUrl,
  SecretMissingError,
  secretEnvName,
  secretLike,
  secretProblems,
  secretsManagerSecrets,
  staticProviderSet,
  switchingProvider,
  testInstance,
  adapterProblems,
  type AnyAdapter,
  type InstanceItem,
  type SecretsPort,
} from '../src/providers';

interface Carrier {
  name: string;
  instance: string;
  hello(): string;
}

const clock = fixedClock(new Date('2026-10-27T06:00:00.000Z'));

const carrier = (name: string, behaviour: { test?: () => Promise<void> } = {}) =>
  defineAdapter({
    kind: 'logistics',
    name,
    label: `Carrier ${name}`,
    configSchema: z.object({ accountId: z.string().min(1) }),
    secretNames: ['API_KEY'],
    webhooks: true,
    production: name !== 'mock',
    capabilities: ['eway_bills'],
    create: ({ config, webhookSecret }): Carrier => ({
      name,
      instance: `${config.accountId}:${webhookSecret}`,
      hello: () => `hello from ${name}`,
    }),
    test: behaviour.test ?? (async () => undefined),
  });

type Counted = SecretsPort & { reads: number };
const secretsOf = (values: Record<string, Record<string, string>>): Counted => {
  const port = {
    reads: 0,
    async read(name: string) {
      port.reads += 1;
      const found = values[name];
      if (!found) throw new SecretMissingError(name);
      return found;
    },
  };
  return port;
};

const body = (over: Partial<Record<string, unknown>> = {}) =>
  ProviderInstanceBody.parse({
    kind: 'logistics',
    adapter: 'acme',
    config: { accountId: 'acc-1' },
    secretRef: 'development/providers/logistics/acme',
    active: true,
    ...over,
  });

const item = (key: string, over: Partial<Record<string, unknown>> = {}, itemId = `cfi_${key}`) =>
  ({ key, itemId, revision: 1, body: body(over) }) satisfies InstanceItem;

describe('adapters (§8)', () => {
  it('registers each kind and name once and refuses a wiring mistake', () => {
    const registry = createAdapterRegistry([carrier('acme'), carrier('mock')] as AnyAdapter[]);
    expect(registry.get('logistics', 'acme')?.label).toBe('Carrier acme');
    expect(registry.ofKind('logistics')).toHaveLength(2);
    expect(registry.all()).toHaveLength(2);
    expect([...registry.kinds()]).toEqual(['logistics']);
    expect(registry.get('logistics', 'other')).toBeUndefined();
    expect(() => createAdapterRegistry([carrier('acme'), carrier('acme')] as AnyAdapter[])).toThrow(
      /declared twice/,
    );
    const bad = { ...carrier('Bad Name'), kind: 'nothing', secretNames: ['WEBHOOK_SECRET'] };
    expect(adapterProblems([bad] as unknown as AnyAdapter[])).toEqual([
      'nothing:Bad Name: not a provider kind',
      'nothing:Bad Name: not an adapter name',
      'nothing:Bad Name: WEBHOOK_SECRET is read through webhooks: true',
    ]);
  });
});

describe('the instance body (§8, A5)', () => {
  it('takes names of secrets and non-secret settings', () => {
    const parsed = body({ routing: { cities: ['pune'] } });
    expect(parsed.routing).toEqual({ share: 100, cities: ['pune'] });
    expect(secretProblems(parsed.config)).toEqual([]);
  });

  it('refuses unknown fields, other secret names and unknown kinds', () => {
    for (const over of [
      { apiKey: 'x' },
      { secretRef: 'arn:aws:secretsmanager:ap-south-1:1:secret:x' },
      { secretRef: 'development/other/logistics/acme' },
      { kind: 'teleport' },
      { routing: { share: 0 } },
    ]) {
      const parsed = ProviderInstanceBody.safeParse({ ...body(), ...over });
      expect(parsed.success, JSON.stringify(over)).toBe(false);
    }
  });

  it('refuses a field named for a credential and a value that looks like one', () => {
    expect(
      secretProblems({
        accountId: 'acc-1',
        apiKey: 'anything',
        nested: { client_secret: 'x' },
        list: ['ok', '-----BEGIN PRIVATE KEY-----\nMIIE'],
        endpoint: 'https://user:pa55@api.example.com',
        url: 'https://api.example.com/v1?token=abc',
      }),
    ).toEqual([
      'config.apiKey names a credential: put it in the secret secretRef names',
      'config.nested.client_secret names a credential: put it in the secret secretRef names',
      'config.list.1 looks like a private key: put it in the secret secretRef names',
      'config.endpoint looks like a URL with a password: put it in the secret secretRef names',
      'config.url looks like a URL carrying a credential: put it in the secret secretRef names',
    ]);
    expect(secretLike('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJl')).toBe(
      'a signed token',
    );
    expect(secretLike('sk_live_abcdef')).toBe('an API secret key');
    expect(secretLike('sk-ant-api03-abcdefghijklmnopqrstu')).toBe('an API secret key');
    expect(secretLike('AKIAABCDEFGHIJKLMNOP')).toBe('an AWS access key');
    expect(secretLike('Bearer abc.def')).toBe('a bearer token');
    expect(secretLike('9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08')).toBe(
      'a key in hex',
    );
    expect(secretLike('Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFiY2RlZmdoaWprbG1ub3A')).toBe('a random key');
    // Ids, names and endpoints are not secrets.
    expect(secretLike('123e4567-e89b-12d3-a456-426614174000')).toBeNull();
    expect(secretLike('https://api.example.com/v1')).toBeNull();
    expect(secretLike('acc_01HZX3')).toBeNull();
    expect(secretProblems(42)).toEqual([]);
  });
});

describe('secrets by name (D-ADAPT-14)', () => {
  it('reads the environment variable named after the secret: a JSON object', async () => {
    const name = 'development/providers/logistics/acme';
    expect(secretEnvName(name)).toBe('PROVIDER_SECRET_DEVELOPMENT_PROVIDERS_LOGISTICS_ACME');
    const port = envSecrets({ [secretEnvName(name)]: '{"API_KEY":"k"}' });
    await expect(port.read(name)).resolves.toEqual({ API_KEY: 'k' });
    await expect(port.read('development/providers/logistics/other')).rejects.toBeInstanceOf(
      SecretMissingError,
    );
  });

  it('never puts the content in an error', () => {
    expect(() => parseSecret('n', 'not json hunter2')).toThrow('The secret n is not JSON.');
    expect(() => parseSecret('n', '{"a":1}')).toThrow('not a JSON object of strings');
    expect(() => parseSecret('n', '')).toThrow(SecretMissingError);
    try {
      parseSecret('n', 'hunter2');
    } catch (error) {
      expect(String(error)).not.toContain('hunter2');
    }
  });

  it('reads Secrets Manager through the function given', async () => {
    const port = secretsManagerSecrets(async (name) => (name === 'a' ? '{"K":"v"}' : undefined));
    await expect(port.read('a')).resolves.toEqual({ K: 'v' });
    await expect(port.read('b')).rejects.toBeInstanceOf(SecretMissingError);
  });

  it('keeps a read for its TTL, then reads again (a rotated value, no redeploy)', async () => {
    let time = 0;
    const source = secretsOf({ a: { K: 'v' } });
    const port = cachedSecrets(source, { ttlMs: 1000, clock: { now: () => new Date(time) } });
    await Promise.all([port.read('a'), port.read('a')]);
    expect(source.reads).toBe(1);
    time = 999;
    await port.read('a');
    expect(source.reads).toBe(1);
    time = 1000;
    await port.read('a');
    expect(source.reads).toBe(2);
    port.forget('a');
    await port.read('a');
    expect(source.reads).toBe(3);
    port.forget();
    await port.read('a');
    expect(source.reads).toBe(4);
    await expect(port.read('missing')).rejects.toBeInstanceOf(SecretMissingError);
  });
});

describe('an endpoint setting (W1)', () => {
  it('is https to a public host, nothing else', () => {
    expect(providerUrl().safeParse('https://gsp.example.in/eivital').success).toBe(true);
    for (const url of [
      'http://gsp.example.in/',
      'https://10.0.0.8/',
      'https://localhost:8443/',
      'https://u:p@gsp.example.in/',
      'not a url',
    ]) {
      expect(providerUrl().safeParse(url).success, url).toBe(false);
    }
  });
});

describe('test connection (§8)', () => {
  const secrets = secretsOf({
    'development/providers/logistics/acme': { API_KEY: 'k', WEBHOOK_SECRET: 'w' },
    'development/providers/logistics/nokey': { WEBHOOK_SECRET: 'w' },
    'development/providers/logistics/hooks': { API_KEY: 'k' },
    'development/providers/logistics/hooks/webhook': { WEBHOOK_SECRET: 'w2' },
  });
  const options = { secrets, env: 'development' as const, production: false, clock };
  const spec = {
    kind: 'logistics',
    adapter: 'acme',
    config: { accountId: 'acc-1' },
    secretRef: 'development/providers/logistics/acme',
    name: 'acme',
  };
  const registry = (test?: () => Promise<void>) =>
    createAdapterRegistry([carrier('acme', { test }), carrier('mock')] as AnyAdapter[]);

  it('passes with its secrets read now', async () => {
    let seen: unknown;
    const r = registry(async function (this: unknown) {
      seen = 'called';
    });
    await expect(testInstance(r, spec, options)).resolves.toEqual({ ok: true });
    expect(seen).toBe('called');
    const split = {
      ...spec,
      name: 'hooks',
      secretRef: 'development/providers/logistics/hooks',
      webhookSecretRef: 'development/providers/logistics/hooks/webhook',
    };
    await expect(testInstance(r, split, options)).resolves.toEqual({ ok: true });
  });

  it('answers a reason from its list only, whatever went wrong', async () => {
    const r = registry();
    const cases: [Record<string, unknown>, string, Partial<typeof options>?][] = [
      [{ adapter: 'other' }, 'adapter_unknown'],
      [{ adapter: 'mock' }, 'not_for_production', { production: true }],
      [{ config: {} }, 'config_invalid'],
      [{ config: { accountId: 'acc-1', password: 'x' } }, 'config_invalid'],
      [{ secretRef: 'staging/providers/logistics/acme' }, 'secret_name_invalid'],
      [{ secretRef: 'development/providers/logistics/other' }, 'secret_name_invalid'],
      [{ secretRef: 'development/providers/sms/acme' }, 'secret_name_invalid'],
      [{ secretRef: undefined }, 'secret_missing'],
      [{ name: 'nokey', secretRef: 'development/providers/logistics/nokey' }, 'secret_missing'],
      [{ name: 'hooks', secretRef: 'development/providers/logistics/hooks' }, 'secret_missing'],
      [{ name: 'gone', secretRef: 'development/providers/logistics/gone' }, 'secret_missing'],
    ];
    for (const [over, reason, more] of cases) {
      await expect(
        testInstance(r, { ...spec, ...over }, { ...options, ...more }),
        JSON.stringify(over),
      ).resolves.toEqual({ ok: false, reason });
    }
    const unreadable: SecretsPort = {
      read: async () => {
        throw new Error('AccessDenied for hunter2');
      },
    };
    await expect(testInstance(r, spec, { ...options, secrets: unreadable })).resolves.toEqual({
      ok: false,
      reason: 'secret_unreadable',
    });
  });

  it("keeps the adapter's own words and the provider's answer out", async () => {
    const refused = registry(async () => {
      throw new ProviderTestError('credentials_refused');
    });
    await expect(testInstance(refused, spec, options)).resolves.toEqual({
      ok: false,
      reason: 'credentials_refused',
    });
    const raw = registry(async () => {
      throw new Error('HTTP 500: {"error":"internal","key":"k"}');
    });
    const result = await testInstance(raw, spec, options);
    expect(result).toEqual({ ok: false, reason: 'failed' });
    expect(JSON.stringify(result)).not.toContain('internal');
  });

  it('gives up after the timeout', async () => {
    let aborted = false;
    const hung = registry((async (ctx: { signal: AbortSignal }) => {
      ctx.signal.addEventListener('abort', () => (aborted = true));
      return new Promise<void>(() => {});
    }) as unknown as () => Promise<void>);
    await expect(testInstance(hung, spec, { ...options, timeoutMs: 10 })).resolves.toEqual({
      ok: false,
      reason: 'timeout',
    });
    expect(aborted).toBe(true);
    // A secret read that never answers is a timeout too, and the adapter is never called.
    let called = false;
    const watched = registry(async () => {
      called = true;
    });
    const stuck: SecretsPort = { read: () => new Promise(() => {}) };
    await expect(
      testInstance(watched, spec, { ...options, secrets: stuck, timeoutMs: 10 }),
    ).resolves.toEqual({ ok: false, reason: 'timeout' });
    expect(called).toBe(false);
  });
});

describe('instances at run time (§8: new work only, in-flight work pinned)', () => {
  const values = {
    'development/providers/logistics/acme': { API_KEY: 'k', WEBHOOK_SECRET: 'w1' },
    'development/providers/logistics/beta': { API_KEY: 'k', WEBHOOK_SECRET: 'w2' },
  } as Record<string, Record<string, string>>;
  const make = (production = false) => {
    const problems: string[] = [];
    const instances = createProviderInstances({
      adapters: createAdapterRegistry([carrier('acme'), carrier('mock')] as AnyAdapter[]),
      secrets: secretsOf(values),
      clock,
      production,
      env: 'development',
      onProblem: (key, problem) => problems.push(`${key} ${problem}`),
    });
    return { instances, problems };
  };
  const fallback: Carrier = { name: 'env', instance: 'default', hello: () => 'hello from env' };
  const beta = (over: Partial<Record<string, unknown>> = {}) =>
    item('logistics:beta', { secretRef: 'development/providers/logistics/beta', ...over });

  it('is the environment default while no instance takes new work (behaviour unchanged)', async () => {
    const { instances } = make();
    await instances.sync([]);
    const set = instances.set('logistics', fallback, (p) => p.name);
    expect(set.current()).toEqual({ instance: null, provider: fallback });
    expect(set.of(null)).toBe(fallback);
    expect(set.of(undefined)).toBe(fallback);
    expect(set.webhook('env')).toEqual({ instance: null, provider: fallback });
    expect(set.webhook('acme')).toBeNull();
    expect(instances.set('logistics').current()).toBeNull();
  });

  it('sends new work to the active instance and keeps pinned work on the one before', async () => {
    const { instances } = make();
    const set = instances.set<Carrier>('logistics', fallback, (p) => p.name);
    await instances.sync([item('logistics:acme')]);
    const first = set.current({ key: 'shp_1' })!;
    expect(first.instance).toBe('logistics:acme');
    expect(first.provider.instance).toBe('acc-1:w1');
    // The switch: beta takes new work; acme finishes what it has.
    await instances.sync([item('logistics:acme', { active: false }, 'cfi_acme2'), beta()]);
    expect(set.current({ key: 'shp_2' })!.instance).toBe('logistics:beta');
    expect(set.of('logistics:acme')!.instance).toBe('acc-1:w1');
    expect(set.of('logistics:beta')!.instance).toBe('acc-1:w2');
    expect(set.of('logistics:gone')).toBeNull();
    expect(set.webhook('acme')!.instance).toBe('logistics:acme');
    expect(set.webhook('beta')!.provider.instance).toBe('acc-1:w2');
    expect(instances.states().map((s) => [s.key, s.active, s.ready])).toEqual([
      ['logistics:acme', false, true],
      ['logistics:beta', true, true],
    ]);
    // Another kind's set never sees these.
    expect(instances.set('esign').of('logistics:acme')).toBeNull();
  });

  it('passes over an active instance its owner does not let take work yet (readiness)', async () => {
    const { instances } = make();
    let ready = false;
    const set = instances.set<Carrier>('logistics', fallback, (p) => p.name, {
      eligible: (key) => key !== 'logistics:beta' || ready,
    });
    await instances.sync([beta()]);
    // Not eligible: as if inactive, so the default keeps new work; beta's own work and webhooks
    // are still beta's.
    expect(set.current({ key: 'shp_1' })).toEqual({ instance: null, provider: fallback });
    expect(set.of('logistics:beta')!.instance).toBe('acc-1:w2');
    expect(set.webhook('beta')!.instance).toBe('logistics:beta');
    ready = true;
    expect(set.current({ key: 'shp_1' })!.instance).toBe('logistics:beta');
  });

  it('fails closed, never to the default, while the instance meant for it is broken', async () => {
    const { instances, problems } = make();
    const set = instances.set<Carrier>('logistics', fallback, (p) => p.name);
    const gone = { secretRef: 'development/providers/logistics/gone' };
    await instances.sync([item('logistics:gone', gone)]);
    expect(set.current()).toBeNull();
    expect(set.of('logistics:gone')).toBeNull();
    expect(set.webhook('gone')).toBeNull();
    expect(problems).toEqual(['logistics:gone secret_missing']);
    expect(instances.states()[0]).toMatchObject({ ready: false, problem: 'secret_missing' });
  });

  it('refuses a stand-in in production and builds only its own kinds', async () => {
    const { instances } = make(true);
    await instances.sync([
      item('logistics:mock', { adapter: 'mock' }),
      item('sms:acme', { kind: 'sms', secretRef: 'development/providers/sms/acme' }),
    ]);
    expect(instances.states()).toEqual([
      expect.objectContaining({
        key: 'logistics:mock',
        ready: false,
        problem: 'not_for_production',
      }),
    ]);
  });

  it('shares new work by a stable key and narrows an instance to its cities', async () => {
    const { instances } = make();
    const set = instances.set<Carrier>('logistics', fallback, (p) => p.name);
    await instances.sync([
      item('logistics:acme', { routing: { share: 50 } }),
      beta({ routing: { share: 50 } }),
    ]);
    const picks = new Set<string | null>();
    for (let i = 0; i < 40; i += 1) picks.add(set.current({ key: `shp_${i}` })!.instance);
    expect(picks).toEqual(new Set(['logistics:acme', 'logistics:beta']));
    expect(set.current({ key: 'shp_7' })).toEqual(set.current({ key: 'shp_7' }));
    expect(set.current()).not.toBeNull();

    await instances.sync([item('logistics:acme', { routing: { cities: ['pune'] } })]);
    expect(set.current({ city: 'pune' })!.instance).toBe('logistics:acme');
    expect(set.current({ city: 'mumbai' })).toEqual({ instance: null, provider: fallback });
    expect(set.current()).toEqual({ instance: null, provider: fallback });
  });

  it('keeps a provider while its secret is unreadable, and rebuilds on rotation', async () => {
    let fail = false;
    let key = 'w1';
    const instances = createProviderInstances({
      adapters: createAdapterRegistry([carrier('acme')] as AnyAdapter[]),
      secrets: {
        read: async () => {
          if (fail) throw new Error('throttled');
          return { API_KEY: 'k', WEBHOOK_SECRET: key };
        },
      },
      clock,
      production: false,
    });
    const set = instances.set<Carrier>('logistics');
    await instances.sync([item('logistics:acme')]);
    const built = set.of('logistics:acme');
    await instances.sync([item('logistics:acme')]);
    expect(set.of('logistics:acme')).toBe(built);
    // A revision that only stops new work keeps the provider it built, and is no longer chosen.
    await instances.sync([item('logistics:acme', { active: false }, 'cfi_acme_r2')]);
    expect(set.of('logistics:acme')).toBe(built);
    expect(set.current()).toBeNull();
    expect(instances.states()[0]).toMatchObject({ itemId: 'cfi_acme_r2', active: false });
    await instances.sync([item('logistics:acme')]);
    fail = true;
    await instances.sync([item('logistics:acme')]);
    expect(set.of('logistics:acme')).toBe(built);
    fail = false;
    key = 'w9';
    const again = () => instances.sync([item('logistics:acme')]);
    await Promise.all([again(), again()]);
    expect(set.of('logistics:acme')!.instance).toBe('acc-1:w9');
  });
});

describe('without the register (today)', () => {
  it('a static set is the environment provider alone', () => {
    const set = staticProviderSet('logistics', { name: 'mock' }, (p) => p.name);
    expect(set.current()).toEqual({ instance: null, provider: { name: 'mock' } });
    expect(set.of(null)).toEqual({ name: 'mock' });
    expect(set.of('logistics:acme')).toBeNull();
    expect(set.webhook('mock')).not.toBeNull();
    expect(set.webhook('acme')).toBeNull();
    const none = staticProviderSet<{ name: string }>('logistics', undefined);
    expect(none.current()).toBeNull();
    expect(none.of(null)).toBeNull();
    expect(none.webhook('mock')).toBeNull();
  });

  it('a switching provider calls whichever instance takes new work at the time', () => {
    let current: Carrier | null = null;
    const unavailable: Carrier = { name: 'unavailable', instance: '-', hello: () => 'down' };
    const proxy = switchingProvider<Carrier>(
      {
        kind: 'ai',
        current: () => (current ? { instance: null, provider: current } : null),
        of: () => null,
        webhook: () => null,
      },
      unavailable,
    );
    expect(proxy.hello()).toBe('down');
    current = {
      name: 'a',
      instance: 'x',
      hello() {
        return `hello from ${this.name}`;
      },
    };
    expect(proxy.hello()).toBe('hello from a');
    expect(proxy.name).toBe('a');
  });
});
