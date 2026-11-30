// Rule packs v2's pure rules (docs/design/adaptability.md §4.5, R3-19): the suite's envelope read
// beside v1, each tax family's own checks and the checks of the settings it writes, the golden
// case kinds levyLine, withholding and einvoicePayload, and the shipped IN-FY2026-27 v2 pack.
import { readFileSync } from 'node:fs';
import { AppError } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import { SETTING_DEFINITIONS } from '../src/app';
import {
  GST_RATE_KEY,
  gstRateScope,
  LEVY_RATE_KEY,
  levyRateScope,
  taxCases,
  taxPackFamilies,
} from '../src/modules/pricing';
import {
  diffPack,
  overlayReader,
  overlayRows,
  packCodes,
  parsePack,
  planActivation,
  plannedAsActive,
  runCases,
  type ActiveRow,
  type SettingDefinition,
} from '../src/modules/settings';

const REGISTRY: ReadonlyMap<string, SettingDefinition> = new Map(
  SETTING_DEFINITIONS.map((d) => [d.key, d as SettingDefinition]),
);
/** The statutory keys' shipped values from the GST appointed day, as the migrations seed them. */
const SEEDED: ActiveRow[] = SETTING_DEFINITIONS.filter((d) => d.kind === 'statutory').map(
  (d, i) => ({
    id: `cfv_seed_${i}`,
    key: d.key,
    scope: 'default',
    value: d.default,
    validFrom: new Date('2017-07-01T00:00:00+05:30'),
  }),
);
const rowsOver =
  (rows: readonly ActiveRow[]) =>
  (key: string): readonly ActiveRow[] =>
    rows.filter((r) => r.key === key);
const read = (text: string) => parsePack(text, REGISTRY, taxPackFamilies);
const problemsOf = (work: () => unknown): string[] => {
  try {
    work();
  } catch (error) {
    if (error instanceof AppError) return (error.details as { problems: string[] }).problems;
    throw error;
  }
  return [];
};
const file = (name: string) =>
  readFileSync(new URL(`../../../rule-packs/IN/${name}`, import.meta.url), 'utf8');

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
};

const MANIFEST = {
  packId: 'IN-TEST-27',
  packVersion: 'v3',
  country: 'IN',
  fiscalYear: { from: '2026-04-01', to: '2027-04-01' },
  lawBasis: ['Test Act'],
  dateConvention: 'valid_to exclusive; Asia/Kolkata',
  basedOn: null,
  sources: [{ id: 'SRC', title: 'Test source', url: null, kind: 'PRIMARY' }],
  signOff: { status: 'PENDING_SPECIALIST', reviewer: null, date: null, reference: null },
  preparedBy: 'The test',
};
const row = (over: Record<string, unknown> = {}) => ({
  rowKey: 'R1',
  family: 'levy',
  key: 'levies',
  dimensions: {},
  value: { levies: [GST, CESS] },
  validFrom: '2026-11-01',
  validTo: null,
  citation: { act: 'Test Act', section: 's.1', notification: null, date: null, sourceId: 'SRC' },
  confidence: 'verified',
  supersedes: [],
  requires: [],
  notes: null,
  ...over,
});
const LEVY_CASE = {
  caseId: 'C1',
  kind: 'levyLine',
  taxDate: '2026-11-15',
  inputs: { hsn: '24022000', quantity: 2, unitPaise: '100000', gstRateBps: 1800 },
  expect: { levies: { CESS: '10000' } },
  requires: [],
  notes: 'Cess at 5%',
};
const v2 = (rows: unknown[], cases: unknown[] = [LEVY_CASE], manifest = {}) =>
  JSON.stringify({
    format: 'suite:statutory-pack/1',
    manifest: { ...MANIFEST, ...manifest },
    rows,
    references: [],
    goldenCases: cases,
  });
const CESS_RATE = row({
  rowKey: 'R2',
  family: 'levy_rate',
  key: '2402',
  dimensions: { levy: 'CESS' },
  value: { rateBps: 500 },
});

describe('the envelope (§4.5): v1 and v2 files', () => {
  it('still reads a v1 file, with no envelope', () => {
    const v1 = read(file('IN-FY2026-27.json'));
    expect(v1).toMatchObject({ pack: 'IN-FY2026-27', version: 1, envelope: null });
    expect(v1.rows.every((r) => r.family === undefined)).toBe(true);
  });

  it('refuses a v1 row of a table key: only a v2 family makes one, checked by its module', () => {
    const v1 = JSON.stringify({
      pack: 'IN-TEST-27',
      version: 1,
      country: 'IN',
      rows: [
        {
          key: GST_RATE_KEY,
          scope: 'code:not-an-hsn',
          value: { rateBps: 1800 },
          validFrom: '2026-11-01T00:00:00+05:30',
          citation: 'Test',
        },
      ],
      cases: [{ check: 'value', input: { key: 'tax.gst.fees_rate_bps' }, expect: { value: 1 } }],
    });
    expect(problemsOf(() => read(v1))).toEqual([
      `rows.0 (${GST_RATE_KEY}): ${GST_RATE_KEY} is not a setting`,
    ]);
  });

  it('reads a v2 file into register rows and cases, cited and dated in IST', () => {
    const pack = read(v2([row(), CESS_RATE]));
    expect(pack).toMatchObject({
      pack: 'IN-TEST-27',
      version: 3,
      country: 'IN',
      note: expect.stringMatching(/^Awaiting the CA's sign-off/),
      envelope: {
        format: 'suite:statutory-pack/1',
        fiscalYear: { from: '2026-04-01', to: '2027-04-01' },
        signOff: { status: 'PENDING_SPECIALIST' },
        references: 0,
      },
    });
    expect(pack.rows).toEqual([
      {
        key: 'tax.levies.list',
        scope: 'default',
        value: [GST, CESS],
        validFrom: '2026-11-01T00:00:00+05:30',
        citation: 'Test Act s.1; source SRC: Test source',
        family: 'levy',
        rowKey: 'R1',
        confidence: 'verified',
      },
      {
        key: LEVY_RATE_KEY,
        scope: 'levy:CESS|code:2402',
        value: { rateBps: 500, specificPaise: null },
        validFrom: '2026-11-01T00:00:00+05:30',
        citation: 'Test Act s.1; source SRC: Test source',
        family: 'levy_rate',
        rowKey: 'R2',
        confidence: 'verified',
      },
    ]);
    expect(pack.cases).toEqual([
      {
        name: 'C1: Cess at 5%',
        check: 'levyLine',
        input: { ...LEVY_CASE.inputs, at: '2026-11-15' },
        expect: LEVY_CASE.expect,
      },
    ]);
    // The table rows and the cases name the codes whose rates are read: each with its fallbacks.
    expect(packCodes(pack.rows, pack.cases)).toEqual(['2402', '240220', '24022000']);
  });

  it('refuses what the envelope does not allow, naming the row or case', () => {
    const problems = problemsOf(() =>
      read(
        v2(
          [
            row({ citation: { ...row().citation, sourceId: 'NOPE' } }),
            row({ rowKey: 'R1', validFrom: '2026-12-01' }),
            row({ rowKey: 'R3', requires: ['SOME_ENGINE'] }),
            row({ rowKey: 'R4', family: 'tds_rate' }),
            row({ rowKey: 'R5', validFrom: '2027-04-01' }),
            row({ rowKey: 'R6', family: 'gst_rate', key: '9403', value: { rateBps: 1800 } }),
            row({
              rowKey: 'R7',
              family: 'gst_rate',
              key: '9403',
              value: { rateBps: 1800 },
              validFrom: '2026-05-01',
              validTo: '2026-06-01',
            }),
          ],
          [{ ...LEVY_CASE, inputs: { ...LEVY_CASE.inputs, at: '2026-11-15' } }],
        ),
      ),
    );
    expect(problems).toEqual(
      expect.arrayContaining([
        "rows R1 (levy): the citation's source NOPE is not in manifest.sources",
        'rows R1 (levy): the row key appears twice',
        'rows R3 (levy): needs SOME_ENGINE, which this release does not have',
        'rows R4 (tds_rate): the family tds_rate is not one this release imports',
        "rows R5 (levy): starts on 2027-04-01, after the pack's year",
        "rows R7: validTo 2026-06-01 needs the pack's next row of this key from that date",
        "goldenCases C1: the case's date is its taxDate, not inputs.at",
      ]),
    );
    expect(problemsOf(() => read(v2([row()], [], {})))).toEqual([
      expect.stringMatching(/^goldenCases: /),
    ]);
    expect(
      problemsOf(() =>
        read(v2([row()], [LEVY_CASE], { signOff: { ...MANIFEST.signOff, status: 'SIGNED_OFF' } })),
      ),
    ).toEqual(['manifest.signOff: a sign-off names its reviewer, date and reference']);
  });

  it('closes a row where the pack starts its successor', () => {
    const pack = read(
      v2([
        row({ validFrom: '2026-05-01', validTo: '2026-11-01', value: { levies: [GST, CESS] } }),
        row({ rowKey: 'R2', value: { levies: [GST] } }),
      ]),
    );
    expect(pack.rows.map((r) => [r.validFrom, (r.value as unknown[]).length])).toEqual([
      ['2026-05-01T00:00:00+05:30', 2],
      ['2026-11-01T00:00:00+05:30', 1],
    ]);
  });

  it('refuses a validTo the next row does not close, and a year that is not 1 April to 1 April', () => {
    const head = (over: Record<string, unknown>) =>
      row({ family: 'withholding_head', key: 'GST_TCS', ...over });
    expect(
      problemsOf(() =>
        read(
          v2([
            head({ value: { label: 'TCS' }, validFrom: '2026-05-01', validTo: '2026-11-01' }),
            head({ rowKey: 'R2', value: { section: '52' } }),
          ]),
        ),
      ),
    ).toEqual([
      'rows R1: validTo 2026-11-01 ends tax.withholding.label head:GST_TCS, which the next row does not set',
    ]);
    const longYear = { fiscalYear: { from: '2026-04-01', to: '2099-04-01' } };
    expect(problemsOf(() => read(v2([row()], [LEVY_CASE], longYear)))).toEqual([
      'manifest.fiscalYear: a financial year runs from 1 April to the next 1 April',
    ]);
  });
});

describe('each family and the settings it writes (C1)', () => {
  const one = (over: Record<string, unknown>) => problemsOf(() => read(v2([row(over)])));

  it('gst_states and levy: the key, the field, and the setting’s own checks', () => {
    expect(one({ family: 'gst_states', key: 'list', value: { states: [] } })).toEqual([
      'rows R1 (gst_states): the key is states',
    ]);
    expect(one({ value: { levies: [CESS] } })).toEqual([
      'rows R1 (tax.levies.list): the value must list GST once',
    ]);
    expect(one({ value: { list: [GST] } })).toEqual([
      'rows R1 (levy): value.list is not a field of this family',
      'rows R1 (levy): value.levies is required',
    ]);
  });

  it('withholding_head: the list, a head’s fields at head:<code>, and today’s held fields', () => {
    const pack = read(
      v2([
        row({
          family: 'withholding_head',
          key: 'heads',
          value: { codes: ['ECOM_TDS', 'GST_TCS', 'NEW_TDS'] },
        }),
        row({
          rowKey: 'R2',
          family: 'withholding_head',
          key: 'NEW_TDS',
          value: {
            regime: 'INCOME_TAX',
            act: 'Income-tax Act, 2025',
            section: '393',
            label: 'New TDS',
            returnForm: 'TDS_140',
            computation: 'rate_on_gross_with_pan',
            exemption: 'none',
            appliesTo: ['services'],
            ledgerAccounts: ['withholding_payable'],
            rateBps: 100,
            noPanRateBps: 2000,
          },
        }),
      ]),
    );
    expect(pack.rows.map((r) => [r.key, r.scope])).toEqual([
      ['tax.withholding.heads', 'default'],
      ['tax.withholding.regime', 'head:NEW_TDS'],
      ['tax.withholding.act', 'head:NEW_TDS'],
      ['tax.withholding.section', 'head:NEW_TDS'],
      ['tax.withholding.label', 'head:NEW_TDS'],
      ['tax.withholding.return_form', 'head:NEW_TDS'],
      ['tax.withholding.computation', 'head:NEW_TDS'],
      ['tax.withholding.exemption', 'head:NEW_TDS'],
      ['tax.withholding.applies_to', 'head:NEW_TDS'],
      ['tax.withholding.ledger_accounts', 'head:NEW_TDS'],
      ['tax.withholding.rate_bps', 'head:NEW_TDS'],
      ['tax.withholding.no_pan_rate_bps', 'head:NEW_TDS'],
    ]);
    expect(one({ family: 'withholding_head', key: 'ECOM_TDS', value: { rateBps: 10 } })).toEqual([
      'rows R1 (tax.withholding.rate_bps): head:ECOM_TDS is not held here yet: tax.tds.ecommerce.rate_bps holds it until the next release.',
    ]);
    expect(one({ family: 'withholding_head', key: 'ecom', value: { label: 'x' } })).toEqual([
      'rows R1 (withholding_head): the key is heads or a head code, e.g. ECOM_TDS',
    ]);
  });

  it('einvoice: per state registration, its value as the setting takes it', () => {
    const pack = read(
      v2([
        row({
          family: 'einvoice',
          key: 'applicable_from',
          dimensions: { state: '29' },
          value: { from: '2027-01-01' },
        }),
        row({ rowKey: 'R2', family: 'einvoice', key: 'schema_version', value: { version: '1.1' } }),
      ]),
    );
    expect(pack.rows.map((r) => [r.key, r.scope, r.value])).toEqual([
      ['tax.einvoice.applicable_from', 'state:29', '2027-01-01'],
      ['tax.einvoice.schema_version', 'default', '1.1'],
    ]);
    expect(
      one({
        family: 'einvoice',
        key: 'applicable_from',
        dimensions: { state: 'KA' },
        value: { from: 'none' },
      }),
    ).toEqual(['rows R1 (einvoice): dimensions.state is a two-digit GST state code, e.g. 29']);
    expect(one({ family: 'einvoice', key: 'applicable_from', value: { from: 'soon' } })).toEqual([
      expect.stringMatching(/^rows R1 \(tax\.einvoice\.applicable_from\): the value /),
    ]);
    expect(one({ family: 'einvoice', key: 'schema_version', value: { version: '9.9' } })).toEqual([
      expect.stringMatching(/^rows R1 \(tax\.einvoice\.schema_version\): the value /),
    ]);
  });

  it('gst_rate and levy_rate: codes, dimensions and amounts', () => {
    expect(one({ family: 'gst_rate', key: '94', value: { rateBps: 1800 } })).toEqual([
      'rows R1 (gst_rate): the key is an HSN or SAC code of 4 to 8 digits',
    ]);
    expect(one({ family: 'gst_rate', key: '9403', value: { rateBps: 20_000 } })).toEqual([
      'rows R1 (gst_rate): value.rateBps is a whole number of basis points, 0 to 10000',
    ]);
    expect(
      one({ family: 'levy_rate', key: '2402', dimensions: { levy: 'GST' }, value: { rateBps: 1 } }),
    ).toEqual(['rows R1 (levy_rate): GST rates are gst_rate rows']);
    expect(
      one({
        family: 'levy_rate',
        key: '2402',
        dimensions: { levy: 'CESS', uqc: 'kg', state: '29' },
        value: { rateBps: 0, specificPaise: -1 },
      }),
    ).toEqual([
      'rows R1 (levy_rate): dimensions.state is not one this family has',
      'rows R1 (levy_rate): dimensions.uqc is a UQC, e.g. KGS',
      'rows R1 (levy_rate): value.specificPaise is whole paise per unit',
    ]);
    const pack = read(
      v2([
        row({
          family: 'levy_rate',
          key: '2402',
          dimensions: { levy: 'CESS', uqc: 'KGS' },
          value: { rateBps: 0, specificPaise: 4200 },
        }),
      ]),
    );
    expect(pack.rows[0]).toMatchObject({
      key: LEVY_RATE_KEY,
      scope: 'levy:CESS|code:2402|uqc:KGS',
      value: { rateBps: 0, specificPaise: 4200 },
    });
  });
});

describe('golden case kinds (§4.5)', () => {
  const start = new Date('2026-11-01T00:00:00+05:30');
  const LIST: ActiveRow = {
    id: 'cfv_list',
    key: 'tax.levies.list',
    scope: 'default',
    value: [GST, CESS],
    validFrom: start,
  };
  const TABLES: ActiveRow[] = [
    {
      id: 't1',
      key: GST_RATE_KEY,
      scope: gstRateScope('2402'),
      value: { rateBps: 1800 },
      validFrom: start,
    },
    {
      id: 't2',
      key: LEVY_RATE_KEY,
      scope: levyRateScope('CESS', '2402', null),
      value: { rateBps: 500, specificPaise: null },
      validFrom: start,
    },
  ];
  const run = (cases: unknown[], extra: ActiveRow[] = [LIST, ...TABLES]) =>
    runCases(
      read(v2([row()], cases)).cases,
      overlayReader(REGISTRY, rowsOver(SEEDED), extra),
      [taxCases],
      overlayRows(rowsOver([]), extra),
    );

  it('levyLine: the HSN’s GST rate and each levy’s rate, the most specific code first', () => {
    const [line] = run([
      {
        ...LEVY_CASE,
        inputs: { hsn: '24022000', quantity: 2, unitPaise: '100000' },
        expect: {
          gstRateBps: 1800,
          taxablePaise: '200000',
          cgstPaise: '18000',
          sgstPaise: '18000',
          levies: { CESS: '10000' },
          levyPaise: '10000',
          totalPaise: '246000',
        },
      },
    ]);
    expect(line).toMatchObject({ pass: true, problems: [] });
    expect(line!.reads).toEqual(
      expect.arrayContaining(['tax.levies.list', GST_RATE_KEY, LEVY_RATE_KEY]),
    );
    // Before the rows' date: GST alone, and no rate for the code unless the case states one.
    const [before, stated] = run([
      {
        ...LEVY_CASE,
        taxDate: '2026-10-20',
        inputs: { hsn: '24022000', quantity: 1, unitPaise: '100' },
      },
      { ...LEVY_CASE, caseId: 'C2', taxDate: '2026-10-20', expect: { levies: {}, levyPaise: '0' } },
    ]);
    expect(before).toMatchObject({
      pass: false,
      problems: ["24022000 has no GST rate in Pricing's table or the pack; state gstRateBps"],
    });
    expect(stated!.pass).toBe(true);
    const [wrong] = run([{ ...LEVY_CASE, expect: { levies: { CESS: '9999' } } }]);
    expect(wrong!.problems).toEqual(['levies: expected {"CESS":"9999"}, got {"CESS":"10000"}']);
  });

  it('withholding: each head in force on a release, and an exempt head with why', () => {
    const [registered, small] = run([
      {
        caseId: 'W1',
        kind: 'withholding',
        taxDate: '2026-11-15',
        inputs: { taxablePaise: '1000000', supplyGstPaise: '180000' },
        expect: { withholdings: { ECOM_TDS: '1000', GST_TCS: '5000' }, exempt: {} },
        requires: [],
      },
      {
        caseId: 'W2',
        kind: 'withholding',
        taxDate: '2026-11-15',
        inputs: {
          taxablePaise: '100000',
          supplyGstPaise: '18000',
          individualOrHuf: true,
          interstate: true,
        },
        expect: {
          withholdings: { ECOM_TDS: '0', GST_TCS: '500' },
          exempt: { ECOM_TDS: 'fy_aggregate_individual_huf_with_pan' },
        },
        requires: [],
      },
    ]);
    expect(registered).toMatchObject({ pass: true });
    expect(small).toMatchObject({ pass: true });
    expect(registered!.actual).toMatchObject({
      heads: { GST_TCS: { regime: expect.any(String), returnForm: expect.any(String) } },
    });
    expect(registered!.reads).toEqual(
      expect.arrayContaining(['tax.withholding.heads', 'tax.withholding.label']),
    );
  });

  it('einvoicePayload: the builder Payments registers with, its sections and hash', () => {
    const shipped = JSON.parse(file('IN-FY2026-27.v2.json')) as {
      goldenCases: { kind: string; inputs: Record<string, unknown> }[];
    };
    const payload = shipped.goldenCases.find((c) => c.kind === 'einvoicePayload')!;
    const [ok, totals] = run([
      {
        ...payload,
        caseId: 'E1',
        taxDate: '2026-11-15',
        expect: { DocDtls: { Typ: 'INV', No: 'CM/26-27/000001', Dt: '15/03/2027' } },
      },
      {
        ...payload,
        caseId: 'E2',
        taxDate: '2026-11-15',
        inputs: {
          ...payload.inputs,
          document: { ...(payload.inputs.document as object), totalPaise: '118001' },
        },
        expect: { applicableFrom: 'none' },
      },
    ]);
    expect(ok).toMatchObject({ pass: true });
    expect(ok!.actual!.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(ok!.reads).toEqual(
      expect.arrayContaining([
        'tax.einvoice.applicable_from',
        'tax.einvoice.document_kinds',
        'tax.einvoice.schema_version',
      ]),
    );
    expect(totals).toMatchObject({
      pass: false,
      problems: [expect.stringMatching(/^EINVOICE_TOTALS_DIFFER: /)],
    });
  });
});

describe('the shipped IN-FY2026-27 v2 pack', () => {
  it('parses, awaits the CA, and passes its cases on every row it could add', () => {
    const pack = read(file('IN-FY2026-27.v2.json'));
    expect(pack).toMatchObject({
      pack: 'IN-FY2026-27',
      version: 2,
      envelope: { signOff: { status: 'PENDING_SPECIALIST' }, basedOn: 'IN-FY2026-27/v1' },
    });
    expect([...new Set(pack.rows.map((r) => r.family))].sort()).toEqual([
      'einvoice',
      'gst_states',
      'levy',
      'withholding_head',
    ]);
    const now = new Date('2026-10-13T06:00:00Z');
    const manifest = diffPack(
      pack,
      pack.rows.map((_, i) => `cfv_${i}`),
      rowsOver(SEEDED),
      now,
    );
    const accepted = manifest.rows.map((r) => ({ ...r, decision: 'accept' as const }));
    const planned = plannedAsActive(planActivation(accepted, rowsOver(SEEDED), now).add);
    const results = runCases(
      manifest.cases,
      overlayReader(REGISTRY, rowsOver(SEEDED), planned),
      [taxCases],
      overlayRows(rowsOver(SEEDED), planned),
    );
    expect(results.filter((c) => !c.pass)).toEqual([]);
    expect(results.map((c) => c.check)).toEqual([
      'levyLine',
      'withholding',
      'einvoicePayload',
      'gstState',
      'gstState',
    ]);
  });
});
