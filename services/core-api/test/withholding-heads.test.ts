// Withholding heads as data (docs/design/adaptability.md §4.3, R3-17): with today's two heads in
// force every release prices exactly as before (C10, against the old formula); a renumbered
// section is one dated row; a new head added by a pack withholds from its date and is a head of
// its own; a head in force without its rows is never priced; today's heads' rates stay their old
// keys for one release, so a value is never in two places.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SETTING_DEFINITIONS } from '../src/app';
import {
  headCitation,
  HEAD_COMPUTATION,
  HEAD_RATE,
  HEAD_SECTION,
  priceWithholding,
  releaseBreakdown,
  splitGst,
  taxCases,
  taxParamsAt,
  WITHHOLDING_HEADS,
  type ReleaseInput,
  type TaxParams,
} from '../src/modules/pricing';
import {
  diffPack,
  overlayReader,
  parsePack,
  planActivation,
  plannedAsActive,
  runCases,
  scopeProblems,
  uncheckedKeys,
  valueCase,
  type ActiveRow,
  type SettingDefinition,
  type SettingsReader,
} from '../src/modules/settings';

const REGISTRY: ReadonlyMap<string, SettingDefinition> = new Map(
  SETTING_DEFINITIONS.map((d) => [d.key, d as SettingDefinition]),
);
const SINCE = '2017-07-01T00:00:00+05:30';
const row = (
  key: string,
  scope: string,
  value: unknown,
  from: string,
  id = `cfv_${key}_${scope}_${from}`,
): ActiveRow => ({ id, key, scope, value, validFrom: new Date(from) });
/**
 * The register as the migrations seed it: each unscoped statutory key's shipped value (0095), and
 * today's two heads' own rows (0134). A head's keys have no default-scope row.
 */
const SEEDED: ActiveRow[] = [
  ...SETTING_DEFINITIONS.filter((d) => d.kind === 'statutory' && d.scopes.includes('default')).map(
    (d, i) => row(d.key, 'default', d.default, SINCE, `cfv_seed_${i}`),
  ),
  row('tax.withholding.regime', 'head:ECOM_TDS', 'INCOME_TAX', SINCE),
  row('tax.withholding.act', 'head:ECOM_TDS', 'Income-tax Act, 1961', SINCE),
  row('tax.withholding.label', 'head:ECOM_TDS', 'TDS on e-commerce payouts', SINCE),
  row('tax.withholding.return_form', 'head:ECOM_TDS', 'TDS_26Q', SINCE),
  row('tax.withholding.regime', 'head:GST_TCS', 'GST', SINCE),
  row('tax.withholding.act', 'head:GST_TCS', 'Central Goods and Services Tax Act, 2017', SINCE),
  row('tax.withholding.section', 'head:GST_TCS', '52', SINCE),
  row('tax.withholding.label', 'head:GST_TCS', 'GST TCS by the e-commerce operator', SINCE),
  row('tax.withholding.return_form', 'head:GST_TCS', 'GSTR_8', SINCE),
  // TC-07 (0160): the labour levies defined, each off.
  ...['KA_GIG_WELFARE', 'BOCW_CESS', 'SSC_PLATFORM'].map((code) =>
    row('tax.labour_levy.enabled', `head:${code}`, false, SINCE),
  ),
];
const readerOver = (rows: readonly ActiveRow[]): SettingsReader =>
  overlayReader(REGISTRY, (key) => rows.filter((r) => r.key === key), []);

/** A state's withholding on platform payouts, in force from 1 December 2026: 1% of the taxable value. */
const FROM = '2026-12-01T00:00:00+05:30';
const STATE_TDS = (from = FROM): ActiveRow[] => [
  row(WITHHOLDING_HEADS.key, 'default', ['ECOM_TDS', 'GST_TCS', 'STATE_TDS'], from),
  row('tax.withholding.computation', 'head:STATE_TDS', 'rate_on_gross_with_pan', from),
  row('tax.withholding.exemption', 'head:STATE_TDS', 'none', from),
  row('tax.withholding.applies_to', 'head:STATE_TDS', ['goods', 'services'], from),
  row('tax.withholding.ledger_accounts', 'head:STATE_TDS', ['withholding_payable'], from),
  row('tax.withholding.rate_bps', 'head:STATE_TDS', 100, from),
  row('tax.withholding.no_pan_rate_bps', 'head:STATE_TDS', 200, from),
];

const BEFORE = new Date('2026-11-15T12:00:00+05:30');
const AFTER = new Date('2026-12-15T12:00:00+05:30');

const release = (tax: TaxParams, over: Partial<ReleaseInput> = {}): ReleaseInput => ({
  payeeRef: 'org_vendor',
  payeeKind: 'vendor',
  gstClassification: 'registered',
  taxablePaise: 10_000_000n,
  supplyGstPaise: 1_800_000n,
  commissionBps: 1000n,
  interstate: false,
  tax,
  payee: { hasPan: true, individualOrHuf: false, grossThisYearPaise: 0n },
  ...over,
});

/** The formula as it was before heads (compute.ts before R3-17): TDS, TCS and the payee's net. */
function before(input: ReleaseInput) {
  const pct = (paise: bigint, bps: bigint) => {
    const v = paise * bps;
    return v / 10_000n + (v % 10_000n >= 5_000n ? 1n : 0n);
  };
  const registered = input.gstClassification === 'registered';
  const supply = registered ? input.taxablePaise + input.supplyGstPaise : input.taxablePaise;
  const { tax, payee } = input;
  const exempt =
    payee.individualOrHuf &&
    payee.hasPan &&
    payee.grossThisYearPaise + supply <= tax.tdsExemptionCeilingPaise;
  const due = pct(input.taxablePaise, payee.hasPan ? tax.tdsBps : tax.tdsNoPanBps);
  const tds = exempt ? 0n : due > 0n ? due : 1n;
  const tcs = registered
    ? splitGst(pct(input.taxablePaise, tax.tcsBps), input.interstate)
    : splitGst(0n, false);
  return { tds, exempt, tcs };
}

describe('today’s two heads price as before (C10)', () => {
  it('prices every release as the old formula did, from the seeded register', () => {
    const tax = taxParamsAt(readerOver(SEEDED), AFTER);
    expect(tax.heads?.map((h) => h.code)).toEqual(['ECOM_TDS', 'GST_TCS']);
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10_000_000_000n }),
        fc.constantFrom(0n, 500n, 1800n, 4000n),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        fc.bigInt({ min: 0n, max: 100_000_000n }),
        fc.constantFrom('vendor' as const, 'seller' as const),
        (taxable, gstBps, registered, interstate, hasPan, individualOrHuf, gross, payeeKind) => {
          const supplyGst = (taxable * (registered ? gstBps : 1800n)) / 10_000n || 1n;
          const input = release(tax, {
            payeeKind,
            gstClassification: registered ? 'registered' : 'unregistered',
            taxablePaise: taxable,
            supplyGstPaise: supplyGst,
            interstate,
            payee: { hasPan, individualOrHuf, grossThisYearPaise: gross },
          });
          const old = before(input);
          const { breakdown, payeeNetPaise } = releaseBreakdown(input);
          expect(breakdown.tdsPaise).toBe(old.tds);
          expect(breakdown.tdsExemptReason !== undefined).toBe(old.exempt);
          expect([breakdown.tcsCgstPaise, breakdown.tcsSgstPaise, breakdown.tcsIgstPaise]).toEqual([
            old.tcs.cgstPaise,
            old.tcs.sgstPaise,
            old.tcs.igstPaise,
          ]);
          // The old fields are their heads, and nothing else is withheld.
          const heads = breakdown.withholdings ?? [];
          expect(heads.map((w) => w.head)).toEqual(
            registered ? ['ECOM_TDS', 'GST_TCS'] : ['ECOM_TDS'],
          );
          const tcs = old.tcs.cgstPaise + old.tcs.sgstPaise + old.tcs.igstPaise;
          expect(heads.reduce((s, w) => s + w.amountPaise, 0n)).toBe(old.tds + tcs);
          expect(payeeNetPaise).toBe(
            breakdown.supplyPaise -
              old.tds -
              tcs -
              breakdown.commissionPaise -
              breakdown.commissionGstPaise,
          );
          // The same as without heads at all (a caller that builds its rates by hand).
          const legacy = releaseBreakdown({ ...input, tax: { ...tax, heads: undefined } });
          expect({ ...legacy.breakdown, settingRefs: undefined }).toEqual({
            ...breakdown,
            settingRefs: undefined,
          });
        },
      ),
      { numRuns: 300 },
    );
  });

  it('keeps today’s refs first, and adds the heads list’s row', () => {
    const tax = taxParamsAt(readerOver(SEEDED), AFTER);
    expect(tax.refs.map((r) => r.key)).toEqual([
      'tax.gst.fees_rate_bps',
      'tax.tds.ecommerce.rate_bps',
      'tax.tds.ecommerce.no_pan_rate_bps',
      'tax.gst_tcs.rate_bps',
      'tax.tds.ecommerce.exemption_ceiling_paise',
      'tax.withholding.heads',
    ]);
  });
});

describe('today’s heads keep their old keys for one release', () => {
  it('refuses a value at a head scope its old key still holds, and takes any other head', () => {
    expect(scopeProblems(HEAD_RATE, 'head:ECOM_TDS')[0]).toMatch(/tax\.tds\.ecommerce\.rate_bps/);
    expect(scopeProblems(HEAD_RATE, 'head:GST_TCS')[0]).toMatch(/tax\.gst_tcs\.rate_bps/);
    expect(scopeProblems(HEAD_SECTION, 'head:ECOM_TDS')[0]).toMatch(/section_label/);
    expect(scopeProblems(HEAD_COMPUTATION, 'head:GST_TCS')[0]).toMatch(/until the next release/);
    expect(scopeProblems(HEAD_SECTION, 'head:GST_TCS')).toEqual([]);
    expect(scopeProblems(HEAD_RATE, 'head:STATE_TDS')).toEqual([]);
    expect(scopeProblems(HEAD_RATE, 'head:state_tds')).toEqual([
      'a head is its code in capitals, e.g. head:ECOM_TDS',
    ]);
    expect(scopeProblems(HEAD_RATE, 'default')).toEqual(['this setting needs a scope']);
  });

  it('prices ECOM_TDS at a new 194-O rate written to its old key', () => {
    const rows = [...SEEDED, row('tax.tds.ecommerce.rate_bps', 'default', 20, FROM, 'cfv_new_tds')];
    const { breakdown } = releaseBreakdown(release(taxParamsAt(readerOver(rows), AFTER)));
    expect(breakdown.tdsPaise).toBe(20_000n);
    expect(breakdown.withholdings?.[0]).toMatchObject({
      head: 'ECOM_TDS',
      rateBps: 20n,
      amountPaise: 20_000n,
    });
    expect(breakdown.settingRefs).toContainEqual({
      key: 'tax.tds.ecommerce.rate_bps',
      rowId: 'cfv_new_tds',
      value: 20,
    });
  });
});

describe('a renumbered section is one dated row', () => {
  it('changes what a head cites from its date, nothing else', () => {
    const renumbered = [...SEEDED, row('tax.withholding.section', 'head:GST_TCS', '52A', FROM)];
    const reader = readerOver(renumbered);
    expect(headCitation(reader, 'GST_TCS', BEFORE).section).toBe('52');
    expect(headCitation(reader, 'GST_TCS', AFTER).section).toBe('52A');
    // ECOM_TDS cites its old label key, so a renumbering is that key's one row: here the 1961
    // Act's 194-O named again over the shipped 2025 Act's section (TC-02).
    const tds = [...SEEDED, row('tax.tds.ecommerce.section_label', 'default', '194-O', FROM)];
    expect(headCitation(readerOver(tds), 'ECOM_TDS', BEFORE).section).toBe(
      's.393(1) Table Sl. 8(v) (ex 194-O)',
    );
    expect(headCitation(readerOver(tds), 'ECOM_TDS', AFTER).section).toBe('194-O');
    // The amounts do not move.
    const at = (r: SettingsReader, when: Date) =>
      releaseBreakdown(release(taxParamsAt(r, when))).breakdown;
    expect(at(reader, AFTER).withholdings).toEqual(at(readerOver(SEEDED), AFTER).withholdings);
  });
});

describe('a new head withholds from its date', () => {
  const reader = readerOver([...SEEDED, ...STATE_TDS()]);

  it('is not priced before its date, and is a head of its own after it', () => {
    const early = releaseBreakdown(release(taxParamsAt(reader, BEFORE)));
    expect(early.breakdown.withholdings?.map((w) => w.head)).toEqual(['ECOM_TDS', 'GST_TCS']);

    const late = releaseBreakdown(release(taxParamsAt(reader, AFTER)));
    expect(late.breakdown.withholdings?.map((w) => w.head)).toEqual([
      'ECOM_TDS',
      'GST_TCS',
      'STATE_TDS',
    ]);
    expect(late.breakdown.withholdings?.[2]).toEqual({
      head: 'STATE_TDS',
      basePaise: 10_000_000n,
      rateBps: 100n,
      amountPaise: 100_000n,
    });
    // The old fields stay today's two; the payee is paid less by the new head only.
    expect(late.breakdown).toMatchObject({
      tdsPaise: early.breakdown.tdsPaise,
      tcsCgstPaise: early.breakdown.tcsCgstPaise,
      tcsSgstPaise: early.breakdown.tcsSgstPaise,
    });
    expect(late.payeeNetPaise).toBe(early.payeeNetPaise - 100_000n);
    // Its rows go with the breakdown, read in its scope.
    expect(late.breakdown.settingRefs).toContainEqual(
      expect.objectContaining({
        key: 'tax.withholding.rate_bps',
        scope: 'head:STATE_TDS',
        value: 100,
      }),
    );
  });

  it('applies only where its applicability says, and at the no-PAN rate without PAN', () => {
    const tax = taxParamsAt(reader, AFTER);
    const unregistered = releaseBreakdown(
      release(tax, { gstClassification: 'unregistered', supplyGstPaise: 1_800_000n }),
    );
    expect(unregistered.breakdown.withholdings?.map((w) => w.head)).toEqual(['ECOM_TDS']);
    const noPan = releaseBreakdown(
      release(tax, { payee: { hasPan: false, individualOrHuf: false, grossThisYearPaise: 0n } }),
    );
    expect(noPan.breakdown.withholdings?.[2]).toMatchObject({
      rateBps: 200n,
      amountPaise: 200_000n,
    });
  });

  it('splits a GST head into halves within a state and IGST across', () => {
    const head = {
      code: 'STATE_TCS',
      computation: 'rate_on_net_taxable_gst_split' as const,
      exemption: 'none' as const,
      appliesTo: ['goods' as const],
      rateBps: 25n,
    };
    const input = {
      taxablePaise: 1_000_001n,
      supplyPaise: 1_180_001n,
      releaseClass: 'goods' as const,
      payee: { hasPan: true, individualOrHuf: false, grossThisYearPaise: 0n },
    };
    expect(priceWithholding(head, { ...input, interstate: false })).toEqual({
      head: 'STATE_TCS',
      basePaise: 1_000_001n,
      rateBps: 25n,
      amountPaise: 2_500n,
      cgstPaise: 1_250n,
      sgstPaise: 1_250n,
      igstPaise: 0n,
    });
    expect(priceWithholding(head, { ...input, interstate: true })).toMatchObject({
      igstPaise: 2_500n,
      cgstPaise: 0n,
    });
    expect(
      priceWithholding(head, { ...input, releaseClass: 'services', interstate: false }),
    ).toBeNull();
  });

  it('is never priced while a row it needs is missing (SETTING_MISSING)', () => {
    // Listed, but its rate has no row: statutory keys never fall back to a default (C6).
    const incomplete = readerOver([
      ...SEEDED,
      ...STATE_TDS().filter((r) => r.key !== 'tax.withholding.rate_bps'),
    ]);
    expect(() => taxParamsAt(incomplete, AFTER)).toThrow(/tax\.withholding\.rate_bps/);
    // Before it is listed, nothing of it is read.
    expect(() => taxParamsAt(incomplete, BEFORE)).not.toThrow();
  });

  it('comes in a rule pack with golden cases that read each of its keys', () => {
    const NOW = new Date('2026-10-13T06:00:00Z');
    const cite = 'State notification under test';
    const rows = STATE_TDS().map((r) => ({
      key: r.key,
      ...(r.scope === 'default' ? {} : { scope: r.scope }),
      value: r.value,
      validFrom: FROM,
      citation: cite,
    }));
    const meta = [
      ['tax.withholding.regime', 'INCOME_TAX'],
      ['tax.withholding.act', 'State Tax on Platform Payouts Act, 2026'],
      ['tax.withholding.section', '12'],
      ['tax.withholding.label', 'State TDS on platform payouts'],
      ['tax.withholding.return_form', 'STATE_TDS_Q'],
    ] as const;
    const content = JSON.stringify({
      pack: 'IN-TEST-HEADS',
      version: 1,
      country: 'IN',
      rows: [
        ...rows,
        ...meta.map(([key, value]) => ({
          key,
          scope: 'head:STATE_TDS',
          value,
          validFrom: FROM,
          citation: cite,
        })),
      ],
      cases: [
        {
          name: 'State TDS from December',
          check: 'settlement',
          input: { at: '2026-12-15', taxablePaise: '6000000', supplyGstPaise: '1080000' },
          expect: {
            tdsPaise: '6000',
            withholdings: { ECOM_TDS: '6000', GST_TCS: '30000', STATE_TDS: '60000' },
          },
        },
        {
          name: 'Not in November',
          check: 'settlement',
          input: { at: '2026-11-15', taxablePaise: '6000000', supplyGstPaise: '1080000' },
          expect: { withholdings: { ECOM_TDS: '6000', GST_TCS: '30000' } },
        },
        {
          name: 'Without PAN',
          check: 'settlement',
          input: {
            at: '2026-12-15',
            taxablePaise: '6000000',
            supplyGstPaise: '1080000',
            hasPan: false,
          },
          expect: { withholdings: { ECOM_TDS: '300000', GST_TCS: '30000', STATE_TDS: '120000' } },
        },
        ...[...meta, ['tax.withholding.ledger_accounts', ['withholding_payable']] as const].map(
          ([key, value]) => ({
            check: 'value',
            input: { key, scope: 'head:STATE_TDS', at: '2026-12-15' },
            expect: { value },
          }),
        ),
      ],
    });
    const file = parsePack(content, REGISTRY);
    const rowsOf = (key: string) => SEEDED.filter((r) => r.key === key);
    const manifest = diffPack(
      file,
      file.rows.map((_, i) => `cfv_head_${i}`),
      rowsOf,
      NOW,
    );
    const accepted = manifest.rows.map((r) => ({ ...r, decision: 'accept' as const }));
    const plan = planActivation(accepted, rowsOf, NOW);
    expect(plan.add.every((a) => !a.clamped)).toBe(true);
    const results = runCases(
      file.cases,
      overlayReader(REGISTRY, rowsOf, plannedAsActive(plan.add)),
      [valueCase(REGISTRY), taxCases],
    );
    expect(results.filter((r) => !r.pass)).toEqual([]);
    expect(uncheckedKeys(plan.add, results)).toEqual([]);
  });
});

describe('a head at a rate of 0 (R3-17 review)', () => {
  const input = {
    taxablePaise: 1_000_000n,
    supplyPaise: 1_180_000n,
    interstate: true,
    releaseClass: 'services' as const,
    payee: { hasPan: true, individualOrHuf: false, grossThisYearPaise: 0n },
  };
  const head = {
    code: 'STATE_TDS',
    computation: 'rate_on_gross_with_pan' as const,
    exemption: 'none' as const,
    appliesTo: ['services' as const],
    rateBps: 0n,
    noPanRateBps: 0n,
  };

  it('withholds nothing for a new head; 194-O keeps its one paisa, as the old formula did', () => {
    expect(priceWithholding(head, input)).toMatchObject({ rateBps: 0n, amountPaise: 0n });
    const noPan = { ...input, payee: { ...input.payee, hasPan: false } };
    expect(priceWithholding(head, noPan)?.amountPaise).toBe(0n);
    // A rate that rounds to nothing still withholds one paisa.
    expect(
      priceWithholding({ ...head, rateBps: 1n }, { ...input, taxablePaise: 100n })?.amountPaise,
    ).toBe(1n);
    expect(priceWithholding({ ...head, code: 'ECOM_TDS' }, input)?.amountPaise).toBe(1n);
  });
});
