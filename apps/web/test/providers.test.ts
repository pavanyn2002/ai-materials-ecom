// The development stand-ins for the e-sign provider's and the aggregator's pages (project-home.md
// §6): they post the same signed webhooks the real providers would, and only return to our own
// customer area or to a Pro project page.
import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

const settings = vi.hoisted(() => ({
  current: {
    APP_ENV: 'development',
    CORE_API_URL: 'http://core.test',
    PAYMENTS_URL: 'http://payments.test' as string | undefined,
    MOCK_ESIGN_WEBHOOK_SECRET: 'e'.repeat(32) as string | undefined,
    MOCK_PAYMENTS_WEBHOOK_SECRET: 'p'.repeat(32) as string | undefined,
  },
}));
vi.mock('../src/lib/config', () => ({ env: () => settings.current }));

const providers = await import('../src/lib/mock-providers');

afterEach(() => {
  vi.unstubAllGlobals();
  settings.current = {
    ...settings.current,
    PAYMENTS_URL: 'http://payments.test',
    MOCK_ESIGN_WEBHOOK_SECRET: 'e'.repeat(32),
    MOCK_PAYMENTS_WEBHOOK_SECRET: 'p'.repeat(32),
  };
});

function recordFetch(ok = true) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: URL, init: RequestInit) => {
      calls.push({ url: url.toString(), init });
      return new Response('{}', { status: ok ? 200 : 500 });
    }),
  );
  return calls;
}

describe('the mock e-sign page', () => {
  it('posts a signed outcome to core-api', async () => {
    const calls = recordFetch();
    expect(providers.mockSigningEnabled()).toBe(true);
    expect(await providers.postSignature('env_pct_1', 'customer', 'signed')).toBe(true);
    const [call] = calls;
    expect(call?.url).toBe('http://core.test/v1/webhooks/esign/mock');
    const body = String(call?.init.body);
    const signature = (call?.init.headers as Record<string, string>)['x-mock-signature'];
    expect(signature).toBe(createHmac('sha256', 'e'.repeat(32)).update(body).digest('hex'));
    expect(JSON.parse(body).items[0]).toMatchObject({
      envelopeRef: 'env_pct_1',
      outcome: 'signed',
    });
  });

  it('does nothing without its secret', async () => {
    settings.current = { ...settings.current, MOCK_ESIGN_WEBHOOK_SECRET: undefined };
    expect(providers.mockSigningEnabled()).toBe(false);
    expect(await providers.postSignature('env_pct_1', 'vendor', 'declined')).toBe(false);
  });
});

describe('the mock aggregator page', () => {
  it('posts a signed capture to Payments', async () => {
    const calls = recordFetch(false);
    expect(providers.mockPaymentsEnabled()).toBe(true);
    expect(await providers.postCapture('order_mock_1', '106200')).toBe(false);
    const [call] = calls;
    expect(call?.url).toBe('http://payments.test/v1/webhooks/mock');
    const headers = call?.init.headers as Record<string, string>;
    const expected = createHmac('sha256', 'p'.repeat(32))
      .update(`${headers['x-mock-timestamp']}.${String(call?.init.body)}`)
      .digest('hex');
    expect(headers['x-mock-signature']).toBe(expected);
  });

  it('does nothing without Payments or its secret', async () => {
    settings.current = { ...settings.current, PAYMENTS_URL: undefined };
    expect(providers.mockPaymentsEnabled()).toBe(false);
    expect(await providers.postCapture('order_mock_1', '1')).toBe(false);
  });
});

describe('the mock aggregator’s mandate page', () => {
  it('posts a signed authorisation to Payments, and returns only to Pro’s plan or workspaces', async () => {
    const calls = recordFetch();
    expect(await providers.postMandateAuthorised('sub_mock_ab_000001')).toBe(true);
    const [call] = calls;
    expect(call?.url).toBe('http://payments.test/v1/webhooks/mock');
    const body = String(call?.init.body);
    const headers = call?.init.headers as Record<string, string>;
    expect(headers['x-mock-signature']).toBe(
      createHmac('sha256', 'p'.repeat(32))
        .update(`${headers['x-mock-timestamp']}.${body}`)
        .digest('hex'),
    );
    expect(JSON.parse(body)).toMatchObject({
      type: 'subscription.authenticated',
      data: { type: 'subscription.authenticated', providerSubscriptionRef: 'sub_mock_ab_000001' },
    });
    expect(providers.vendorMandateReturn('http://localhost:3001/plan')).toBe(
      'http://localhost:3001/plan',
    );
    expect(providers.vendorMandateReturn('http://localhost:3001/workspaces')).toBe(
      'http://localhost:3001/workspaces',
    );
    expect(providers.vendorMandateReturn('http://localhost:3001/money')).toBeNull();
    expect(providers.vendorMandateReturn('https://evil.example/plan')).toBeNull();
  });

  it('does nothing without its secret', async () => {
    settings.current = { ...settings.current, MOCK_PAYMENTS_WEBHOOK_SECRET: undefined };
    expect(await providers.postMandateAuthorised('sub_mock_ab_000001')).toBe(false);
  });
});

describe('the mock video provider’s join page', () => {
  it('is on everywhere but production, for a booking’s key only', () => {
    expect(providers.mockVideoEnabled()).toBe(true);
    settings.current = { ...settings.current, APP_ENV: 'production' };
    expect(providers.mockVideoEnabled()).toBe(false);
    settings.current = { ...settings.current, APP_ENV: 'development' };
    expect(providers.MOCK_MEETING_KEY.test('bkg_01M4T000000000000000000001')).toBe(true);
    expect(providers.MOCK_MEETING_KEY.test('provider-connection-test')).toBe(false);
    expect(providers.MOCK_MEETING_KEY.test('bkg_01M4T000000000000000000001/x')).toBe(false);
  });
});

describe('where a signer goes back to', () => {
  it('returns a vendor only to a Pro project page on Pro’s own domain', () => {
    const project = 'http://localhost:3001/projects/prj_01HZZZZZZZZZZZZZZZZZZZZZZZ';
    expect(providers.vendorReturn(project)).toBe(project);
    expect(providers.vendorReturn(`${project}?x=1`)).toBeNull();
    expect(
      providers.vendorReturn('https://evil.example/projects/prj_01HZZZZZZZZZZZZZZZZZZZZZZZ'),
    ).toBeNull();
    expect(providers.vendorReturn('http://localhost:3001/money')).toBeNull();
    expect(providers.vendorReturn('not a url')).toBeNull();
    expect(providers.vendorReturn(undefined)).toBeNull();
    expect(providers.returnPath('/account/projects/prj_1')).toBe('/account/projects/prj_1');
  });

  it('returns a vendor who paid from Pro only to the page it paid from', () => {
    const purchases = 'http://localhost:3001/projects/prj_01HZZZZZZZZZZZZZZZZZZZZZZZ/purchases';
    const hire = 'http://localhost:3001/machines/rqb_01HZZZZZZZZZZZZZZZZZZZZZZZ';
    expect(providers.vendorPaidReturn(purchases)).toBe(purchases);
    expect(providers.vendorPaidReturn(hire)).toBe(hire);
    expect(providers.vendorPaidReturn(`${hire}?x=1`)).toBeNull();
    expect(providers.vendorPaidReturn(hire.replace('localhost:3001', 'evil.example'))).toBeNull();
    expect(providers.vendorPaidReturn('http://localhost:3001/money')).toBeNull();
    expect(providers.vendorPaidReturn('/account/orders/chk_1')).toBeNull();
  });

  it('takes Pro’s address from PRO_URL where the install names one', () => {
    const before = settings.current;
    settings.current = { ...before, PRO_URL: 'https://pro.demo.example' } as typeof before;
    try {
      const project = 'https://pro.demo.example/projects/prj_01HZZZZZZZZZZZZZZZZZZZZZZZ';
      expect(providers.vendorReturn(project)).toBe(project);
      // The brand's own domain is no longer Pro here.
      expect(
        providers.vendorReturn('http://localhost:3001/projects/prj_01HZZZZZZZZZZZZZZZZZZZZZZZ'),
      ).toBeNull();
    } finally {
      settings.current = before;
    }
  });
});
