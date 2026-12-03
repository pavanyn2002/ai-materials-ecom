// The starter's own tests: both adapters meet the adapter contract, and each gateway behaves as
// the module expects. The HTTP adapter's provider is a stubbed `fetch`; a copied adapter keeps
// these and adds a run against the provider's sandbox.
import { fixedClock } from '@platform/kernel';
import { ProviderTestError } from '@platform/kernel/providers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeAdapterContract } from '../src/adapter-contract';
import { API_KEY, httpAdapter, type HttpGatewayConfig } from './http-adapter';
import { standInAdapter, type StandInGateway } from './stand-in';

const clock = fixedClock(new Date('2026-12-01T05:30:00.000Z'));
const KEY = 'example-key-right-0001';
const WRONG_KEY = 'example-key-wrong-0002';
const config: HttpGatewayConfig = { baseUrl: 'https://sms.example.com/api/', senderId: 'EXMPLE' };

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** The provider: the right key reads the account and sends; any other key is refused. */
const provider = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const auth = new Headers(init?.headers).get('authorization');
  if (auth !== `Bearer ${KEY}`) return json(401, { error: 'unauthorised' });
  const url = String(input);
  if (url.endsWith('/v1/account')) return json(200, { id: 'acct-1' });
  if (url.endsWith('/v1/messages')) return json(200, { id: 'msg-1' });
  return json(404, { error: 'not found' });
});

const stubProvider = () => {
  provider.mockClear();
  vi.stubGlobal('fetch', provider);
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describeAdapterContract({ adapter: standInAdapter, config: {}, badConfig: { extra: true } });

describeAdapterContract({
  adapter: httpAdapter,
  config,
  secrets: { [API_KEY]: KEY },
  wrongSecrets: { [API_KEY]: WRONG_KEY },
  badConfig: { ...config, baseUrl: 'http://sms.example.com' },
  prepare: stubProvider,
});

const context = (secrets: Record<string, string> = { [API_KEY]: KEY }) => ({
  config,
  secrets,
  webhookSecret: null,
  clock,
});

describe('the stand-in gateway', () => {
  const gateway = () => standInAdapter.create({ ...context({}), config: {} }) as StandInGateway;

  it('records each message with its reference and the time, in order', async () => {
    const sms = gateway();
    await expect(sms.send({ to: '98765 43210', text: 'Your code is 1234' })).resolves.toEqual({
      providerRef: 'example-mock-1',
    });
    await sms.send({ to: '+91 91234 56789', text: 'Second' });
    expect(sms.sent()).toEqual([
      {
        to: '+919876543210',
        text: 'Your code is 1234',
        providerRef: 'example-mock-1',
        at: clock.now(),
      },
      { to: '+919123456789', text: 'Second', providerRef: 'example-mock-2', at: clock.now() },
    ]);
  });

  it('refuses a number outside India and an empty text, recording nothing', async () => {
    const sms = gateway();
    await expect(sms.send({ to: '+1 202 555 0143', text: 'Hello' })).rejects.toThrow(/Indian/);
    await expect(sms.send({ to: '9876543210', text: '   ' })).rejects.toThrow(/characters/);
    expect(sms.sent()).toEqual([]);
  });
});

describe('the HTTP adapter', () => {
  const signal = () => new AbortController().signal;
  const reasonOf = async (run: Promise<unknown>) =>
    run.then(
      () => 'passed',
      (error: unknown) => (error instanceof ProviderTestError ? error.reason : 'other'),
    );

  it('sends one message with the key, the sender id and its number in E.164', async () => {
    stubProvider();
    const sms = httpAdapter.create(context());
    await expect(sms.send({ to: '98765 43210', text: 'Your code is 1234' })).resolves.toEqual({
      providerRef: 'msg-1',
    });
    const [url, init] = provider.mock.calls[0]!;
    expect(url).toBe('https://sms.example.com/api/v1/messages');
    expect(init?.method).toBe('POST');
    expect(init?.redirect).toBe('error');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(String(init?.body))).toEqual({
      to: '+919876543210',
      text: 'Your code is 1234',
      sender: 'EXMPLE',
    });
  });

  it('tests by reading the account, with the signal it is given', async () => {
    stubProvider();
    const given = signal();
    await httpAdapter.test({ ...context(), signal: given });
    const [url, init] = provider.mock.calls[0]!;
    expect(url).toBe('https://sms.example.com/api/v1/account');
    expect(init?.method).toBe('GET');
    expect(init?.signal).toBe(given);
  });

  it('maps a refused key, a failed network, a timeout and an odd answer to safe reasons', async () => {
    const test = (answer: () => Promise<Response>, given = signal()) => {
      vi.stubGlobal('fetch', vi.fn(answer));
      return reasonOf(httpAdapter.test({ ...context(), signal: given }));
    };
    await expect(test(async () => json(403, {}))).resolves.toBe('credentials_refused');
    await expect(test(async () => json(500, {}))).resolves.toBe('unexpected_answer');
    await expect(test(async () => new Response('<html>'))).resolves.toBe('unexpected_answer');
    await expect(test(async () => json(200, { name: 'no id' }))).resolves.toBe('unexpected_answer');
    await expect(
      test(async () => {
        throw new TypeError('fetch failed');
      }),
    ).resolves.toBe('unreachable');
    const aborted = new AbortController();
    aborted.abort();
    await expect(
      test(async () => {
        throw new DOMException('aborted', 'AbortError');
      }, aborted.signal),
    ).resolves.toBe('timeout');
  });

  it('fails a send the provider refuses without the key in the error', async () => {
    stubProvider();
    const sms = httpAdapter.create(context({ [API_KEY]: WRONG_KEY }));
    const error = await sms.send({ to: '9876543210', text: 'Hello' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderTestError);
    expect((error as ProviderTestError).reason).toBe('credentials_refused');
    expect(String((error as Error).stack)).not.toContain(WRONG_KEY);
  });

  it('refuses an endpoint that is not https on a public host, and a bad sender id', () => {
    const parse = (over: Record<string, unknown>) =>
      httpAdapter.configSchema.safeParse({ ...config, ...over }).success;
    expect(parse({})).toBe(true);
    expect(parse({ baseUrl: 'http://sms.example.com' })).toBe(false);
    expect(parse({ baseUrl: 'https://localhost/api' })).toBe(false);
    expect(parse({ baseUrl: 'https://10.0.0.5/api' })).toBe(false);
    expect(parse({ senderId: 'abc' })).toBe(false);
  });

  it('cannot be tested without its key', async () => {
    await expect(reasonOf(httpAdapter.test({ ...context({}), signal: signal() }))).resolves.toBe(
      'secret_missing',
    );
  });
});
