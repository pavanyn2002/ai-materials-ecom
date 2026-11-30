// Seller Hub's settings (configuration.md §10 S3): the values in force, each falling back to its
// shipped default when core-api cannot answer or answers something that is not one.
import { describe, expect, it, vi } from 'vitest';
import { HUB_SETTING_DEFAULTS, hubSettingsFrom, tdsSectionFrom } from '../src/lib/public-settings';
import { sampleBody } from '../src/lib/samples';

const CORE = 'http://core.test';
const answer = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe('hub settings', () => {
  it('reads the values in force, revalidating every minute', async () => {
    const fetchImpl = answer(200, {
      values: {
        'commerce.orders.accept_within_hours': 12,
        'commerce.release.after_delivery_days': 10,
        'commerce.samples.max_price_paise': 300_000,
        'network.kyc.turnaround_working_days': 3,
      },
    });
    await expect(hubSettingsFrom(CORE, fetchImpl)).resolves.toEqual({
      acceptHours: 12,
      releaseDays: 10,
      sampleMaxPaise: 300_000,
      kycWorkingDays: 3,
      proposalPhotos: 8,
    });
    expect(fetchImpl).toHaveBeenCalledWith('http://core.test/v1/settings/public', {
      next: { revalidate: 60 },
      signal: expect.any(AbortSignal),
    });
  });

  it('falls back to the shipped defaults, value by value', async () => {
    expect(HUB_SETTING_DEFAULTS).toEqual({
      acceptHours: 24,
      releaseDays: 7,
      sampleMaxPaise: 500_000,
      kycWorkingDays: 2,
      proposalPhotos: 8,
    });
    await expect(hubSettingsFrom(CORE, answer(503, {}))).resolves.toEqual(HUB_SETTING_DEFAULTS);
    const down = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    await expect(hubSettingsFrom(CORE, down)).resolves.toEqual(HUB_SETTING_DEFAULTS);
    const odd = answer(200, { values: { 'commerce.release.after_delivery_days': '9' } });
    await expect(hubSettingsFrom(CORE, odd)).resolves.toEqual(HUB_SETTING_DEFAULTS);
    // A proposal may be set to take no photos at all.
    const none = answer(200, { values: { 'catalogue.proposals.max_photos': 0 } });
    await expect(hubSettingsFrom(CORE, none)).resolves.toMatchObject({ proposalPhotos: 0 });
  });

  it('caps a sample at the setting in force', () => {
    const form = (samplePrice: string) => ({
      samplePrice,
      sampleStock: '10',
      sampleNextDay: '',
      sampleActive: 'on',
    });
    expect(sampleBody(form('3000.01'), 300_000)).toEqual({ error: 'sample_price' });
    expect(sampleBody(form('3000'), 300_000)).toMatchObject({ body: { pricePaise: '300000' } });
  });
});

describe('the TDS section a payout names (TC-02)', () => {
  it('is the register’s label, or null when core-api cannot answer or answers none', async () => {
    const label = (value: unknown) =>
      tdsSectionFrom(CORE, answer(200, { values: { 'tax.tds.ecommerce.section_label': value } }));
    await expect(label('s.393(1) Table Sl. 8(v) (ex 194-O)')).resolves.toBe(
      's.393(1) Table Sl. 8(v) (ex 194-O)',
    );
    await expect(label('194-O')).resolves.toBe('194-O');
    await expect(label(' ')).resolves.toBeNull();
    await expect(tdsSectionFrom(CORE, answer(503, {}))).resolves.toBeNull();
  });
});
