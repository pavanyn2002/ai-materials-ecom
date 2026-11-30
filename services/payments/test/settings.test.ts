// Payments' tax settings from core-api's register (docs/design/configuration.md §6, §10 S2): the
// fee SAC and the invoice series read at the release, a layout or prefix change applying from the
// next 1 April, the 194-O ceiling from the register, the rows a release was priced with kept with
// it, and nothing issued when the register cannot be read (fail closed).
import { AppError } from '@platform/kernel';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { holds, payouts, releaseBreakdowns } from '../src/db/schema';
import { formatNumber } from '../src/invoices/invoices';
import { financialYearStart } from '../src/releases/breakdown';
import { createSettingsReader } from '../src/settings';
import { activePayee, fundedHold, releaseHold, WORKED } from './fixtures';
import { startHarness, type Harness } from './harness';
import { fakeSettings } from './settings-fixtures';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const DAY = 86_400_000;
const TDS = 'tax.tds.ecommerce.rate_bps';
/** The TDS row core-api's migration seeds (null here: the fake's shipped value). */
const SEEDED_TDS = { key: TDS, rowId: null, value: 10 };

const holdRow = async (id: string) =>
  (await h.service.db.select().from(holds).where(eq(holds.id, id)))[0];

/** Every connection to Payments' database inside a transaction, at each read of the register. */
function watchTransactions(): number[] {
  const open: number[] = [];
  h.settings.onCall = async () => {
    const res = await h.service.pool.query<{ n: number }>(
      "select count(*)::int as n from pg_stat_activity where datname = current_database() and state like 'idle in transaction%'",
    );
    open.push(res.rows[0]?.n ?? 0);
  };
  return open;
}

const numbers = async (holdId: string) =>
  (
    (await h.client('finance-1').GET('/v1/invoices', { params: { query: { holdId } } })).data
      ?.invoices ?? []
  ).map((i) => [i.number, i.sacCode]);

describe('the reader (configuration.md §6)', () => {
  it('caches an instant already past, asks again for a later one, and fails closed', async () => {
    const fake = fakeSettings();
    const now = new Date('2026-10-13T06:00:00Z');
    const reader = createSettingsReader({ source: fake.source, clock: { now: () => now } });
    expect(await reader.text('invoice.fees.sac', now)).toBe('998599');
    expect(await reader.text('invoice.fees.sac', now)).toBe('998599');
    expect(fake.calls).toBe(1);
    await reader.text('invoice.fees.sac', new Date(now.getTime() + 60_000));
    await reader.text('invoice.fees.sac', new Date(now.getTime() + 60_000));
    expect(fake.calls).toBe(3);
    // Past instants within one minute share a read, per key (M3).
    await reader.text('invoice.fees.sac', new Date('2026-10-13T05:58:10Z'));
    await reader.text('invoice.fees.sac', new Date('2026-10-13T05:58:50Z'));
    await reader.series('commission', new Date('2026-10-13T05:58:20Z'));
    expect(fake.calls).toBe(5);
    fake.down = true;
    await expect(reader.text('invoice.fees.sac', new Date(0))).rejects.toMatchObject({
      code: 'SETTINGS_UNAVAILABLE',
      status: 503,
    });
    fake.down = false;
    await expect(reader.paise('invoice.fees.sac', new Date(1))).rejects.toBeInstanceOf(AppError);
    await expect(reader.text('no.such.key', new Date(1))).rejects.toMatchObject({
      code: 'SETTINGS_UNAVAILABLE',
    });
  });

  it('fills a layout within Rule 46, and starts the financial year at midnight IST on 1 April', () => {
    expect(formatNumber('{prefix}/{fy}/{seq:6}', 'CM', '2026-27', 1)).toBe('CM/2627/000001');
    expect(formatNumber('{fy}-{prefix}{seq:4}', 'INV', '2027-28', 12)).toBe('2728-INV0012');
    expect(() => formatNumber('{prefix}/{fy}/{seq:6}', 'ABCDEFGH', '2026-27', 1)).toThrow(/layout/);
    expect(financialYearStart(new Date('2026-10-13T06:00:00Z')).toISOString()).toBe(
      '2026-03-31T18:30:00.000Z',
    );
  });
});

describe('invoices from the register (configuration.md §10 S2)', () => {
  it('takes the fee SAC in force, and a new layout and prefix only from the next 1 April', async () => {
    // Drafted mid-year: in force from November for documents, but a series keeps its year.
    const november = new Date('2026-11-01T00:00:00+05:30');
    h.settings.rows.push(
      { key: 'invoice.series.pattern', value: '{fy}-{prefix}-{seq:5}', from: november },
      { key: 'invoice.series.commission.prefix', value: 'COM', from: november },
      { key: 'invoice.fees.sac', value: '998365', from: november },
    );
    await activePayee(h);
    const first = await fundedHold(h, 11_800_000n);
    await releaseHold(h, 'svc-projects', first.hold.id, WORKED);
    expect(await numbers(first.hold.id)).toEqual([['CM/2627/000001', '998599']]);

    h.clock.set(new Date('2026-12-01T06:00:00Z'));
    const second = await fundedHold(h, 11_800_000n);
    await releaseHold(h, 'svc-projects', second.hold.id, WORKED);
    expect(await numbers(second.hold.id)).toEqual([['CM/2627/000002', '998365']]);

    h.clock.set(new Date('2027-04-01T06:00:00Z'));
    const third = await fundedHold(h, 11_800_000n);
    await releaseHold(h, 'svc-projects', third.hold.id, WORKED);
    expect(await numbers(third.hold.id)).toEqual([['2728-COM-00001', '998365']]);
  });

  it('keeps the rows the release was priced with, and replays without them mattering', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    const settingRefs = [SEEDED_TDS];
    const res = await releaseHold(h, 'svc-projects', hold.id, { ...WORKED, settingRefs });
    expect(res.response.status).toBe(200);
    const [row] = await h.service.db
      .select()
      .from(releaseBreakdowns)
      .where(eq(releaseBreakdowns.holdId, hold.id));
    expect(JSON.parse(row!.lines.settingRefs!)).toEqual(settingRefs);
    expect((await releaseHold(h, 'svc-projects', hold.id, WORKED)).response.status).toBe(200);
  });

  it('issues nothing, and releases nothing, when the register cannot be read', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    // A new instant: a value already read at a past one is final and stays cached.
    h.clock.advance(60_000);
    h.settings.down = true;
    const res = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    expect(res.response.status).toBe(503);
    expect(res.error?.error.code).toBe('SETTINGS_UNAVAILABLE');
    expect(await numbers(hold.id)).toEqual([]);
    h.settings.down = false;
    expect((await releaseHold(h, 'svc-projects', hold.id, WORKED)).response.status).toBe(200);
  });

  it('checks a 194-O exemption against the ceiling in force', async () => {
    await activePayee(h);
    const exempt = {
      ...WORKED,
      tdsPaise: '0',
      commissionPaise: '1010000',
      tdsExemptReason: 'below_5_lakh_individual' as const,
    };
    // A lower ceiling from tomorrow: today's release is exempt under ₹5 lakh, tomorrow's is not.
    const tomorrow = new Date(h.clock.now().getTime() + 86_400_000);
    h.settings.rows.push({
      key: 'tax.tds.ecommerce.exemption_ceiling_paise',
      value: 1_000_000,
      from: tomorrow,
    });
    const today = await fundedHold(h, 11_800_000n);
    const allowed = await releaseHold(h, 'svc-projects', today.hold.id, exempt);
    expect(allowed.response.status).toBe(200);
    h.clock.set(new Date(tomorrow.getTime() + 60_000));
    const next = await fundedHold(h, 11_800_000n);
    const refused = await releaseHold(h, 'svc-projects', next.hold.id, exempt);
    expect(refused.error?.error.code).toBe('TDS_EXEMPTION_NOT_APPLICABLE');
  });
});

describe('the rows a breakdown was priced with (configuration.md §6)', () => {
  const schedule = (holdId: string, at: Date, breakdown: object) =>
    h.client('svc-projects').PATCH('/v1/holds/{holdId}/auto-release', {
      params: { path: { holdId } },
      body: { autoReleaseAt: at.toISOString(), breakdown: breakdown as typeof WORKED },
    });

  it('parks an auto-release priced before a new row came into force, for core-api to price afresh', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    // Completed today, priced with the seeded TDS row; released in seven days.
    const atCompletion = { ...WORKED, settingRefs: [SEEDED_TDS] };
    const due = new Date(h.clock.now().getTime() + 7 * DAY);
    expect((await schedule(hold.id, due, atCompletion)).response.status).toBe(200);
    // Finance's new TDS rate starts tomorrow: between the completion and the release.
    const newRow = { key: TDS, value: 20, from: new Date(h.clock.now().getTime() + DAY) };
    h.settings.rows.push({ ...newRow, id: 'cfv_new' });

    h.clock.advance(7 * DAY);
    const open = watchTransactions();
    expect(await h.services.releases.releaseDue()).toBe(0);
    expect(await holdRow(hold.id)).toMatchObject({ status: 'held' });
    expect((await holdRow(hold.id))?.autoReleaseError).toMatch(/^SETTING_REF_INVALID/);

    // A release still priced with the old row is refused; core-api's sweep prices it afresh.
    const stale = await releaseHold(h, 'svc-projects', hold.id, atCompletion);
    expect(stale.error?.error.code).toBe('SETTING_REF_INVALID');
    const repriced = {
      ...WORKED,
      tdsPaise: '20000',
      settingRefs: [{ key: TDS, rowId: 'cfv_new', value: 20 }],
    };
    expect((await releaseHold(h, 'svc-projects', hold.id, repriced)).response.status).toBe(200);
    const [payout] = await h.service.db.select().from(payouts).where(eq(payouts.holdId, hold.id));
    expect(payout?.amountPaise).toBe(10_550_000n);
    // core-api was read before each transaction opened, never inside one (M3).
    expect(open.length).toBeGreaterThan(0);
    expect(open.every((n) => n === 0)).toBe(true);
  });

  it('refuses to schedule with a row that is not the one in force', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    const forged = { ...WORKED, settingRefs: [{ key: TDS, rowId: 'cfv_other', value: 10 }] };
    const res = await schedule(hold.id, new Date(h.clock.now().getTime() + DAY), forged);
    expect(res.error?.error.code).toBe('SETTING_REF_INVALID');
  });

  it('reads the SACs, the series and the ceiling before the release transaction opens', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    // A minute nothing has read yet, so every value is asked for.
    h.clock.advance(10 * 60_000);
    const before = h.settings.calls;
    const open = watchTransactions();
    const exempt = {
      ...WORKED,
      tdsPaise: '0',
      commissionPaise: '1010000',
      tdsExemptReason: 'below_5_lakh_individual' as const,
    };
    expect((await releaseHold(h, 'svc-projects', hold.id, exempt)).response.status).toBe(200);
    expect(h.settings.calls).toBeGreaterThan(before);
    expect(open.every((n) => n === 0)).toBe(true);
  });

  it('refuses a SAC that is not 4 to 8 digits, from the breakdown or the register', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    const res = await releaseHold(h, 'svc-projects', hold.id, {
      ...WORKED,
      serviceSacCode: '99AB',
    });
    expect(res.error?.error.code).toBe('VALIDATION_FAILED');

    const later = new Date(h.clock.now().getTime() + 60 * 60_000);
    h.settings.rows.push({ key: 'invoice.fees.sac', value: '99', from: later });
    h.clock.set(later);
    const bad = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    expect(bad.error?.error.code).toBe('SAC_INVALID');
    expect(await numbers(hold.id)).toEqual([]);
  });
});
