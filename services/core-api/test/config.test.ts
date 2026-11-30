import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';

const env = {
  DATABASE_URL: 'postgres://core_api_rw:pw@localhost:5432/app',
  IDENTITY_URL: 'http://identity.internal',
  CORE_API_CLIENT_ID: 'svc_01M4T0000000000000000000CA',
  CORE_API_CLIENT_SECRET: 'x'.repeat(43),
  MEDIA_BUCKET: 'brand-media',
  MEDIA_PUBLIC_BASE_URL: 'http://localhost:4566/brand-media',
  CORE_API_DATA_KEY: Buffer.alloc(32, 1).toString('base64'),
  CORE_API_HMAC_KEY: Buffer.alloc(32, 2).toString('base64'),
};

describe('loadConfig', () => {
  it('applies defaults', () => {
    expect(loadConfig(env)).toMatchObject({
      PORT: 4002,
      NODE_ENV: 'development',
      LOG_LEVEL: 'info',
    });
  });

  it('names missing variables without echoing values', () => {
    expect(() => loadConfig({ ...env, IDENTITY_URL: undefined })).toThrow(/IDENTITY_URL/);
    expect(() => loadConfig({ ...env, MEDIA_BUCKET: undefined })).toThrow(/MEDIA_BUCKET/);
    expect(() => loadConfig({ ...env, CORE_API_CLIENT_SECRET: 'short' })).toThrow(
      /CORE_API_CLIENT_SECRET/,
    );
  });

  it('refuses the mock verification provider in production, not in staging', () => {
    const prod = { ...env, NODE_ENV: 'production', APP_ENV: 'production' };
    expect(() => loadConfig(prod)).toThrow(/VERIFICATION_PROVIDER/);
    expect(loadConfig({ ...prod, APP_ENV: 'staging' }).VERIFICATION_PROVIDER).toBe('mock');
  });

  it('drafts with the mock AI locally, never in production, and needs a key for the API (ai-gateway.md §6)', () => {
    expect(loadConfig(env)).toMatchObject({ AI_PROVIDER: 'mock', AI_AWS_REGION: 'ap-south-1' });
    const prod = {
      ...env,
      NODE_ENV: 'production',
      APP_ENV: 'production',
      VERIFICATION_PROVIDER: undefined,
    };
    expect(() => loadConfig(prod)).toThrow(/AI_PROVIDER/);
    expect(() => loadConfig({ ...prod, AI_PROVIDER: 'bedrock' })).not.toThrow(/AI_PROVIDER/);
    expect(() => loadConfig({ ...prod, AI_PROVIDER: 'off' })).not.toThrow(/AI_PROVIDER/);
    expect(() => loadConfig({ ...env, AI_PROVIDER: 'anthropic' })).toThrow(/ANTHROPIC_API_KEY/);
    expect(
      loadConfig({ ...env, AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'k'.repeat(40) })
        .AI_PROVIDER,
    ).toBe('anthropic');
  });

  it('transcribes with the mock locally, never in production (ai-quote-drafts.md §6)', () => {
    expect(loadConfig(env).TRANSCRIPTION_PROVIDER).toBe('mock');
    const prod = { ...env, NODE_ENV: 'production', APP_ENV: 'production' };
    // Unset in production: off, so production boots without the variable.
    expect(() => loadConfig(prod)).not.toThrow(/TRANSCRIPTION_PROVIDER/);
    const staging = { ...prod, APP_ENV: 'staging' };
    expect(loadConfig(staging).TRANSCRIPTION_PROVIDER).toBe('off');
    expect(() => loadConfig({ ...prod, TRANSCRIPTION_PROVIDER: 'mock' })).toThrow(
      /TRANSCRIPTION_PROVIDER/,
    );
    expect(loadConfig({ ...staging, TRANSCRIPTION_PROVIDER: 'mock' }).TRANSCRIPTION_PROVIDER).toBe(
      'mock',
    );
  });

  it('refuses the mock video provider in production too (scheduling.md Q1)', () => {
    const prod = { ...env, NODE_ENV: 'production', APP_ENV: 'production' };
    expect(() => loadConfig(prod)).toThrow(/VIDEO_PROVIDER/);
    expect(loadConfig({ ...prod, APP_ENV: 'staging' }).VIDEO_LINK_BASE_URL).toBe(
      'http://localhost:3000',
    );
  });

  it('needs the service account, its key and the organiser with Google Meet (video-meetings.md §6)', () => {
    const google = { ...env, VIDEO_PROVIDER: 'google' };
    for (const name of [
      'GOOGLE_CALENDAR_SA_EMAIL',
      'GOOGLE_CALENDAR_SA_PRIVATE_KEY',
      'GOOGLE_CALENDAR_USER',
    ]) {
      expect(() => loadConfig(google)).toThrow(new RegExp(`${name}: required with google`));
    }
    const configured = {
      ...google,
      GOOGLE_CALENDAR_SA_EMAIL: 'meetings-bot@brand-platform.iam.gserviceaccount.com',
      GOOGLE_CALENDAR_SA_PRIVATE_KEY: 'k'.repeat(120),
      GOOGLE_CALENDAR_USER: 'meetings@brand.example',
    };
    expect(loadConfig(configured)).toMatchObject({
      VIDEO_PROVIDER: 'google',
      GOOGLE_CALENDAR_ID: 'primary',
    });
    const prod = { ...configured, NODE_ENV: 'production', APP_ENV: 'production' };
    expect(() => loadConfig(prod)).not.toThrow(/VIDEO_PROVIDER/);
  });

  it('needs a secret with each lead webhook mock, and refuses the mocks in production (crm.md §11)', () => {
    expect(() => loadConfig({ ...env, LEAD_ADS_PROVIDER: 'mock' })).toThrow(
      /LEAD_ADS_WEBHOOK_SECRET/,
    );
    const calls = { ...env, CALL_PROVIDER: 'mock', CALL_WEBHOOK_SECRET: 'x'.repeat(24) };
    expect(loadConfig(calls).CALL_PROVIDER).toBe('mock');
    const prod = { ...calls, NODE_ENV: 'production', APP_ENV: 'production' };
    expect(() => loadConfig(prod)).toThrow(/CALL_PROVIDER: mock is not allowed/);
  });

  it('needs a secret with the e-sign mock, and refuses it in production (milestones.md §5)', () => {
    expect(() => loadConfig({ ...env, ESIGN_PROVIDER: 'mock' })).toThrow(/ESIGN_WEBHOOK_SECRET/);
    const esign = { ...env, ESIGN_PROVIDER: 'mock', ESIGN_WEBHOOK_SECRET: 'x'.repeat(24) };
    expect(loadConfig(esign).ESIGN_PROVIDER).toBe('mock');
    expect(
      loadConfig({ ...esign, NODE_ENV: 'production', APP_ENV: 'staging' }).ESIGN_PROVIDER,
    ).toBe('mock');
    const prod = { ...esign, NODE_ENV: 'production', APP_ENV: 'production' };
    expect(() => loadConfig(prod)).toThrow(/ESIGN_PROVIDER: mock is not allowed/);
  });

  it('needs the carrier secret and refuses the mock in production (logistics.md)', () => {
    expect(loadConfig(env).LOGISTICS_PROVIDER).toBeUndefined();
    expect(() => loadConfig({ ...env, LOGISTICS_PROVIDER: 'mock' })).toThrow(
      /LOGISTICS_WEBHOOK_SECRET/,
    );
    const mock = { ...env, LOGISTICS_PROVIDER: 'mock', LOGISTICS_WEBHOOK_SECRET: 'x'.repeat(24) };
    expect(loadConfig(mock).LOGISTICS_PROVIDER).toBe('mock');
    expect(() => loadConfig({ ...mock, NODE_ENV: 'production', APP_ENV: 'production' })).toThrow(
      /LOGISTICS_PROVIDER: mock is not allowed/,
    );
    expect(() => loadConfig({ ...env, LOGISTICS_PROVIDER: 'other' })).toThrow(/LOGISTICS_PROVIDER/);
  });

  it('reads provider secrets from the environment only off AWS (adaptability.md §8)', () => {
    expect(loadConfig(env).PROVIDER_SECRETS).toBe('env');
    const staging = { ...env, NODE_ENV: 'production', APP_ENV: 'staging' };
    expect(loadConfig(staging).PROVIDER_SECRETS).toBe('aws');
    expect(() => loadConfig({ ...staging, PROVIDER_SECRETS: 'env' })).toThrow(
      /PROVIDER_SECRETS: env is not allowed/,
    );
  });
});
