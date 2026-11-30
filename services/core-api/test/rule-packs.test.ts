// Rule packs (docs/design/configuration.md §3, §4, §7, §8, §10 S5; R2-76): Finance imports a pack and
// decides each row; a second person activates it once the golden cases pass, and only the accepted
// rows reach the register, from their dates; a failing case, a register that moved since review
// and the importer or reviewer activating are refused; March's reminder goes to Finance once a week.
import { auditLog } from '@platform/db-kit';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { coreModules, SETTING_DEFINITIONS } from '../src/app';
import { taxCases, TCS_RATE } from '../src/modules/pricing';
import { configValues, createRulePacks, type SettingDefinition } from '../src/modules/settings';
import { PRINCIPALS } from './harness';
import { startHarness, type Harness } from './harness';
import { previewDrafts } from './preview-helpers';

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

const finance = () => h.client('staff-settings-second');
const secondFinance = () => h.client('staff-tax-second');
const admin = () => h.client('staff-settings');
const DAY_MS = 86_400_000;
const from = (ms: number) => new Date(h.clock.now().getTime() + ms).toISOString();

/** A pack whose rows start after the harness's clock (2026-10-13). */
const file = (over: { cases?: unknown[]; version?: number } = {}) =>
  JSON.stringify({
    pack: 'IN-TEST-27',
    version: over.version ?? 1,
    country: 'IN',
    rows: [
      {
        key: 'tax.gst_tcs.rate_bps',
        value: 100,
        validFrom: '2026-11-01T00:00:00+05:30',
        citation: 'Notification under test, 1%',
      },
      {
        key: 'tax.eway.threshold_paise',
        scope: 'state:29',
        value: 10000000,
        validFrom: '2026-11-01T00:00:00+05:30',
        citation: 'Karnataka notification under test',
      },
      {
        key: 'tax.gst.allowed_rates_bps',
        value: [0, 500, 1800, 4000],
        validFrom: '2026-11-01T00:00:00+05:30',
        citation: 'Rates notification under test',
      },
    ],
    cases: over.cases ?? [
      {
        name: 'TCS at 1% from November',
        check: 'settlement',
        input: { at: '2026-11-15', taxablePaise: '1000000', supplyGstPaise: '180000' },
        expect: { tcsPaise: '10000' },
      },
      {
        name: 'Karnataka within the state',
        check: 'eway',
        input: { at: '2026-11-15', valuePaise: '7500000', origin: 'KA', destination: 'KA' },
        expect: { required: false },
      },
    ],
  });

async function imported(content = file()) {
  const res = await finance().POST('/admin/settings/packs', { body: { content } });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}
const decide = (id: string, rowId: string, decision: 'accept' | 'exclude', who = finance()) =>
  who.POST('/admin/settings/packs/{id}/rows/{rowId}/decision', {
    params: { path: { id, rowId } },
    body: { decision },
  });
const step = (
  action: 'review' | 'reopen' | 'reject' | 'activate',
  id: string,
  who = finance(),
  body?: { acceptLateStart: boolean },
) =>
  who.POST(`/admin/settings/packs/{id}/${action}`, {
    params: { path: { id } },
    ...(action === 'activate' ? { body: body ?? { acceptLateStart: false } } : {}),
  } as never) as Promise<{
    data?: Awaited<ReturnType<typeof imported>>;
    error?: { code?: string; message?: string; details?: unknown };
    response: Response;
  }>;
const events = async (type: string) =>
  (
    await h.service.db.execute<{ envelope: { data: Record<string, unknown> } }>(
      sql`select envelope from outbox_events where type = ${type} order by created_at`,
    )
  ).rows.map((r) => r.envelope.data);
const packRows = (packId: string) =>
  h.service.db.select().from(configValues).where(eq(configValues.packId, packId));

/** Imports, accepts the first two rows, excludes the third and reviews. */
async function reviewed(content?: string) {
  const pack = await imported(content);
  const [tcs, eway, rates] = pack.rows;
  expect((await decide(pack.id, tcs!.id, 'accept')).response.status).toBe(200);
  expect((await decide(pack.id, eway!.id, 'accept')).response.status).toBe(200);
  expect((await decide(pack.id, rates!.id, 'exclude')).response.status).toBe(200);
  const res = await step('review', pack.id);
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
}

describe('a pack from import to activation (S5)', () => {
  it('imports as a draft with its diff, and touches nothing on the register', async () => {
    const pack = await imported();
    expect(pack).toMatchObject({
      pack: 'IN-TEST-27',
      version: 1,
      status: 'draft',
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      counts: { changed: 2, new: 1, undecided: 3 },
    });
    expect(pack.rows.map((r) => [r.key, r.scope, r.change, r.current?.value ?? null])).toEqual([
      ['tax.gst_tcs.rate_bps', 'default', 'changed', 50],
      ['tax.eway.threshold_paise', 'state:29', 'new', null],
      ['tax.gst.allowed_rates_bps', 'default', 'changed', [0, 500, 1200, 1800, 2800]],
    ]);
    // Before any decision, the cases run on the register alone: TCS is still 0.5%.
    expect(pack.cases.map((c) => [c.name, c.pass])).toEqual([
      ['TCS at 1% from November', false],
      ['Karnataka within the state', false],
    ]);
    expect(await packRows(pack.id)).toEqual([]);
    expect(
      (await finance().POST('/admin/settings/packs', { body: { content: file() } })).error,
    ).toMatchObject({ error: { code: 'PACK_DUPLICATE' } });
    const list = await finance().GET('/admin/settings/packs');
    expect(list.data!.packs.map((p) => [p.id, p.status])).toEqual([[pack.id, 'draft']]);
  });

  it('a second person activates: accepted rows from their dates, the excluded row never', async () => {
    const pack = await reviewed();
    expect(pack).toMatchObject({ status: 'reviewed', counts: { accepted: 2, excluded: 1 } });
    expect(pack.cases.every((c) => c.pass)).toBe(true);

    // Neither the importer (who also reviewed) nor anyone without Finance's permission.
    expect((await step('activate', pack.id)).error).toMatchObject({
      error: { code: 'SECOND_PERSON_REQUIRED' },
    });
    expect((await step('activate', pack.id, admin())).response.status).toBe(403);

    const active = await step('activate', pack.id, secondFinance());
    expect(active.response.status, JSON.stringify(active.error)).toBe(200);
    expect(active.data!).toMatchObject({ status: 'active', activatedBy: expect.any(String) });
    const [tcs, eway, rates] = active.data!.rows;
    expect(tcs!.outcome).toEqual({
      kind: 'added',
      validFrom: '2026-10-31T18:30:00.000Z',
      clamped: false,
    });
    expect(rates!.outcome).toBeNull();

    const added = await packRows(pack.id);
    expect(added.map((r) => [r.id, r.key, r.scope, r.value, r.status]).sort()).toEqual(
      [
        [tcs!.id, 'tax.gst_tcs.rate_bps', 'default', 100, 'active'],
        [eway!.id, 'tax.eway.threshold_paise', 'state:29', 10000000, 'active'],
      ].sort(),
    );
    expect(added.every((r) => r.citation && r.note?.startsWith('Rule pack IN-TEST-27 v1'))).toBe(
      true,
    );
    expect(await events('config.setting.activated.v1')).toHaveLength(2);
    const audits = await h.service.db
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(eq(auditLog.aggregateId, pack.id));
    expect(audits.map((a) => a.action)).toEqual([
      'settings.pack.imported',
      'settings.pack.row_decided',
      'settings.pack.row_decided',
      'settings.pack.row_decided',
      'settings.pack.reviewed',
      'settings.pack.activated',
    ]);

    // The rates apply from their dates; before them, the old ones.
    expect(h.deps.settings.at(TCS_RATE, new Date('2026-10-31T12:00:00+05:30'))).toBe(50);
    expect(h.deps.settings.at(TCS_RATE, new Date('2026-11-01T00:00:00+05:30'))).toBe(100);
    // A decided pack never changes, nor is it activated twice.
    expect((await step('reject', pack.id)).error).toMatchObject({
      error: { code: 'INVALID_TRANSITION' },
    });
    await expect(
      h.service.db.execute(sql`delete from config_packs where id = ${pack.id}`),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({ message: expect.stringMatching(/never deleted/) }),
    });
    await expect(
      h.service.db.execute(sql`update config_packs set note = 'x' where id = ${pack.id}`),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({ message: expect.stringMatching(/never edited/) }),
    });
  });

  it('a failing golden case blocks activation; the pack stays reviewed', async () => {
    const pack = await reviewed(
      file({
        cases: [
          {
            name: 'A wrong expectation',
            check: 'settlement',
            input: { at: '2026-11-15', taxablePaise: '1000000', supplyGstPaise: '180000' },
            expect: { tcsPaise: '5000' },
          },
        ],
      }),
    );
    const res = await step('activate', pack.id, secondFinance());
    expect(res.response.status).toBe(422);
    expect(res.error).toMatchObject({ error: { code: 'PACK_CASE_FAILED' } });
    expect((res.error as { error: { message: string } }).error.message).toMatch(
      /A wrong expectation/,
    );
    const after = await finance().GET('/admin/settings/packs/{id}', {
      params: { path: { id: pack.id } },
    });
    expect(after.data!.status).toBe('reviewed');
    expect(await packRows(pack.id)).toEqual([]);
  });

  it('decides only drafts, reviews only when every row is decided, reopens and rejects', async () => {
    const pack = await imported();
    const [tcs, , rates] = pack.rows;
    expect((await step('review', pack.id)).error).toMatchObject({
      error: { code: 'PACK_UNDECIDED' },
    });
    // Only Finance imports and decides.
    expect(
      (await admin().POST('/admin/settings/packs', { body: { content: file({ version: 2 }) } }))
        .response.status,
    ).toBe(403);
    expect((await decide(pack.id, tcs!.id, 'accept', admin())).response.status).toBe(403);
    for (const row of pack.rows) await decide(pack.id, row.id, 'exclude');
    expect((await step('review', pack.id)).error).toMatchObject({ error: { code: 'PACK_EMPTY' } });
    await decide(pack.id, rates!.id, 'accept');
    expect((await step('review', pack.id)).response.status).toBe(200);
    expect((await decide(pack.id, tcs!.id, 'accept')).error).toMatchObject({
      error: { code: 'PACK_NOT_DRAFT' },
    });
    expect((await step('reopen', pack.id)).data!.status).toBe('draft');
    expect((await step('reject', pack.id)).data!).toMatchObject({ status: 'rejected' });
    // A rejected file may come again.
    expect((await imported()).status).toBe('draft');
  });

  it('refuses activation when the register moved since review (§7)', async () => {
    const pack = await reviewed();
    // Finance schedules a TCS change after the pack's, through the console.
    const later = await finance().POST('/admin/settings/{key}/values', {
      params: { path: { key: 'tax.gst_tcs.rate_bps' } },
      body: { value: 75, validFrom: '2026-12-01T00:00:00+05:30', citation: 'Later notification' },
    });
    expect(later.response.status).toBe(201);
    await previewDrafts(h, { settings: [later.data!.id] });
    expect(
      (
        await secondFinance().POST('/admin/settings/values/{id}/activate', {
          params: { path: { id: later.data!.id } },
        })
      ).response.status,
    ).toBe(200);
    const res = await step('activate', pack.id, secondFinance());
    expect(res.error).toMatchObject({ error: { code: 'PACK_CONFLICT' } });
    expect(await packRows(pack.id)).toEqual([]);
  });

  it('a row whose date has passed starts five minutes after activation, once the activator confirms it (C4)', async () => {
    h.clock.set(new Date('2026-11-10T06:00:00.000Z'));
    const pack = await reviewed();
    // The preview names the late start, and the cases run on it.
    expect(pack.rows.map((r) => r.planned)).toEqual([
      { kind: 'late', validFrom: '2026-11-10T06:05:00.000Z' },
      { kind: 'late', validFrom: '2026-11-10T06:05:00.000Z' },
      null,
    ]);
    expect(pack.cases.every((c) => c.pass)).toBe(true);
    expect((await step('activate', pack.id, secondFinance())).error).toMatchObject({
      error: { code: 'PACK_LATE_START', details: { rows: [pack.rows[0]!.id, pack.rows[1]!.id] } },
    });
    const active = await step('activate', pack.id, secondFinance(), { acceptLateStart: true });
    expect(active.response.status, JSON.stringify(active.error)).toBe(200);
    expect(active.data!.rows[0]!.outcome).toEqual({
      kind: 'added',
      validFrom: '2026-11-10T06:05:00.000Z',
      clamped: true,
    });
    expect(h.deps.settings.at(TCS_RATE, new Date('2026-11-10T06:04:00.000Z'))).toBe(50);
    expect(h.deps.settings.at(TCS_RATE, new Date('2026-11-10T06:05:00.000Z'))).toBe(100);
    expect(from(0)).toBe('2026-11-10T06:00:00.000Z');
  });
});

describe('review findings (R2-76)', () => {
  it('a passed row never undoes a later correction staff made on the register', async () => {
    // Staff set TCS to 0.25% from 5 November; the pack's 1% from 1 November is a known conflict.
    const staff = await finance().POST('/admin/settings/{key}/values', {
      params: { path: { key: 'tax.gst_tcs.rate_bps' } },
      body: { value: 25, validFrom: '2026-11-05T00:00:00+05:30', citation: 'Correction' },
    });
    await previewDrafts(h, { settings: [staff.data!.id] });
    await secondFinance().POST('/admin/settings/values/{id}/activate', {
      params: { path: { id: staff.data!.id } },
    });
    const pack = await reviewed(
      file({
        cases: [
          {
            name: 'TCS stays as corrected',
            check: 'settlement',
            input: { at: '2026-11-25', taxablePaise: '1000000', supplyGstPaise: '180000' },
            expect: { tcsPaise: '2500' },
          },
          {
            name: 'Karnataka within the state',
            check: 'eway',
            input: { at: '2026-11-25', valuePaise: '7500000', origin: 'KA', destination: 'KA' },
            expect: { required: false },
          },
        ],
      }),
    );
    expect(pack.rows[0]!.change).toBe('conflict');
    h.clock.set(new Date('2026-11-20T06:00:00.000Z'));
    const active = await step('activate', pack.id, secondFinance(), { acceptLateStart: true });
    expect(active.response.status, JSON.stringify(active.error)).toBe(200);
    expect(active.data!.rows[0]!.outcome).toEqual({
      kind: 'skipped',
      reason: 'superseded by a later register row from 2026-11-04T18:30:00.000Z',
    });
    expect(h.deps.settings.at(TCS_RATE, new Date('2026-11-25T00:00:00+05:30'))).toBe(25);
  });

  it('refuses an activator who decided a row, and a key no golden case reads', async () => {
    const pack = await imported(
      file({
        cases: [
          {
            name: 'TCS only',
            check: 'settlement',
            input: { at: '2026-11-15', taxablePaise: '1000000', supplyGstPaise: '180000' },
            expect: { tcsPaise: '10000' },
          },
        ],
      }),
    );
    const [tcs, eway, rates] = pack.rows;
    await decide(pack.id, tcs!.id, 'accept');
    await decide(pack.id, eway!.id, 'accept', secondFinance());
    await decide(pack.id, rates!.id, 'exclude');
    const reviewedPack = await step('review', pack.id);
    expect(reviewedPack.data!.unchecked).toEqual(['tax.eway.threshold_paise']);
    expect((await step('activate', pack.id, secondFinance())).error).toMatchObject({
      error: { code: 'SECOND_PERSON_REQUIRED' },
    });
    // Another Finance member, who took no part, still meets the unread key.
    const third = {
      id: 'usr_01M4T0000000000000THIRDFIN',
      permissions: [
        ...(PRINCIPALS['staff-tax-second'] as unknown as { permissions: string[] }).permissions,
      ],
    } as Parameters<ReturnType<typeof createRulePacks>['activate']>[1];
    await expect(coreModules(h.deps).rulePacks.activate(pack.id, third)).rejects.toMatchObject({
      code: 'PACK_UNCHECKED',
      details: { keys: ['tax.eway.threshold_paise'] },
    });
  });

  it('checks the accepted rows against the registry as it is at activation', async () => {
    const pack = await reviewed();
    // A release has since lowered TCS's bound below the pack's 1%.
    const tightened = SETTING_DEFINITIONS.map((d) =>
      d.key === 'tax.gst_tcs.rate_bps' ? { ...d, type: { kind: 'bps', min: 0, max: 75 } } : d,
    ) as SettingDefinition[];
    const packs = createRulePacks({
      db: h.service.db,
      clock: h.clock,
      settings: { definitions: () => tightened, reload: async () => undefined },
      cases: [taxCases],
    });
    const actor = {
      id: (PRINCIPALS['staff-tax-second'] as unknown as { userId: string }).userId,
      permissions: [
        ...(PRINCIPALS['staff-tax-second'] as unknown as { permissions: string[] }).permissions,
      ],
    } as Parameters<typeof packs.activate>[1];
    await expect(packs.activate(pack.id, actor)).rejects.toMatchObject({
      code: 'PACK_INVALID',
      details: { problems: ['tax.gst_tcs.rate_bps (default): the value must be between 0 and 75'] },
    });
  });

  it('freezes a reviewed pack: its rows and reviewer change only when it is reopened', async () => {
    const pack = await reviewed();
    const refused = {
      cause: expect.objectContaining({ message: expect.stringMatching(/reviewed pack/) }),
    };
    await expect(
      h.service.db.execute(
        sql`update config_packs set manifest = jsonb_set(manifest, '{cases}', '[]') where id = ${pack.id}`,
      ),
    ).rejects.toMatchObject(refused);
    await expect(
      h.service.db.execute(
        sql`update config_packs set reviewed_by = 'usr_other' where id = ${pack.id}`,
      ),
    ).rejects.toMatchObject(refused);
    expect((await step('reopen', pack.id)).data!.status).toBe('draft');
  });
});

describe('March’s reminder (§10 S5)', () => {
  it('reminds Finance once a week of the yearly keys with no row from 1 April', async () => {
    const { rulePacks } = coreModules(h.deps);
    h.clock.set(new Date('2027-02-27T06:00:00.000Z'));
    expect(await rulePacks.remindDue()).toBe(0);
    h.clock.set(new Date('2027-03-02T06:00:00.000Z'));
    expect(await rulePacks.remindDue()).toBe(1);
    expect(await rulePacks.remindDue()).toBe(0);
    h.clock.set(new Date(new Date('2027-03-02T06:00:00.000Z').getTime() + 7 * DAY_MS));
    expect(await rulePacks.remindDue()).toBe(1);
    const sent = await events('config.rules.due.v1');
    expect(sent).toHaveLength(2);
    expect(sent[0]).toEqual({
      financialYear: '2027-28',
      startsAt: '2027-03-31T18:30:00.000Z',
      keys: [
        'tax.gst_tcs.rate_bps',
        'tax.tds.ecommerce.exemption_ceiling_paise',
        'tax.tds.ecommerce.no_pan_rate_bps',
        'tax.tds.ecommerce.rate_bps',
        'tax.tds.ecommerce.section_label',
      ],
    });
  });
});

describe('importing a pack is rate-limited per person (RL-1)', () => {
  it('allows each Finance person 30 imports a minute, whoever else imports', async () => {
    // staff-tax-second imports nowhere else in this file (the limiter's window outlives a test);
    // an empty body is counted, then refused by validation.
    const flood = () => secondFinance().POST('/admin/settings/packs', { body: {} as never });
    for (let i = 0; i < 30; i += 1) expect((await flood()).response.status).toBe(400);
    const over = await flood();
    expect(over.response.status).toBe(429);
    expect(over.error?.error.code).toBe('RATE_LIMITED');
    const other = await finance().POST('/admin/settings/packs', { body: {} as never });
    expect(other.response.status).toBe(400);
  });
});
