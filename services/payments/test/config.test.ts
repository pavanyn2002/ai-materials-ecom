import { DEFAULT_EDITION } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';

const env = {
  DATABASE_URL: 'postgres://payments_rw:pw@localhost:5432/app',
  IDENTITY_URL: 'http://identity.internal',
  PAYMENTS_CLIENT_ID: 'svc_01M4T0000000000000000000PY',
  PAYMENTS_CLIENT_SECRET: 'x'.repeat(43),
  MOCK_WEBHOOK_SECRET: 'm'.repeat(32),
  PAYMENTS_DATA_KEY: Buffer.alloc(32, 1).toString('base64'),
  PAYMENTS_HMAC_KEY: Buffer.alloc(32, 2).toString('base64'),
};

describe('loadConfig', () => {
  it('reads the edition, the default when unset, and refuses anything else (editions.md E1)', () => {
    expect(loadConfig(env).PLATFORM_EDITION).toBe(DEFAULT_EDITION);
    expect(loadConfig({ ...env, PLATFORM_EDITION: 'materials' }).PLATFORM_EDITION).toBe(
      'materials',
    );
    expect(() => loadConfig({ ...env, PLATFORM_EDITION: 'all' })).toThrow(/PLATFORM_EDITION/);
  });

  it('applies defaults and names missing variables', () => {
    expect(loadConfig(env).PORT).toBe(4004);
    expect(() => loadConfig({ ...env, IDENTITY_URL: undefined })).toThrow(/IDENTITY_URL/);
  });

  it('needs the data key and the hash key, 32 bytes each (SVC-13)', () => {
    expect(() => loadConfig({ ...env, PAYMENTS_DATA_KEY: undefined })).toThrow(/PAYMENTS_DATA_KEY/);
    expect(() => loadConfig({ ...env, PAYMENTS_HMAC_KEY: undefined })).toThrow(/PAYMENTS_HMAC_KEY/);
    const short = Buffer.alloc(16, 1).toString('base64');
    expect(() => loadConfig({ ...env, PAYMENTS_DATA_KEY: short })).toThrow(/32 bytes/);
    expect(loadConfig(env).RETENTION_INTERVAL_MS).toBe(3_600_000);
  });

  it('takes RECONCILE_TODAY for local rehearsals only', () => {
    expect(loadConfig(env).RECONCILE_TODAY).toBe(false);
    expect(loadConfig({ ...env, RECONCILE_TODAY: 'true' }).RECONCILE_TODAY).toBe(true);
    const staging = { ...env, NODE_ENV: 'production', APP_ENV: 'staging', RECONCILE_TODAY: 'true' };
    expect(() => loadConfig(staging)).toThrow(/RECONCILE_TODAY/);
  });

  it('takes MOCK_AUTO_CONFIRM with the mock aggregator only', () => {
    expect(loadConfig(env).MOCK_AUTO_CONFIRM).toBe(false);
    expect(loadConfig({ ...env, MOCK_AUTO_CONFIRM: 'true' }).MOCK_AUTO_CONFIRM).toBe(true);
    expect(() =>
      loadConfig({ ...env, PAYMENTS_PROVIDER: 'razorpay', MOCK_AUTO_CONFIRM: 'true' }),
    ).toThrow(/MOCK_AUTO_CONFIRM/);
  });

  it('refuses the mock aggregator in production and needs its webhook secret', () => {
    expect(loadConfig(env).PAYMENTS_PROVIDER).toBe('mock');
    expect(() => loadConfig({ ...env, NODE_ENV: 'production' })).toThrow(
      /not allowed in production/,
    );
    expect(() => loadConfig({ ...env, NODE_ENV: 'production', APP_ENV: 'production' })).toThrow(
      /not allowed in production/,
    );
    // Staging also runs NODE_ENV=production, and may use the mock until Razorpay keys exist.
    const staging = loadConfig({ ...env, NODE_ENV: 'production', APP_ENV: 'staging' });
    expect(staging.PAYMENTS_PROVIDER).toBe('mock');
    expect(() => loadConfig({ ...env, MOCK_WEBHOOK_SECRET: undefined })).toThrow(
      /MOCK_WEBHOOK_SECRET/,
    );
  });

  it('reads provider secrets from the environment only off AWS (adaptability.md §8)', () => {
    expect(loadConfig(env).PROVIDER_SECRETS).toBeUndefined();
    const staging = { ...env, NODE_ENV: 'production', APP_ENV: 'staging' };
    expect(loadConfig({ ...staging, PROVIDER_SECRETS: 'aws' }).PROVIDER_SECRETS).toBe('aws');
    expect(() => loadConfig({ ...staging, PROVIDER_SECRETS: 'env' })).toThrow(
      /PROVIDER_SECRETS: env is not allowed/,
    );
  });

  it('needs every Razorpay secret when Razorpay is chosen', () => {
    const razorpay = { ...env, PAYMENTS_PROVIDER: 'razorpay', NODE_ENV: 'production' };
    expect(() => loadConfig(razorpay)).toThrow(/RAZORPAY_KEY_ID/);
    const full = {
      ...razorpay,
      RAZORPAY_KEY_ID: 'rzp_live_x',
      RAZORPAY_KEY_SECRET: 'secret',
      RAZORPAY_WEBHOOK_SECRET: 'w'.repeat(32),
    };
    expect(loadConfig(full).PAYMENTS_PROVIDER).toBe('razorpay');
  });

  it('has no escrow bank by default, and refuses the mock one in production (bank-escrow.md)', () => {
    expect(loadConfig(env).ESCROW_BANK_PROVIDER).toBe('none');
    const mock = { ...env, ESCROW_BANK_PROVIDER: 'mock' };
    expect(() => loadConfig(mock)).toThrow(/ESCROW_MOCK_WEBHOOK_SECRET/);
    const signed = { ...mock, ESCROW_MOCK_WEBHOOK_SECRET: 'e'.repeat(32) };
    expect(loadConfig(signed).ESCROW_BANK_PROVIDER).toBe('mock');
    expect(() =>
      loadConfig({
        ...signed,
        NODE_ENV: 'production',
        APP_ENV: 'production',
        PAYMENTS_PROVIDER: 'razorpay',
        RAZORPAY_KEY_ID: 'rzp_live_x',
        RAZORPAY_KEY_SECRET: 'secret',
        RAZORPAY_WEBHOOK_SECRET: 'w'.repeat(32),
      }),
    ).toThrow(/ESCROW_BANK_PROVIDER: mock is not allowed in production/);
  });
});
