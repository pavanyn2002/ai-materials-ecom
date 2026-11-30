// Rule packs v2 on the database (docs/design/adaptability.md §4.5, R3-19): the shipped
// IN-FY2026-27 v2 pack imports cleanly onto a fresh database and changes nothing in force; a pack
// whose golden case fails is refused at import with the case named; a table row the settings in
// force do not allow is refused; and a pack that puts a cess in force writes its list, the GST
// rate and the cess rate per HSN into Pricing's tables when a second person activates it.
import { auditLog } from '@platform/db-kit';
import { readFileSync } from 'node:fs';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { taxLevyRates, taxRates } from '../src/modules/pricing';
import { configValues } from '../src/modules/settings';
import { startHarness, type Harness } from './harness';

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

const SHIPPED = readFileSync(
  new URL('../../../rule-packs/IN/IN-FY2026-27.v2.json', import.meta.url),
  'utf8',
);

type PackOut = {
  id: string;
  status: string;
  rows: {
    id: string;
    key: string;
    scope: string;
    change: string;
    family: string | null;
    rowKey: string | null;
    outcome: unknown;
  }[];
  cases: { name: string; pass: boolean }[];
  envelope: { signOff: { status: string } } | null;
  note: string | null;
};
type Answer = {
  data?: PackOut;
  error?: { error?: { code?: string; message?: string; details?: unknown } };
  response: Response;
};

const importPack = (content: string) =>
  finance().POST('/admin/settings/packs', { body: { content } }) as unknown as Promise<Answer>;
const decide = (id: string, rowId: string) =>
  finance().POST('/admin/settings/packs/{id}/rows/{rowId}/decision', {
    params: { path: { id, rowId } },
    body: { decision: 'accept' },
  });
const review = (id: string) =>
  finance().POST('/admin/settings/packs/{id}/review', {
    params: { path: { id } },
  } as never) as unknown as Promise<Answer>;
const activate = (id: string) =>
  secondFinance().POST('/admin/settings/packs/{id}/activate', {
    params: { path: { id } },
    body: { acceptLateStart: true },
  } as never) as unknown as Promise<Answer>;

/** Accepts every row that may be, reviews, and has a second person activate. */
async function activated(pack: PackOut): Promise<PackOut> {
  for (const row of pack.rows.filter((r) => r.change !== 'present')) {
    expect((await decide(pack.id, row.id)).response.status).toBe(200);
  }
  const reviewed = await review(pack.id);
  expect(reviewed.response.status, JSON.stringify(reviewed.error)).toBe(200);
  const active = await activate(pack.id);
  expect(active.response.status, JSON.stringify(active.error)).toBe(200);
  return active.data!;
}

const registerSnapshot = async () =>
  (
    await h.service.db
      .select({
        id: configValues.id,
        key: configValues.key,
        scope: configValues.scope,
        value: configValues.value,
        status: configValues.status,
      })
      .from(configValues)
      .orderBy(configValues.id)
  ).map((r) => JSON.stringify(r));
const tableCounts = async () => ({
  taxRates: (await h.service.db.select().from(taxRates)).length,
  levyRates: (await h.service.db.select().from(taxLevyRates)).length,
});

const MANIFEST = {
  packId: 'IN-TEST-27',
  packVersion: 'v2',
  country: 'IN',
  fiscalYear: { from: '2026-04-01', to: '2027-04-01' },
  lawBasis: ['Test Act'],
  dateConvention: 'valid_to exclusive; Asia/Kolkata',
  basedOn: null,
  sources: [{ id: 'SRC', title: 'Notification under test', url: null, kind: 'PRIMARY' }],
  signOff: { status: 'PENDING_SPECIALIST', reviewer: null, date: null, reference: null },
  preparedBy: 'The test',
};
const CITATION = {
  act: 'Test Act',
  section: 's.1',
  notification: null,
  date: null,
  sourceId: 'SRC',
};
const GST = {
  code: 'GST',
  name: 'Goods and Services Tax',
  invoiceLabel: 'GST',
  computation: 'ad_valorem',
  base: 'taxable_value',
  appliesTo: 'both',
  ledgerKey: 'gst_output',
  returnColumn: 'gst',
};
const CESS = {
  code: 'CESS',
  name: 'Test cess',
  invoiceLabel: 'Cess',
  computation: 'ad_valorem',
  base: 'taxable_value',
  appliesTo: 'goods',
  ledgerKey: 'levy_payable',
  returnColumn: 'cess',
  // LEVY-1: the levy's rates per HSN are at most 10%.
  maxRateBps: 1_000,
};
const row = (rowKey: string, family: string, key: string, value: unknown, dimensions = {}) => ({
  rowKey,
  family,
  key,
  dimensions,
  value,
  validFrom: '2026-11-01',
  validTo: null,
  citation: CITATION,
  confidence: 'verified',
  supersedes: [],
  requires: [],
  notes: null,
});
const CESS_LINE = {
  caseId: 'C1',
  kind: 'levyLine',
  taxDate: '2026-11-15',
  inputs: { hsn: '24022000', quantity: 2, unitPaise: '100000' },
  expect: { gstRateBps: 1800, levies: { CESS: '10000' }, totalPaise: '246000' },
  requires: [],
  notes: null,
};
const cessPack = (
  over: { gstRateBps?: number; levyRateBps?: number; cases?: unknown[] } = {},
): string =>
  JSON.stringify({
    format: 'suite:statutory-pack/1',
    manifest: MANIFEST,
    rows: [
      row('R1', 'levy', 'levies', { levies: [GST, CESS] }),
      row('R2', 'gst_rate', '2402', { rateBps: over.gstRateBps ?? 1800 }),
      row('R3', 'levy_rate', '2402', { rateBps: over.levyRateBps ?? 500 }, { levy: 'CESS' }),
    ],
    references: [],
    goldenCases: over.cases ?? [CESS_LINE],
  });

describe('the shipped IN-FY2026-27 v2 pack (§4.5)', () => {
  it('imports cleanly onto a fresh database, awaiting the CA, and changes nothing in force', async () => {
    const register = await registerSnapshot();
    const tables = await tableCounts();
    const res = await importPack(SHIPPED);
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    const pack = res.data!;
    expect(pack).toMatchObject({
      status: 'draft',
      envelope: { signOff: { status: 'PENDING_SPECIALIST' } },
      note: expect.stringMatching(/^Awaiting the CA's sign-off/),
    });
    expect(pack.cases.every((c) => c.pass)).toBe(true);
    // Every row repeats the value in force: a seeded row's, or exactly migration 0159's row for
    // ECOM_TDS's 2025-Act Act and return from 1 April 2026 (TC-02), which the system excludes.
    expect(
      pack.rows.filter((r) => r.change !== 'unchanged').map((r) => [r.key, r.scope, r.change]),
    ).toEqual([
      ['tax.withholding.act', 'head:ECOM_TDS', 'present'],
      ['tax.withholding.return_form', 'head:ECOM_TDS', 'present'],
    ]);
    expect(pack.rows.every((r) => r.family !== null && r.rowKey !== null)).toBe(true);

    const active = await activated(pack);
    expect(active.status).toBe('active');
    const repeated = active.rows.filter((r) => r.change === 'unchanged');
    expect(repeated.map((r) => r.outcome)).toEqual(
      repeated.map(() => ({ kind: 'skipped', reason: 'already the value in force' })),
    );
    expect(active.cases.every((c) => c.pass)).toBe(true);
    expect(await registerSnapshot()).toEqual(register);
    expect(await tableCounts()).toEqual(tables);
  });
});

describe('a v2 pack at import (§4.5)', () => {
  it('is refused when a golden case fails on its own rows, the case named', async () => {
    const res = await importPack(
      cessPack({ cases: [{ ...CESS_LINE, caseId: 'C-WRONG', expect: { levies: { CESS: '1' } } }] }),
    );
    expect(res.response.status).toBe(422);
    expect(res.error).toMatchObject({ error: { code: 'PACK_CASE_FAILED' } });
    expect(res.error!.error!.message).toMatch(/^Golden case "C-WRONG" fails: levies: expected/);
    const list = await finance().GET('/admin/settings/packs');
    expect(list.data!.packs).toEqual([]);
  });

  it('refuses a GST rate the register does not allow from its date', async () => {
    const res = await importPack(cessPack({ gstRateBps: 1700 }));
    expect(res.response.status).toBe(422);
    expect(res.error).toMatchObject({
      error: {
        code: 'PACK_INVALID',
        details: {
          problems: [expect.stringMatching(/^rows R2 \(gst_rate\): 17% is not a GST rate/)],
        },
      },
    });
  });

  it('refuses a levy rate above the ceiling its levy is listed with (LEVY-1)', async () => {
    const res = await importPack(cessPack({ levyRateBps: 1_500 }));
    expect(res.response.status).toBe(422);
    expect(res.error).toMatchObject({
      error: {
        code: 'PACK_INVALID',
        details: {
          problems: [expect.stringMatching(/^rows R3 \(levy_rate\): CESS’s rate is at most 1000/)],
        },
      },
    });
  });

  it('refuses a levy rate for a levy not listed from its date', async () => {
    const pack = JSON.parse(cessPack()) as { rows: unknown[] };
    const res = await importPack(JSON.stringify({ ...pack, rows: pack.rows.slice(1) }));
    expect(res.error).toMatchObject({
      error: {
        code: 'PACK_INVALID',
        details: {
          problems: [
            expect.stringMatching(/^rows R3 \(levy_rate\): no levy CESS is in tax\.levies\.list/),
          ],
        },
      },
    });
  });
});

describe('a v2 pack that puts a cess in force', () => {
  it('writes the list and the rates per HSN into Pricing’s tables at activation, from their date', async () => {
    const res = await importPack(cessPack());
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    const pack = res.data!;
    expect(pack.rows.map((r) => [r.family, r.key, r.scope, r.change])).toEqual([
      ['levy', 'tax.levies.list', 'default', 'changed'],
      ['gst_rate', 'table:tax_rates', 'code:2402', 'new'],
      ['levy_rate', 'table:tax_levy_rates', 'levy:CESS|code:2402', 'new'],
    ]);
    // Nothing is written before a second person activates it.
    expect(await tableCounts()).toEqual({ taxRates: 0, levyRates: 0 });

    const active = await activated(pack);
    const start = new Date('2026-11-01T00:00:00+05:30');
    expect(active.rows.map((r) => r.outcome)).toEqual(
      active.rows.map(() => ({ kind: 'added', validFrom: start.toISOString(), clamped: false })),
    );
    expect(
      (await h.service.db.select().from(taxRates).where(eq(taxRates.code, '2402'))).map((r) => [
        r.rateBps,
        r.effectiveFrom.toISOString(),
      ]),
    ).toEqual([[1800, start.toISOString()]]);
    const [cess] = await h.service.db
      .select()
      .from(taxLevyRates)
      .where(eq(taxLevyRates.levyCode, 'CESS'));
    expect(cess).toMatchObject({
      code: '2402',
      rateBps: 500,
      specificPaise: null,
      uqc: null,
      effectiveFrom: start,
      citation: 'Test Act s.1; source SRC: Notification under test',
    });
    const audits = await h.service.db
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(inArray(auditLog.action, ['pricing.tax_rate.added', 'pricing.levy_rate.added']));
    expect(audits.map((a) => a.action).sort()).toEqual([
      'pricing.levy_rate.added',
      'pricing.tax_rate.added',
    ]);
    // The list is on the register from its date, with the pack's id.
    const [list] = await h.service.db
      .select()
      .from(configValues)
      .where(eq(configValues.packId, pack.id));
    expect(list).toMatchObject({ key: 'tax.levies.list', value: [GST, CESS] });
    // Its cases on the register alone now pass: the rates are Pricing's own rows.
    expect(active.cases.every((c) => c.pass)).toBe(true);
    // A table row cannot be imported twice from the same instant: the second pack sees it.
    const again = await importPack(cessPack().replace('"IN-TEST-27"', '"IN-TEST-28"'));
    expect(again.response.status, JSON.stringify(again.error)).toBe(201);
    expect(again.data!.rows.map((r) => r.change)).toEqual(['present', 'present', 'present']);
    expect(
      (await h.service.db.execute(sql`select count(*)::int as n from tax_levy_rates`)).rows,
    ).toEqual([{ n: 1 }]);
  });
});
