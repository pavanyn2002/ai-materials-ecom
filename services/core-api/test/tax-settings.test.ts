// Tax and money as settings (docs/design/configuration.md §10 S2, R2-73): the statutory rows the
// migration seeds; a new GST rate drafted by Finance, refused to its author, activated by a second
// person and applied only from its date; a dated TDS change and the rows a breakdown records (C3);
// SETTING_MISSING where no row covers a date (C6); Payments' keys through the internal read.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SETTING_DEFINITIONS } from '../src/app';
import {
  ECOM_TDS,
  GST_ALLOWED_RATES,
  GST_TCS,
  TDS_RATE,
  WITHHOLDING_HEADS,
} from '../src/modules/pricing';
import type { SettingDefinition } from '../src/modules/settings';
import { startHarness, type Harness } from './harness';
import { addPricingRule, previewDrafts } from './preview-helpers';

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

const DAY_MS = 86_400_000;
const from = (ms: number) => new Date(h.clock.now().getTime() + ms).toISOString();
const admin = () => h.client('staff-admin');
const finance = () => h.client('staff-settings-second');
const secondFinance = () => h.client('staff-tax-second');
const SEEDED = /^cfv_0000000000000000000R2730\d\d$/;
/**
 * Any task's seeded statutory row: R2-73's, R3-14's GST states, R3-15's levies, R3-17's heads, and
 * the product plan's TC-02 (the Income-tax Act 2025's mapping and the cash guard, migration 0159) and
 * TX-04's labour wage items (minimum wages, PF and ESI, migration 0205), and Phase FG's statutory
 * clocks and thresholds (FG-02's takedowns, FG-05's GSTR-1, FG-06's e-invoicing, FG-07's breaches).
 */
const SEEDED_BY_TASK = /^cfv_0000000000000000000(R\d{6}|TC\d{5}|TX\d{5}|FG\d{5})$/;
const CITE = 'Notification under test, 2026';

/** What migration 0134 seeds per head (R3-17): each shipped head's citation, name and return. */
const SEEDED_PER_HEAD: Record<string, readonly string[]> = {
  [ECOM_TDS]: ['regime', 'act', 'label', 'return_form'],
  // 194-O's section stays tax.tds.ecommerce.section_label for a release (held).
  [GST_TCS]: ['regime', 'act', 'section', 'label', 'return_form'],
};

/**
 * Where a statutory key's seeded rows are: its default scope, or, for a per-head key, the heads
 * 0134 seeds it for. Its other heads' scopes are held (the value is still the old key's or the
 * code's) or never read for that head's computation, so they have no row.
 */
const seededScopes = (d: SettingDefinition): string[] =>
  d.scopes.includes('default')
    ? ['default']
    : WITHHOLDING_HEADS.default
        .filter((head) => SEEDED_PER_HEAD[head]?.includes(d.key.replace('tax.withholding.', '')))
        .map((head) => `head:${head}`);

async function draft(key: string, value: unknown, validFrom: string) {
  const res = await finance().POST('/admin/settings/{key}/values', {
    params: { path: { key } },
    body: { value, validFrom, citation: CITE },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}
const activate = (id: string, who = secondFinance()) =>
  who.POST('/admin/settings/values/{id}/activate', { params: { path: { id } } });

async function configure() {
  for (const rule of [
    { kind: 'commission' as const, scope: 'default', rateBps: 1000 },
    { kind: 'platform_fee' as const, scope: 'default', amountPaise: '9900' },
  ]) {
    const res = await addPricingRule(h, admin(), { ...rule, effectiveFrom: from(0) });
    expect(res.response.status).toBe(201);
  }
  const rate = await admin().POST('/admin/pricing/tax-rates', {
    body: { code: '995411', rateBps: 1800, effectiveFrom: from(0) },
  });
  expect(rate.response.status).toBe(201);
}

const preview = (at: string) =>
  admin().POST('/admin/pricing/preview', {
    body: {
      scopes: ['default'],
      sacCode: '995411',
      lineAmountsPaise: ['10000000'],
      gstClassification: 'registered',
      interstate: false,
      payee: { hasPan: true, individualOrHuf: false, grossThisYearPaise: '0' },
      at,
    },
  });

describe('the statutory rows the migration seeds (C6, C10)', () => {
  it('covers every statutory key with its old constant, made by system and cited', async () => {
    const statutory = SETTING_DEFINITIONS.filter((d) => d.kind === 'statutory');
    expect(statutory.length).toBeGreaterThanOrEqual(12);
    for (const d of statutory) {
      for (const scope of seededScopes(d)) {
        const what = `${d.key} at ${scope}`;
        const ref = h.deps.settings.ref(d, h.clock.now(), scope);
        expect(ref.rowId, what).toMatch(SEEDED_BY_TASK);
        // The old constant is the default; a per-head key's default is ECOM_TDS's.
        if (scope !== `head:${GST_TCS}`) expect(ref.value, what).toEqual(d.default);
        const history = await finance().GET('/admin/settings/{key}/history', {
          params: { path: { key: d.key }, query: { scope } },
        });
        expect(history.data?.values[0], what).toMatchObject({
          status: 'active',
          createdBy: 'system',
          activatedBy: 'system',
          // Phase FG cites the rule first, then "Shipped default (FG-nn)".
          citation: expect.stringMatching(/(^|\. )Shipped default \((R\d|TC|TX|FG)-\d{2}\)/),
        });
      }
    }
  });
});

describe('a new GST rate (R2-73)', () => {
  it('is drafted by Finance, activated by a second person, and priced only from its date', async () => {
    await configure();
    const tomorrow = from(DAY_MS);
    const row = await draft(GST_ALLOWED_RATES.key, [0, 500, 1800, 4000], tomorrow);
    expect(row).toMatchObject({ status: 'draft', approval: 'two' });

    // C5: never its author; and a second person needs Finance's permission for a statutory key.
    expect((await activate(row.id, finance())).error?.error.code).toBe('SECOND_PERSON_REQUIRED');
    expect((await activate(row.id, h.client('staff-settings'))).response.status).toBe(403);
    // A6: a tax change is activated after a preview of this draft (adaptability.md §10.2).
    expect((await activate(row.id)).error?.error.code).toBe('PREVIEW_REQUIRED');
    await previewDrafts(h, { settings: [row.id] });
    const active = await activate(row.id);
    expect(active.data).toMatchObject({ status: 'active', validFrom: tomorrow });

    // 40% is not a rate in force today; from tomorrow it is.
    const today = await admin().POST('/admin/pricing/tax-rates', {
      body: { code: '995411', rateBps: 4000, effectiveFrom: from(0) },
    });
    expect(today.error?.error.code).toBe('GST_RATE_NOT_ALLOWED');
    const later = await admin().POST('/admin/pricing/tax-rates', {
      body: { code: '995411', rateBps: 4000, effectiveFrom: tomorrow },
    });
    expect(later.response.status, JSON.stringify(later.error)).toBe(201);
    // 12% left the list from tomorrow.
    const dropped = await admin().POST('/admin/pricing/tax-rates', {
      body: { code: '6907', rateBps: 1200, effectiveFrom: from(2 * DAY_MS) },
    });
    expect(dropped.error?.error.code).toBe('GST_RATE_NOT_ALLOWED');

    // A document dated before keeps 18%; one dated after takes 40%.
    const before = await preview(from(DAY_MS - 60_000));
    expect(before.data?.quote).toMatchObject({ gstPaise: '1800000' });
    const after = await preview(from(DAY_MS + 60_000));
    expect(after.data?.quote).toMatchObject({ gstPaise: '4000000' });
  });
});

describe('a dated TDS change (C3, C4)', () => {
  it('applies from its date, and each breakdown keeps the rows it used', async () => {
    await configure();
    const seeded = h.deps.settings.ref(TDS_RATE, h.clock.now());
    const row = await draft(TDS_RATE.key, 20, from(DAY_MS));
    await previewDrafts(h, { settings: [row.id] });
    expect((await activate(row.id)).response.status).toBe(200);

    const today = await preview(from(60_000));
    expect(today.data?.release).toMatchObject({ breakdown: { tdsPaise: '10000' } });
    const todayRefs = (today.data?.release as { breakdown: { settingRefs: unknown[] } }).breakdown
      .settingRefs;
    expect(todayRefs).toContainEqual({ key: TDS_RATE.key, rowId: seeded.rowId, value: 10 });

    const tomorrow = await preview(from(DAY_MS + 60_000));
    expect(tomorrow.data?.release).toMatchObject({ breakdown: { tdsPaise: '20000' } });
    const tomorrowRefs = (tomorrow.data?.release as { breakdown: { settingRefs: unknown[] } })
      .breakdown.settingRefs;
    expect(tomorrowRefs).toContainEqual({ key: TDS_RATE.key, rowId: row.id, value: 20 });
  });

  it('refuses a statutory draft starting within five minutes, or without its citation', async () => {
    const soon = await finance().POST('/admin/settings/{key}/values', {
      params: { path: { key: TDS_RATE.key } },
      body: { value: 20, validFrom: from(60_000), citation: CITE },
    });
    expect(soon.error?.error.code).toBe('SETTING_DATE_TOO_SOON');
    const uncited = await finance().POST('/admin/settings/{key}/values', {
      params: { path: { key: TDS_RATE.key } },
      body: { value: 20, validFrom: from(DAY_MS) },
    });
    expect(uncited.error?.error.code).toBe('SETTING_INVALID');
  });
});

describe('a date no statutory row covers (C6)', () => {
  it('is refused with SETTING_MISSING and the key, never priced at a default', async () => {
    await configure();
    const res = await preview('2017-06-30T00:00:00.000Z');
    expect(res.response.status).toBe(422);
    expect(res.error?.error).toMatchObject({
      code: 'SETTING_MISSING',
      details: { key: 'tax.gst.fees_rate_bps' },
    });
  });
});

describe("Payments' keys (configuration.md §6)", () => {
  it('reads the SACs and the invoice series through the internal route, with their rows', async () => {
    const res = await h.client('svc-payments').GET('/internal/settings/values', {
      params: {
        query: {
          keys: 'invoice.fees.sac,invoice.services.default_sac,invoice.series.pattern,invoice.series.commission.prefix,tax.tds.ecommerce.exemption_ceiling_paise',
          at: h.clock.now().toISOString(),
        },
      },
    });
    expect(res.data?.values).toEqual([
      { key: 'invoice.fees.sac', rowId: expect.stringMatching(SEEDED), value: '998599' },
      { key: 'invoice.services.default_sac', rowId: expect.stringMatching(SEEDED), value: '9954' },
      {
        key: 'invoice.series.pattern',
        rowId: expect.stringMatching(SEEDED),
        value: '{prefix}/{fy}/{seq:6}',
      },
      // A commercial key with no row: its shipped default.
      { key: 'invoice.series.commission.prefix', rowId: null, value: 'CM' },
      {
        key: 'tax.tds.ecommerce.exemption_ceiling_paise',
        rowId: expect.stringMatching(SEEDED),
        value: 50_000_000,
      },
    ]);
  });
});

describe('what a tax draft may say (review findings)', () => {
  const attempt = (key: string, body: { value: unknown; validFrom: string; scope?: string }) =>
    finance().POST('/admin/settings/{key}/values', {
      params: { path: { key } },
      body: { ...body, citation: CITE },
    });
  const code = async (res: ReturnType<typeof attempt>) => (await res).error?.error.code;

  it('starts an invoice series change at midnight IST on 1 April, and no other time', async () => {
    const ist = new Date(h.clock.now().getTime() + 330 * 60_000);
    const year = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() + 1 : ist.getUTCFullYear();
    const april = new Date(`${year}-04-01T00:00:00+05:30`);
    const pattern = '{fy}-{prefix}-{seq:5}';
    const minuteLate = new Date(april.getTime() + 60_000).toISOString();
    const midYear = from(DAY_MS);
    for (const validFrom of [minuteLate, midYear]) {
      const refused = await attempt('invoice.series.pattern', { value: pattern, validFrom });
      expect(refused.error?.error.code, validFrom).toBe('SETTING_INVALID');
      expect(refused.error?.error.message).toMatch(/1 April/);
    }
    expect(
      await code(attempt('invoice.series.commission.prefix', { value: 'COM', validFrom: midYear })),
    ).toBe('SETTING_INVALID');
    await draft('invoice.series.pattern', pattern, april.toISOString());
  });

  it('scopes an e-way bill threshold by a two-digit GST state code only', async () => {
    const value = 10_000_000;
    const validFrom = from(DAY_MS);
    expect(
      await code(attempt('tax.eway.threshold_paise', { value, validFrom, scope: 'state:KA' })),
    ).toBe('SETTING_INVALID');
    expect(
      await code(attempt('tax.eway.threshold_paise', { value, validFrom, scope: 'state:291' })),
    ).toBe('SETTING_INVALID');
    const ok = await attempt('tax.eway.threshold_paise', { value, validFrom, scope: 'state:29' });
    expect(ok.response.status, JSON.stringify(ok.error)).toBe(201);
  });

  it('keeps fee GST, TDS and TCS within plausible bounds', async () => {
    const validFrom = from(DAY_MS);
    for (const [key, over] of [
      ['tax.gst.fees_rate_bps', 4001],
      ['tax.tds.ecommerce.rate_bps', 2001],
      ['tax.tds.ecommerce.no_pan_rate_bps', 2001],
      ['tax.gst_tcs.rate_bps', 501],
    ] as const) {
      expect(await code(attempt(key, { value: over, validFrom })), key).toBe('SETTING_INVALID');
      await draft(key, over - 1, validFrom);
    }
  });
});
