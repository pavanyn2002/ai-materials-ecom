import { DEFAULT_EDITION } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import { domainsFor } from '@brand/config';
import { appDomains, loadConfig } from '../src/config';

const env = {
  DATABASE_URL: 'postgres://comms_rw:pw@localhost:5432/app',
  IDENTITY_URL: 'http://identity.internal',
  CORE_API_URL: 'http://core-api.internal',
  COMMS_CLIENT_ID: 'svc_01M4T0000000000000000000CO',
  COMMS_CLIENT_SECRET: 'x'.repeat(43),
  COMMS_HMAC_KEY: Buffer.alloc(32, 1).toString('base64'),
};
const TOPIC = 'arn:aws:sns:ap-south-1:123456789012:ses-events';

describe('loadConfig', () => {
  it("builds links on the deployment's own app addresses, else the brand's (FI-13)", () => {
    const unset = loadConfig(env);
    expect(unset.WEB_URL).toBeUndefined();
    expect(appDomains(unset)).toEqual(domainsFor('development'));
    expect(appDomains(loadConfig({ ...env, APP_ENV: 'staging' }))).toEqual(domainsFor('staging'));

    const set = loadConfig({
      ...env,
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
    // One address alone is enough; the others stay the brand's.
    expect(appDomains(loadConfig({ ...env, PRO_URL: 'https://pro.demo.example.org' }))).toEqual({
      ...domainsFor('development'),
      pro: 'https://pro.demo.example.org',
    });
    expect(() => loadConfig({ ...env, WEB_URL: 'not a url' })).toThrow(/WEB_URL/);
  });

  it('reads the edition, the default when unset, and refuses anything else (editions.md E1)', () => {
    expect(loadConfig(env).PLATFORM_EDITION).toBe(DEFAULT_EDITION);
    expect(loadConfig({ ...env, PLATFORM_EDITION: 'projects' }).PLATFORM_EDITION).toBe('projects');
    expect(() => loadConfig({ ...env, PLATFORM_EDITION: 'both' })).toThrow(/PLATFORM_EDITION/);
  });

  it('defaults to logging providers for local work', () => {
    expect(loadConfig(env)).toMatchObject({
      PORT: 4003,
      EMAIL_PROVIDER: 'log',
      SMS_PROVIDER: 'log',
      RETENTION_INTERVAL_MS: 3_600_000,
    });
    expect(() => loadConfig({ ...env, RETENTION_INTERVAL_MS: '999' })).toThrow(
      /RETENTION_INTERVAL_MS/,
    );
  });

  it('requires SES in production and a 32-byte key', () => {
    expect(() => loadConfig({ ...env, NODE_ENV: 'production' })).toThrow(/EMAIL_PROVIDER/);
    // Staging runs NODE_ENV=production with stand-in phone providers (ADR-0021).
    const staging = {
      ...env,
      NODE_ENV: 'production',
      APP_ENV: 'staging',
      EMAIL_PROVIDER: 'ses',
      SES_EVENTS_TOPIC_ARN: TOPIC,
      MAIL_DOMAIN: 'brand.example',
    };
    expect(loadConfig(staging).EMAIL_PROVIDER).toBe('ses');
    expect(() => loadConfig({ ...env, COMMS_HMAC_KEY: 'c2hvcnQ=' })).toThrow(/COMMS_HMAC_KEY/);
  });

  it('parses the finance alert list and refuses SMTP in production', () => {
    expect(
      loadConfig({ ...env, FINANCE_ALERT_EMAILS: 'a@brand.in, b@brand.in' }).FINANCE_ALERT_EMAILS,
    ).toEqual(['a@brand.in', 'b@brand.in']);
    expect(loadConfig(env).FINANCE_ALERT_EMAILS).toEqual([]);
    expect(() => loadConfig({ ...env, FINANCE_ALERT_EMAILS: 'not-an-email' })).toThrow(
      /FINANCE_ALERT_EMAILS/,
    );
    expect(() => loadConfig({ ...env, NODE_ENV: 'production', EMAIL_PROVIDER: 'smtp' })).toThrow(
      /EMAIL_PROVIDER/,
    );
  });

  it('pins SES events to one SNS topic whenever SES sends (SVC-14)', () => {
    const ses = { ...env, EMAIL_PROVIDER: 'ses', MAIL_DOMAIN: 'brand.example' };
    expect(() => loadConfig(ses)).toThrow(/SES_EVENTS_TOPIC_ARN/);
    expect(() => loadConfig({ ...ses, SES_EVENTS_TOPIC_ARN: 'arn:topic' })).toThrow(
      /SES_EVENTS_TOPIC_ARN/,
    );
    expect(() =>
      loadConfig({ ...ses, SES_EVENTS_TOPIC_ARN: 'arn:aws:sqs:ap-south-1:123456789012:q' }),
    ).toThrow(/SES_EVENTS_TOPIC_ARN/);
    expect(loadConfig({ ...ses, SES_EVENTS_TOPIC_ARN: TOPIC }).SES_EVENTS_TOPIC_ARN).toBe(TOPIC);
  });

  it('needs the mail domain with SES, so the sender setting stays within it (R2-75)', () => {
    const ses = { ...env, EMAIL_PROVIDER: 'ses', SES_EVENTS_TOPIC_ARN: TOPIC };
    expect(() => loadConfig(ses)).toThrow(/MAIL_DOMAIN/);
    expect(() => loadConfig({ ...ses, MAIL_DOMAIN: 'not a domain' })).toThrow(/MAIL_DOMAIN/);
    expect(loadConfig({ ...ses, MAIL_DOMAIN: 'brand.example' }).MAIL_DOMAIN).toBe('brand.example');
    expect(loadConfig(env).MAIL_DOMAIN).toBeUndefined();
  });

  it('keeps the phone stand-ins out of production, and the mock needs its webhook secret', () => {
    const prod = {
      ...env,
      NODE_ENV: 'production',
      EMAIL_PROVIDER: 'ses',
      SES_EVENTS_TOPIC_ARN: TOPIC,
      MAIL_DOMAIN: 'brand.example',
    };
    expect(() => loadConfig(prod)).toThrow(/SMS_PROVIDER[^]*WHATSAPP_PROVIDER/);
    expect(() => loadConfig({ ...env, WHATSAPP_PROVIDER: 'mock' })).toThrow(
      /MESSAGING_WEBHOOK_SECRET/,
    );
    expect(() =>
      loadConfig({ ...env, SMS_PROVIDER: 'mock', MESSAGING_WEBHOOK_SECRET: 's'.repeat(24) }),
    ).toThrow(/COMMS_DATA_KEY/);
    const mock = {
      ...env,
      SMS_PROVIDER: 'mock',
      MESSAGING_WEBHOOK_SECRET: 's'.repeat(24),
      COMMS_DATA_KEY: Buffer.alloc(32, 2).toString('base64'),
    };
    expect(loadConfig(mock)).toMatchObject({ SMS_PROVIDER: 'mock', APP_ENV: 'development' });
  });

  it('needs all three VAPID settings for web push', () => {
    expect(() => loadConfig({ ...env, PUSH_PROVIDER: 'webpush' })).toThrow(/VAPID/);
    const push = loadConfig({
      ...env,
      PUSH_PROVIDER: 'webpush',
      VAPID_PUBLIC_KEY: 'B'.repeat(87),
      VAPID_PRIVATE_KEY: 'p'.repeat(43),
      VAPID_SUBJECT: 'mailto:ops@brand.example',
    });
    expect(push.PUSH_PROVIDER).toBe('webpush');
  });
});
