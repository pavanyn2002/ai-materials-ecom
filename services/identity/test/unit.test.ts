import { createCipheriv } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { testSigningKey } from './harness';
import { domainsFor } from '@brand/config';
import { appDomains, loadConfig, staffSsoConfig, testHooks } from '../src/config';
import { normaliseContact } from '../src/contact';
import { createCrypto, otpCode, randomToken, sha256 } from '../src/crypto';
import { logMessenger } from '../src/messenger';
import { orgRolePermissions } from '../src/roles';
import { maskContact } from '../src/mask';
import { deviceName } from '../src/device';

const KEY_A = Buffer.alloc(32, 1).toString('base64');
const KEY_B = Buffer.alloc(32, 2).toString('base64');
const baseEnv = {
  DATABASE_URL: 'postgres://identity_rw:pw@localhost:5432/app',
  IDENTITY_HMAC_KEY: KEY_A,
  IDENTITY_DATA_KEY: KEY_B,
  IDENTITY_SIGNING_KEY: Buffer.from(testSigningKey()).toString('base64'),
};

describe('loadConfig', () => {
  it('applies defaults', () => {
    expect(loadConfig(baseEnv)).toMatchObject({
      NODE_ENV: 'development',
      PORT: 4001,
      OTP_SENDER: 'log',
      RETENTION_INTERVAL_MS: 3_600_000,
    });
  });

  it("builds links on the deployment's own app addresses, else the brand's (FI-13)", () => {
    const unset = loadConfig(baseEnv);
    expect(unset.WEB_URL).toBeUndefined();
    expect(appDomains(unset)).toEqual(domainsFor('development'));
    const set = loadConfig({
      ...baseEnv,
      WEB_URL: 'https://demo.example.org',
      PRO_URL: 'https://pro.demo.example.org',
      SELLER_URL: 'https://seller.demo.example.org',
      OPS_URL: 'https://ops.demo.example.org',
    });
    expect(appDomains(set)).toEqual({
      ...domainsFor('development'),
      web: 'https://demo.example.org',
      pro: 'https://pro.demo.example.org',
      seller: 'https://seller.demo.example.org',
      ops: 'https://ops.demo.example.org',
    });
    expect(() => loadConfig({ ...baseEnv, SELLER_URL: 'not a url' })).toThrow(/SELLER_URL/);
  });

  it('fails fast and names the problem without echoing values', () => {
    expect(() => loadConfig({ ...baseEnv, IDENTITY_HMAC_KEY: 'c2hvcnQ=' })).toThrow(
      /IDENTITY_HMAC_KEY: must be 32 bytes, base64/,
    );
    expect(() => loadConfig({ IDENTITY_HMAC_KEY: KEY_A })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...baseEnv, IDENTITY_SIGNING_KEY: 'bm90IGEga2V5' })).toThrow(
      /IDENTITY_SIGNING_KEY: must be a base64-encoded PKCS#8 PEM/,
    );
  });

  it('raises the per-IP code limit outside production only', () => {
    expect(loadConfig({ ...baseEnv, OTP_IP_MAX_PER_HOUR: '1000' }).OTP_IP_MAX_PER_HOUR).toBe(1000);
    expect(() =>
      loadConfig({ ...baseEnv, OTP_IP_MAX_PER_HOUR: '1000', APP_ENV: 'production' }),
    ).toThrow(/OTP_IP_MAX_PER_HOUR/);
  });

  it('allows the smoke-suite test hooks only in staging, and only in pairs', () => {
    const hooks = {
      OTP_TEST_CONTACTS: '+919990000001, smoke@Example.in',
      OTP_TEST_CODE: '246810',
      STAFF_TEST_EMAIL: 'smoke-staff@example.in',
      STAFF_TEST_SECRET: 's'.repeat(32),
    };
    const staging = loadConfig({ ...baseEnv, ...hooks, APP_ENV: 'staging' });
    expect(testHooks(staging)).toEqual({
      otpTestContacts: { values: new Set(['+919990000001', 'smoke@example.in']), code: '246810' },
      staffTestSignIn: { email: 'smoke-staff@example.in', secret: 's'.repeat(32) },
    });
    expect(testHooks(loadConfig(baseEnv))).toEqual({});
    for (const APP_ENV of ['development', 'production'])
      expect(() => loadConfig({ ...baseEnv, ...hooks, APP_ENV })).toThrow(
        /only allowed in staging/,
      );
    const { OTP_TEST_CODE: _code, ...noCode } = hooks;
    expect(() => loadConfig({ ...baseEnv, ...noCode, APP_ENV: 'staging' })).toThrow(/go together/);
    const shortSecret = { ...hooks, STAFF_TEST_SECRET: 'short', APP_ENV: 'staging' };
    expect(() => loadConfig({ ...baseEnv, ...shortSecret })).toThrow(/STAFF_TEST_SECRET/);
  });

  // R1-52: the local smoke run needs a second staff member, which the mock IdP cannot sign in.
  it('allows the staff test sign-in on the local stack too, never in production', () => {
    const staffHook = { STAFF_TEST_EMAIL: 'ops2@brand.example', STAFF_TEST_SECRET: 's'.repeat(32) };
    const local = loadConfig({ ...baseEnv, ...staffHook, APP_ENV: 'development' });
    expect(testHooks(local).staffTestSignIn?.email).toBe('ops2@brand.example');
    expect(() => loadConfig({ ...baseEnv, ...staffHook, APP_ENV: 'production' })).toThrow(
      /STAFF_TEST_EMAIL/,
    );
    expect(() =>
      loadConfig({ ...baseEnv, ...staffHook, APP_ENV: 'development', NODE_ENV: 'production' }),
    ).toThrow(/STAFF_TEST_EMAIL/);
  });

  it('refuses the logging OTP sender in production', () => {
    expect(() => loadConfig({ ...baseEnv, NODE_ENV: 'production' })).toThrow(/OTP_SENDER/);
    const comms = {
      ...baseEnv,
      NODE_ENV: 'production',
      OTP_SENDER: 'comms',
      CORE_API_URL: 'http://core-api.internal',
    };
    expect(() => loadConfig(comms)).toThrow(/COMMS_URL/);
    expect(loadConfig({ ...comms, COMMS_URL: 'http://comms.internal' }).OTP_SENDER).toBe('comms');
  });

  // pro-subscription.md P8: without core-api a vendor team would get the cap, not its plan's seats.
  it('requires core-api in production, for the settings and the team seats', () => {
    const prod = {
      ...baseEnv,
      NODE_ENV: 'production',
      OTP_SENDER: 'comms',
      COMMS_URL: 'http://comms.internal',
    };
    expect(() => loadConfig(prod)).toThrow(/CORE_API_URL is required in production/);
    const withCore = loadConfig({ ...prod, CORE_API_URL: 'http://core-api.internal' });
    expect(withCore.CORE_API_URL).toBe('http://core-api.internal');
    expect(loadConfig(baseEnv).CORE_API_URL).toBeUndefined();
  });

  it('allows a plain-HTTP staff IdP only outside production', () => {
    const sso = {
      ...baseEnv,
      STAFF_SSO_ISSUER: 'http://localhost:8090/default',
      STAFF_SSO_CLIENT_ID: 'ops',
      STAFF_SSO_CLIENT_SECRET: 'secret',
      STAFF_SSO_REDIRECT_URI: 'http://localhost:4001/v1/auth/staff/callback',
      STAFF_SSO_RETURN_URLS: 'http://localhost:3003/auth/callback',
      STAFF_EMAIL_DOMAINS: 'brand.example',
    };
    expect(loadConfig(sso).STAFF_SSO_ISSUER).toBe('http://localhost:8090/default');
    const prod = { ...sso, NODE_ENV: 'production', OTP_SENDER: 'comms', COMMS_URL: 'https://c.in' };
    expect(() => loadConfig(prod)).toThrow(/HTTPS/);
  });
});

describe('crypto', () => {
  const crypto = createCrypto({ hmacKey: KEY_A, dataKey: KEY_B });

  it('makes stable keyed lookup hashes', () => {
    expect(crypto.lookupHash('+919900000000')).toBe(crypto.lookupHash('+919900000000'));
    expect(crypto.lookupHash('+919900000000')).not.toBe(crypto.lookupHash('+919900000001'));
    expect(crypto.lookupHash('x')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('encrypts with a fresh IV each time and round-trips', () => {
    const a = crypto.encrypt('a@b.in');
    const b = crypto.encrypt('a@b.in');
    expect(a).not.toBe(b);
    expect(a.startsWith('v1.')).toBe(true);
    expect(crypto.decrypt(a)).toBe('a@b.in');
  });

  it('rejects tampered ciphertext', () => {
    const sealed = crypto.encrypt('a@b.in');
    const tampered = `${sealed.slice(0, -2)}${sealed.endsWith('A') ? 'B' : 'A'}=`;
    expect(() => crypto.decrypt(tampered)).toThrow();
    expect(() => crypto.decrypt('v2.abc')).toThrow(/version/);
  });

  // R1-52 (SVC-27): a 4-byte tag would be forgeable by trying 2^32 values, if it were accepted.
  it('refuses a truncated authentication tag, and opens what was sealed before the pin', () => {
    const raw = Buffer.from(KEY_B, 'base64');
    const iv = Buffer.alloc(12, 1);
    const short = createCipheriv('aes-256-gcm', raw, iv, { authTagLength: 4 });
    const body = Buffer.concat([short.update(''), short.final()]);
    expect(() =>
      crypto.decrypt(`v1.${Buffer.concat([iv, short.getAuthTag(), body]).toString('base64')}`),
    ).toThrow();
    const old = createCipheriv('aes-256-gcm', raw, iv);
    const sealed = Buffer.concat([old.update('a@b.in', 'utf8'), old.final()]);
    expect(
      crypto.decrypt(`v1.${Buffer.concat([iv, old.getAuthTag(), sealed]).toString('base64')}`),
    ).toBe('a@b.in');
  });

  it('compares OTP digests in constant time', () => {
    const digest = crypto.otpDigest('otp_1', '123456');
    expect(crypto.otpMatches('otp_1', '123456', digest)).toBe(true);
    expect(crypto.otpMatches('otp_1', '123457', digest)).toBe(false);
    expect(crypto.otpMatches('otp_2', '123456', digest)).toBe(false);
  });

  it('generates tokens and codes of the right shape', () => {
    expect(randomToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(otpCode()).toMatch(/^\d{6}$/);
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('normaliseContact', () => {
  it('normalises Indian mobile numbers to E.164', () => {
    expect(normaliseContact('phone', '99000 00000')).toBe('+919900000000');
    expect(normaliseContact('phone', '+91-99000-00000')).toBe('+919900000000');
    expect(normaliseContact('phone', '+14155552671')).toBe('+14155552671');
  });

  it('rejects invalid numbers', () => {
    expect(normaliseContact('phone', '12345')).toBeNull();
    expect(normaliseContact('phone', 'abc')).toBeNull();
  });

  it('lowercases and trims emails and rejects invalid ones', () => {
    expect(normaliseContact('email', '  A@B.In ')).toBe('a@b.in');
    expect(normaliseContact('email', 'not-an-email')).toBeNull();
  });
});

describe('logMessenger', () => {
  it('prints codes and invitations for local development', async () => {
    const lines: string[] = [];
    const messenger = logMessenger((line) => lines.push(line));
    await messenger.sendOtp({
      kind: 'phone',
      to: '+919900000000',
      code: '123456',
      purpose: 'login',
    });
    await messenger.sendInvite({
      kind: 'email',
      to: 'a@b.in',
      orgName: 'Sharma Interiors',
      orgKind: 'vendor',
      role: 'member',
      inviterName: null,
      days: 7,
    });
    expect(lines).toEqual([
      '[dev otp] login code for phone +919900000000: 123456\n',
      '[dev invite] email a@b.in invited to Sharma Interiors as member\n',
    ]);
  });
});

describe('maskContact and roles', () => {
  it('masks non-Indian numbers keeping the first three and last four characters', () => {
    expect(maskContact('phone', '+14155552671')).toBe('+14•••••2671');
  });

  it('gives an unknown role no permissions', () => {
    expect(orgRolePermissions('emperor')).toEqual([]);
    expect(orgRolePermissions('owner')).toContain('org:manage');
  });
});

describe('staff sign-in configuration', () => {
  const sso = {
    STAFF_SSO_ISSUER: 'https://accounts.google.com',
    STAFF_SSO_CLIENT_ID: 'client',
    STAFF_SSO_CLIENT_SECRET: 'secret',
    STAFF_SSO_REDIRECT_URI: 'https://identity.example.in/v1/auth/staff/callback',
    STAFF_SSO_RETURN_URLS:
      'https://ops.example.in/auth/callback, https://ops.staging.example.in/auth/callback',
    STAFF_EMAIL_DOMAINS: 'Example.in',
    STAFF_SSO_REQUIRE_MFA: 'false',
  };

  it('is off unless an issuer is set', () => {
    expect(staffSsoConfig(loadConfig(baseEnv))).toBeUndefined();
  });

  it('parses lists and the MFA switch', () => {
    expect(staffSsoConfig(loadConfig({ ...baseEnv, ...sso }))).toMatchObject({
      allowedReturnUrls: [
        'https://ops.example.in/auth/callback',
        'https://ops.staging.example.in/auth/callback',
      ],
      emailDomains: ['example.in'],
      requireMfa: false,
      accountChooser: true,
    });
  });

  // R1-52: only the local mock IdP, which has no account chooser, may turn it off.
  it('keeps the account chooser on outside development', () => {
    const off = { ...baseEnv, ...sso, STAFF_SSO_ACCOUNT_CHOOSER: 'false' };
    expect(staffSsoConfig(loadConfig(off))?.accountChooser).toBe(false);
    expect(() => loadConfig({ ...off, NODE_ENV: 'production' })).toThrow(
      /STAFF_SSO_ACCOUNT_CHOOSER/,
    );
  });

  it('requires the rest once the issuer is set', () => {
    expect(() =>
      loadConfig({ ...baseEnv, STAFF_SSO_ISSUER: 'https://accounts.google.com' }),
    ).toThrow(/STAFF_SSO_ISSUER needs/);
  });
});

describe('a device', () => {
  it('is named by browser and system', () => {
    const android =
      'Mozilla/5.0 (Linux; Android 14; SM-A146B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36';
    const iphone =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
    expect(deviceName(android)).toBe('Chrome on Android');
    expect(deviceName(iphone)).toBe('Safari on iPhone');
    expect(deviceName(null)).toBe('Unknown device');
    expect(deviceName('curl/8.4')).toBe('Unknown device');
  });
});
