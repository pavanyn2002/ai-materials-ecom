// Rule packs' pure rules (docs/design/configuration.md §5, §8, §10 S5): parsing and the registry's
// checks, the diff against the register, who may accept a row, the activation plan (C4), golden
// cases on Pricing's engines with the accepted rows overlaid, and March's reminder. The shipped
// pack `rule-packs/IN/IN-FY2026-27.json` parses and passes its own golden cases.
import { readFileSync } from 'node:fs';
import { AppError, DEFAULT_EDITION, partOn } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import { SETTING_DEFINITIONS } from '../src/app';
import { taxCases } from '../src/modules/pricing';
import {
  acceptBlocked,
  changeOf,
  countRows,
  diffPack,
  overlayReader,
  PACK,
  parsePack,
  planActivation,
  plannedAsActive,
  runCases,
  uncheckedKeys,
  valueCase,
  yearlyDue,
  type ActiveRow,
  type PackRow,
  type SettingDefinition,
} from '../src/modules/settings';
import { seededRows } from './seeded-rows';

const REGISTRY: ReadonlyMap<string, SettingDefinition> = new Map(
  SETTING_DEFINITIONS.map((d) => [d.key, d as SettingDefinition]),
);
/** The statutory rows the migrations seed, the 1961 Act's mapping before 1 April 2026 (TC-02). */
const SEEDED: ActiveRow[] = seededRows();
const rowsOver =
  (rows: readonly ActiveRow[]) =>
  (key: string): readonly ActiveRow[] =>
    rows.filter((r) => r.key === key);
const SHIPPED = readFileSync(
  new URL('../../../rule-packs/IN/IN-FY2026-27.json', import.meta.url),
  'utf8',
);

const ONE_CASE = [
  {
    check: 'value',
    input: { key: 'tax.gst_tcs.rate_bps', at: '2026-12-01' },
    expect: { value: 100 },
  },
];
const pack = (rows: unknown[], cases: unknown[] = ONE_CASE) =>
  JSON.stringify({ pack: 'IN-TEST-1', version: 1, country: 'IN', rows, cases });
const row = (over: Record<string, unknown> = {}) => ({
  key: 'tax.gst_tcs.rate_bps',
  value: 100,
  validFrom: '2026-11-01T00:00:00+05:30',
  citation: 'Notification under test',
  ...over,
});
const problemsOf = (work: () => unknown): string[] => {
  try {
    work();
  } catch (error) {
    if (error instanceof AppError) return (error.details as { problems: string[] }).problems;
    throw error;
  }
  return [];
};

/** A commercial setting this tree registers: the store's samples, or growth's (shared) without it. */
const COMMERCIAL = partOn(DEFAULT_EDITION, 'commerce')
  ? 'commerce.samples.max_per_order'
  : 'growth.points.min_redeem';

describe('parsing a pack (C1)', () => {
  it('refuses a file that is not JSON, or not a pack', () => {
    expect(problemsOf(() => parsePack('{', REGISTRY))).toEqual(['the file is not JSON']);
    const problems = problemsOf(() => parsePack(JSON.stringify({ pack: 'x' }), REGISTRY));
    expect(problems.join(' ')).toMatch(/pack/);
  });

  it('checks every row against the registry: statutory keys only, scopes, values, dates', () => {
    expect(problemsOf(() => parsePack(pack([row({ citation: '  ' })]), REGISTRY))).toEqual([
      expect.stringMatching(/^rows\.0\.citation: /),
    ]);
    const registry = problemsOf(() =>
      parsePack(
        pack([
          row({ key: 'no.such.key' }),
          row({ key: COMMERCIAL, value: 3 }),
          row({ value: 900 }),
          row({ scope: 'state:KA', key: 'tax.eway.threshold_paise', value: 100 }),
          row({ key: 'invoice.series.pattern', value: '{prefix}/{fy}/{seq:6}' }),
          row(),
          row(),
        ]),
        REGISTRY,
      ),
    );
    expect(registry).toEqual([
      'rows.0 (no.such.key): no.such.key is not a setting',
      `rows.1 (${COMMERCIAL}): a pack carries statutory settings only`,
      'rows.2 (tax.gst_tcs.rate_bps): the value must be between 0 and 500',
      'rows.3 (tax.eway.threshold_paise): a state is its two-digit GST state code, e.g. state:29',
      'rows.4 (invoice.series.pattern): an invoice series starts only on 1 April, 00:00 IST',
      // Rows 2, 5 and 6 share a key, scope and start.
      'rows.5 (tax.gst_tcs.rate_bps): appears twice in the pack',
      'rows.6 (tax.gst_tcs.rate_bps): appears twice in the pack',
    ]);
  });

  it('refuses a pack with no golden case, or a case that expects nothing (§5)', () => {
    expect(problemsOf(() => parsePack(pack([row()], []), REGISTRY))).toEqual([
      expect.stringMatching(/^cases: /),
    ]);
    expect(
      problemsOf(() =>
        parsePack(pack([row()], [{ check: 'value', input: {}, expect: {} }]), REGISTRY),
      ),
    ).toEqual(['cases.0.expect: a case expects at least one result']);
  });

  it('reads the shipped pack', () => {
    const file = parsePack(SHIPPED, REGISTRY);
    expect(file.pack).toBe('IN-FY2026-27');
    expect(file.rows.length).toBeGreaterThan(10);
    expect(file.rows.every((r) => r.citation.length > 20)).toBe(true);
  });
});

describe('the diff against the register (§4)', () => {
  const tcs = (validFrom: string, value: unknown, id = 'cfv_x'): ActiveRow => ({
    id,
    key: 'tax.gst_tcs.rate_bps',
    scope: 'default',
    value,
    validFrom: new Date(validFrom),
  });
  const at = (validFrom: string, value: unknown) => ({ scope: 'default', value, validFrom });

  it('names each row new, changed, unchanged, present or conflict', () => {
    const register = [tcs('2017-07-01T00:00:00+05:30', 50, 'cfv_a')];
    expect(changeOf(at('2026-11-01T00:00:00+05:30', 50), []).change).toBe('new');
    expect(changeOf(at('2026-11-01T00:00:00+05:30', 100), register)).toMatchObject({
      change: 'changed',
      current: { rowId: 'cfv_a', value: 50 },
    });
    expect(changeOf(at('2026-11-01T00:00:00+05:30', 50), register).change).toBe('unchanged');
    expect(changeOf(at('2017-07-01T00:00:00+05:30', 50), register).change).toBe('present');
    const later = [...register, tcs('2026-12-01T00:00:00+05:30', 75, 'cfv_b')];
    expect(changeOf(at('2026-11-01T00:00:00+05:30', 100), later)).toMatchObject({
      change: 'conflict',
      conflicts: [{ rowId: 'cfv_b', value: 75 }],
    });
    // Another scope is another value.
    expect(
      changeOf({ ...at('2026-11-01T00:00:00+05:30', 100), scope: 'state:29' }, later).change,
    ).toBe('new');
  });

  it('excludes a row already on the register and blocks accepting a same-instant clash', () => {
    const manifest = diffPack(
      parsePack(
        pack([row({ validFrom: '2017-07-01T00:00:00+05:30', value: 50 }), row()]),
        REGISTRY,
      ),
      ['cfv_1', 'cfv_2'],
      rowsOver(SEEDED),
      new Date('2026-10-13T06:00:00Z'),
    );
    expect(manifest.rows.map((r) => [r.change, r.decision, r.decidedBy])).toEqual([
      ['present', 'exclude', 'system'],
      ['changed', null, null],
    ]);
    expect(acceptBlocked(manifest.rows[0]!)).toMatch(/already on the register/);
    expect(acceptBlocked(manifest.rows[1]!)).toBeNull();
    const clash = changeOf(at('2026-11-01T00:00:00+05:30', 100), [
      tcs('2026-11-01T00:00:00+05:30', 75, 'cfv_c'),
    ]);
    expect(acceptBlocked({ ...clash, validFrom: '2026-11-01T00:00:00+05:30' })).toMatch(
      /starts at that moment/,
    );
    expect(countRows(manifest.rows)).toMatchObject({
      changed: 1,
      present: 1,
      excluded: 1,
      undecided: 1,
    });
  });
});

describe('the pack machine (§3)', () => {
  it('moves draft → reviewed → active, reopens to draft, rejects before it is active', () => {
    expect(PACK.can('draft', 'reviewed')).toBe(true);
    expect(PACK.can('reviewed', 'draft')).toBe(true);
    expect(PACK.can('reviewed', 'active')).toBe(true);
    expect(PACK.can('draft', 'active')).toBe(false);
    expect(PACK.can('active', 'rejected')).toBe(false);
    expect(PACK.can('rejected', 'draft')).toBe(false);
  });
});

const NOW = new Date('2026-10-13T06:00:00Z');
const planned = (rows: Partial<PackRow>[]): PackRow[] =>
  rows.map((r, i) => ({
    id: `cfv_${i}`,
    key: 'tax.gst_tcs.rate_bps',
    scope: 'default',
    value: 100,
    validFrom: '2026-11-01T00:00:00.000Z',
    citation: 'x',
    note: null,
    supersedes: null,
    change: 'changed',
    current: null,
    conflicts: [],
    decision: 'accept',
    decidedBy: 'usr_a',
    decidedAt: NOW.toISOString(),
    ...r,
  }));

describe('the activation plan (C4)', () => {
  it('keeps future dates; a passed date starts five minutes after activation; excluded rows stay out', () => {
    const plan = planActivation(
      planned([
        { id: 'cfv_future' },
        { id: 'cfv_old', validFrom: '2026-04-01T00:00:00+05:30', value: 75 },
        { id: 'cfv_older', validFrom: '2025-04-01T00:00:00+05:30', value: 60 },
        { id: 'cfv_out', key: 'tax.tds.ecommerce.rate_bps', decision: 'exclude' },
      ]),
      rowsOver(SEEDED),
      NOW,
    );
    expect(plan.add.map((a) => [a.row.id, a.validFrom.toISOString(), a.clamped])).toEqual([
      ['cfv_old', '2026-10-13T06:05:00.000Z', true],
      ['cfv_future', '2026-11-01T00:00:00.000Z', false],
    ]);
    expect(plan.skip).toEqual([
      {
        row: expect.objectContaining({ id: 'cfv_older' }),
        reason: expect.stringMatching(/superseded/),
      },
    ]);
  });

  it('skips a passed row whose value is already in force, and holds a passed invoice series', () => {
    const plan = planActivation(
      planned([{ validFrom: '2026-04-01T00:00:00+05:30', value: 50 }]),
      rowsOver(SEEDED),
      NOW,
    );
    expect(plan.add).toEqual([]);
    expect(plan.skip[0]!.reason).toBe('already the value in force');
    const series = planActivation(
      planned([
        {
          id: 'cfv_series',
          key: 'invoice.series.pattern',
          value: '{prefix}/{fy}/{seq:7}',
          validFrom: '2026-04-01T00:00:00+05:30',
        },
      ]),
      rowsOver(SEEDED),
      NOW,
    );
    expect(series).toEqual({
      add: [],
      skip: [],
      stale: [expect.objectContaining({ id: 'cfv_series' })],
    });
  });

  it('never lets a passed pack row undo a later correction on the register', () => {
    // Staff corrected TCS to 0.25% from 1 June 2026, after the pack's 1 April row was written.
    const corrected = [
      ...SEEDED,
      {
        id: 'cfv_staff',
        key: 'tax.gst_tcs.rate_bps',
        scope: 'default',
        value: 25,
        validFrom: new Date('2026-06-01T00:00:00+05:30'),
      },
    ];
    const plan = planActivation(
      planned([{ id: 'cfv_pack', validFrom: '2026-04-01T00:00:00+05:30', value: 100 }]),
      rowsOver(corrected),
      NOW,
    );
    expect(plan.add).toEqual([]);
    expect(plan.skip).toEqual([
      {
        row: expect.objectContaining({ id: 'cfv_pack' }),
        reason: 'superseded by a later register row from 2026-05-31T18:30:00.000Z',
      },
    ]);
    // A row of the pack still to come applies on its date.
    const later = planActivation(
      planned([{ id: 'cfv_next', validFrom: '2026-12-01T00:00:00+05:30', value: 100 }]),
      rowsOver(corrected),
      NOW,
    );
    expect(later.add.map((a) => [a.row.id, a.clamped])).toEqual([['cfv_next', false]]);
  });
});

describe('golden cases (§5)', () => {
  const runners = [valueCase(REGISTRY), taxCases];

  it('the shipped pack passes its own cases on the rows activating it would add, reading each key', () => {
    const file = parsePack(SHIPPED, REGISTRY);
    const manifest = diffPack(
      file,
      file.rows.map((_, i) => `cfv_pack_${i}`),
      rowsOver(SEEDED),
      NOW,
    );
    const accepted = manifest.rows.map((r) => ({ ...r, decision: 'accept' as const }));
    // Activated today, its passed rows start today: the cases run on exactly that.
    const plan = planActivation(accepted, rowsOver(SEEDED), NOW);
    expect(plan.add.length).toBeGreaterThan(0);
    expect(plan.add.every((a) => a.clamped)).toBe(true);
    const results = runCases(
      file.cases,
      overlayReader(REGISTRY, rowsOver(SEEDED), plannedAsActive(plan.add)),
      runners,
    );
    expect(results.filter((r) => !r.pass)).toEqual([]);
    expect(results.length).toBe(file.cases.length);
    expect(uncheckedKeys(plan.add, results)).toEqual([]);
  });

  it('runs on the planned starts, not the file dates, and names keys no case reads', () => {
    const rows = planned([
      { id: 'cfv_tcs', validFrom: '2026-04-01T00:00:00+05:30', value: 100 },
      {
        id: 'cfv_label',
        key: 'tax.tds.ecommerce.section_label',
        validFrom: '2026-04-01T00:00:00+05:30',
        value: 's.393',
      },
    ]);
    const plan = planActivation(rows, rowsOver(SEEDED), NOW);
    const reader = overlayReader(REGISTRY, rowsOver(SEEDED), plannedAsActive(plan.add));
    const [may, december] = runCases(
      [
        {
          check: 'value',
          input: { key: 'tax.gst_tcs.rate_bps', at: '2026-05-01' },
          expect: { value: 50 },
        },
        {
          check: 'value',
          input: { key: 'tax.gst_tcs.rate_bps', at: '2026-12-01' },
          expect: { value: 100 },
        },
      ],
      reader,
      runners,
    );
    // In May the register still answers 0.5%: the row starts at activation, in October.
    expect([may!.pass, december!.pass]).toEqual([true, true]);
    expect(may!.reads).toEqual(['tax.gst_tcs.rate_bps']);
    expect(uncheckedKeys(plan.add, [may!, december!])).toEqual(['tax.tds.ecommerce.section_label']);
  });

  it('takes a line rate from the register for the fee SAC, and refuses a code it has no rate for', () => {
    const reader = overlayReader(REGISTRY, rowsOver(SEEDED), []);
    const [fee, freight] = runCases(
      [
        {
          check: 'gstLine',
          input: { at: '2026-12-01', unitPaise: '100000', quantity: 1, code: '998599' },
          expect: { rateBps: 1800, cgstPaise: '9000' },
        },
        {
          check: 'gstLine',
          input: { at: '2026-12-01', unitPaise: '100000', quantity: 1, code: '996812' },
          expect: { rateBps: 1800 },
        },
      ],
      reader,
      runners,
    );
    expect(fee).toMatchObject({ pass: true });
    expect(fee!.reads).toEqual(
      expect.arrayContaining([
        'invoice.fees.sac',
        'tax.gst.fees_rate_bps',
        'tax.gst.allowed_rates_bps',
      ]),
    );
    expect(freight).toMatchObject({
      pass: false,
      problems: [expect.stringMatching(/has no rate on the register/)],
    });
  });

  it('fails on a mismatch, an unknown check, bad input or an excluded row the case needs', () => {
    const file = parsePack(SHIPPED, REGISTRY);
    const manifest = diffPack(
      file,
      file.rows.map((_, i) => `cfv_p${i}`),
      rowsOver(SEEDED),
      NOW,
    );
    // Every row excluded: nothing is planned, and the label stays the shipped one (TC-02's).
    const plan = planActivation(manifest.rows, rowsOver(SEEDED), NOW);
    expect(plan.add).toEqual([]);
    const reader = overlayReader(REGISTRY, rowsOver(SEEDED), plannedAsActive(plan.add));
    const [label] = runCases(file.cases.slice(0, 1), reader, runners);
    expect(label).toMatchObject({
      pass: false,
      problems: [
        'value: expected "s.393, e-commerce (ex 194-O)", got "s.393(1) Table Sl. 8(v) (ex 194-O)"',
      ],
    });
    const results = runCases(
      [
        { check: 'nope', input: {}, expect: {} },
        { check: 'feeGst', input: { at: '2026-05-01', feePaise: 'ten' }, expect: {} },
        { check: 'feeGst', input: { at: 'someday', feePaise: '100' }, expect: {} },
        { check: 'toString', input: {}, expect: {} },
      ],
      reader,
      runners,
    );
    expect(results.map((r) => [r.name, r.pass, r.problems[0]])).toEqual([
      ['nope #1', false, 'unknown check'],
      ['feeGst #2', false, expect.stringMatching(/^input feePaise/)],
      ['feeGst #3', false, expect.stringMatching(/input\.at must be a date/)],
      ['toString #4', false, 'unknown check'],
    ]);
  });
});

describe('March’s reminder (§10 S5)', () => {
  const yearly = [...REGISTRY.values()].filter((d) => d.tags?.includes('yearly')).map((d) => d.key);

  it('lists the yearly statutory keys with no row from the coming 1 April, weekly in March only', () => {
    expect(yearly.sort()).toEqual([
      'tax.gst_tcs.rate_bps',
      'tax.tds.ecommerce.exemption_ceiling_paise',
      'tax.tds.ecommerce.no_pan_rate_bps',
      'tax.tds.ecommerce.rate_bps',
      'tax.tds.ecommerce.section_label',
    ]);
    expect(
      yearlyDue(REGISTRY.values(), rowsOver(SEEDED), new Date('2027-02-28T12:00:00+05:30')),
    ).toBeNull();
    expect(
      yearlyDue(REGISTRY.values(), rowsOver(SEEDED), new Date('2027-03-09T09:00:00+05:30')),
    ).toEqual({
      financialYear: '2027-28',
      startsAt: new Date('2027-04-01T00:00:00+05:30'),
      week: 2,
      keys: yearly,
    });
    const confirmed = [
      ...SEEDED,
      ...yearly.map((key, i) => ({
        id: `cfv_y${i}`,
        key,
        scope: 'default',
        value: REGISTRY.get(key)!.default,
        validFrom: new Date('2027-04-01T00:00:00+05:30'),
      })),
    ];
    expect(
      yearlyDue(REGISTRY.values(), rowsOver(confirmed), new Date('2027-03-30T09:00:00+05:30')),
    ).toBeNull();
    expect(
      yearlyDue(REGISTRY.values(), rowsOver(SEEDED), new Date('2027-04-01T09:00:00+05:30')),
    ).toBeNull();
  });
});
