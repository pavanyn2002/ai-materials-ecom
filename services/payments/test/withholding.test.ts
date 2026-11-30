// Withholding heads in the breakdown (docs/design/adaptability.md §4.3): a breakdown sent before
// heads is today's two from its old fields; one sent with heads must agree with its old fields and
// posts today's two exactly as before; another head posts by its definition to the heads' account,
// and a head without a definition, of an unknown kind or to another account is held, never posted.
import { isAppError } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import {
  breakdownFromWire,
  breakdownToWire,
  checkBreakdown,
  type Breakdown,
  type BreakdownContext,
} from '../src/releases/breakdown';
import {
  definitionOf,
  HEAD_KEYS,
  withholdingsOf,
  type HeadDefinition,
  type Withholding,
} from '../src/releases/withholding';

const VENDOR = 'org_01M4T0000000000000000VEND1';
const CUSTOMER = 'usr_01M4T00000000000000000CVST';

/** The worked example (payments-ledger.md §5): TDS ₹100, TCS ₹500 as IGST. */
const worked: Breakdown = {
  payeeRef: VENDOR,
  payeeKind: 'vendor',
  gstClassification: 'registered',
  supplyPaise: 11_800_000n,
  supplyTaxablePaise: 10_000_000n,
  gst95Paise: 0n,
  platformFeePaise: 0n,
  platformFeeGstPaise: 0n,
  commissionPaise: 1_000_000n,
  commissionGstPaise: 180_000n,
  tdsPaise: 10_000n,
  tcsCgstPaise: 0n,
  tcsSgstPaise: 0n,
  tcsIgstPaise: 50_000n,
};

const TODAY: Withholding[] = [
  { head: 'ECOM_TDS', basePaise: 10_000_000n, rateBps: 10n, amountPaise: 10_000n },
  {
    head: 'GST_TCS',
    basePaise: 10_000_000n,
    rateBps: 50n,
    amountPaise: 50_000n,
    cgstPaise: 0n,
    sgstPaise: 0n,
    igstPaise: 50_000n,
  },
];
const STATE: Withholding = {
  head: 'STATE_TDS',
  basePaise: 10_000_000n,
  rateBps: 100n,
  amountPaise: 100_000n,
};
const STATE_DEFINITION: HeadDefinition = {
  code: 'STATE_TDS',
  computation: 'rate_on_gross_with_pan',
  exemption: 'none',
  appliesTo: ['goods', 'services'],
  ledgerAccounts: ['withholding_payable'],
};

const ctx = (over: Partial<BreakdownContext> = {}): BreakdownContext => ({
  customerRef: CUSTOMER,
  releasablePaise: 11_800_000n,
  payeeClassification: 'registered',
  payeeGrossThisYearPaise: 0n,
  tdsExemptionCeilingPaise: 50_000_000n,
  ...over,
});

const codeOf = (fn: () => unknown) => {
  try {
    fn();
    return undefined;
  } catch (error) {
    return isAppError(error) ? error.code : 'not-app-error';
  }
};

const byRole = (b: Breakdown, c: BreakdownContext) =>
  Object.fromEntries(checkBreakdown(b, c).lines.map((l) => [l.role, l.amount.amountPaise]));

describe('today’s two heads (C10)', () => {
  it('reads a breakdown sent before heads as ECOM_TDS and, registered, GST_TCS', () => {
    // The rate is not known from the old fields.
    expect(withholdingsOf(worked)).toEqual(TODAY.map((w) => ({ ...w, rateBps: undefined })));
    expect(
      withholdingsOf({ ...worked, gstClassification: 'unregistered', tcsIgstPaise: 0n }).map(
        (w) => w.head,
      ),
    ).toEqual(['ECOM_TDS']);
  });

  it('posts exactly the old lines and pays the same when the heads are sent', () => {
    const sent = { ...worked, withholdings: TODAY };
    expect(byRole(sent, ctx())).toEqual(byRole(worked, ctx()));
    expect(checkBreakdown(sent, ctx()).vendorPayablePaise).toBe(10_560_000n);
  });

  it('refuses heads that disagree with the old fields', () => {
    const tds = [{ ...TODAY[0]!, amountPaise: 20_000n }, TODAY[1]!];
    expect(codeOf(() => checkBreakdown({ ...worked, withholdings: tds }, ctx()))).toBe(
      'BREAKDOWN_INVALID_LINE',
    );
    const halves = [
      TODAY[0]!,
      { ...TODAY[1]!, cgstPaise: 25_000n, sgstPaise: 25_000n, igstPaise: 0n },
    ];
    expect(codeOf(() => checkBreakdown({ ...worked, withholdings: halves }, ctx()))).toBe(
      'BREAKDOWN_INVALID_LINE',
    );
    expect(codeOf(() => checkBreakdown({ ...worked, withholdings: [TODAY[0]!] }, ctx()))).toBe(
      'BREAKDOWN_INVALID_LINE',
    );
    const twice = [...TODAY, TODAY[0]!];
    expect(codeOf(() => checkBreakdown({ ...worked, withholdings: twice }, ctx()))).toBe(
      'BREAKDOWN_INVALID_LINE',
    );
  });

  it('round-trips the heads through the stored form, and leaves an old wire as it was', () => {
    const sent = { ...worked, withholdings: [...TODAY, STATE] };
    expect(breakdownFromWire(breakdownToWire(sent)).withholdings).toEqual(sent.withholdings);
    expect(breakdownToWire(worked)).not.toHaveProperty('withholdings');
  });
});

describe('a head besides today’s two', () => {
  const heads = new Map([['STATE_TDS', STATE_DEFINITION]]);
  const sent = { ...worked, withholdings: [...TODAY, STATE] };

  it('posts to the heads’ account under its own role and comes off the payee’s money', () => {
    const checked = checkBreakdown(sent, ctx({ heads }));
    expect(checked.vendorPayablePaise).toBe(10_460_000n);
    const line = checked.lines.find((l) => l.role === 'wh:STATE_TDS');
    expect(line).toMatchObject({ account: 'withholding_payable', partyRef: VENDOR });
    expect(line?.amount.amountPaise).toBe(-100_000n);
    // Today's lines are untouched.
    expect(byRole(sent, ctx({ heads }))).toMatchObject({ tds_194o: -10_000n, tcs_igst: -50_000n });
  });

  it('checks its amount by its kind, and its applicability', () => {
    const wrong = { ...worked, withholdings: [...TODAY, { ...STATE, amountPaise: 99_999n }] };
    expect(codeOf(() => checkBreakdown(wrong, ctx({ heads })))).toBe('BREAKDOWN_INVALID_LINE');
    const base = { ...worked, withholdings: [...TODAY, { ...STATE, basePaise: 9_000_000n }] };
    expect(codeOf(() => checkBreakdown(base, ctx({ heads })))).toBe('BREAKDOWN_INVALID_LINE');
    const goodsOnly = new Map([
      ['STATE_TDS', { ...STATE_DEFINITION, appliesTo: ['goods' as const] }],
    ]);
    expect(codeOf(() => checkBreakdown(sent, ctx({ heads: goodsOnly })))).toBe(
      'BREAKDOWN_INVALID_LINE',
    );
  });

  it('splits a GST head into CGST and SGST halves (odd paisa to CGST) or IGST', () => {
    const tcs: HeadDefinition = {
      code: 'STATE_TCS',
      computation: 'rate_on_net_taxable_gst_split',
      exemption: 'none',
      appliesTo: ['services'],
      ledgerAccounts: ['withholding_payable', 'withholding_payable', 'withholding_payable'],
    };
    const split = (cgst: bigint, sgst: bigint, igst: bigint): Breakdown => ({
      ...worked,
      withholdings: [
        ...TODAY,
        {
          head: 'STATE_TCS',
          basePaise: 10_000_000n,
          rateBps: 25n,
          amountPaise: cgst + sgst + igst,
          cgstPaise: cgst,
          sgstPaise: sgst,
          igstPaise: igst,
        },
      ],
    });
    const c = ctx({ heads: new Map([['STATE_TCS', tcs]]) });
    expect(byRole(split(12_500n, 12_500n, 0n), c)).toMatchObject({
      'wh:STATE_TCS:cgst': -12_500n,
      'wh:STATE_TCS:sgst': -12_500n,
    });
    expect(byRole(split(0n, 0n, 25_000n), c)).toMatchObject({ 'wh:STATE_TCS:igst': -25_000n });
    expect(codeOf(() => checkBreakdown(split(20_000n, 5_000n, 0n), c))).toBe(
      'BREAKDOWN_INVALID_LINE',
    );
  });

  it('is held, never posted, without a definition', () => {
    expect(codeOf(() => checkBreakdown(sent, ctx()))).toBe('WITHHOLDING_HEAD_UNKNOWN');
  });
});

describe('a head’s definition from the register', () => {
  const values = (over: Record<string, unknown> = {}) =>
    new Map<string, unknown>(
      Object.entries({
        [HEAD_KEYS.computation]: 'rate_on_gross_with_pan',
        [HEAD_KEYS.exemption]: 'none',
        [HEAD_KEYS.appliesTo]: ['goods', 'services'],
        [HEAD_KEYS.ledgerAccounts]: ['withholding_payable'],
        ...over,
      }),
    );

  it('is read when its kinds and account are ones this release knows', () => {
    expect(definitionOf('STATE_TDS', values())).toEqual(STATE_DEFINITION);
  });

  it('is held for a kind this release lacks, or an account no head may post to', () => {
    expect(definitionOf('X_TDS', values({ [HEAD_KEYS.computation]: 'slab_on_turnover' }))).toEqual({
      held: expect.stringMatching(/computation slab_on_turnover/),
    });
    expect(
      definitionOf('X_TDS', values({ [HEAD_KEYS.ledgerAccounts]: ['commission_revenue'] })),
    ).toEqual({
      held: expect.stringMatching(/ledger accounts/),
    });
    expect(
      definitionOf('X_TDS', values({ [HEAD_KEYS.ledgerAccounts]: ['tds_194o_payable'] })),
    ).toEqual({
      held: expect.stringMatching(/ledger accounts/),
    });
    expect(definitionOf('X_TDS', values({ [HEAD_KEYS.appliesTo]: undefined }))).toEqual({
      held: expect.stringMatching(/applicability/),
    });
  });
});

// --- R3-17 review ----------------------------------------------------------------------------

const statusOf = (fn: () => unknown) => {
  try {
    fn();
    return 200;
  } catch (error) {
    return isAppError(error) ? error.status : 500;
  }
};

describe('today’s two heads beyond their amounts', () => {
  /** The rows core-api prices today's two heads with (their old keys, C10). */
  const refs = [
    { key: 'tax.tds.ecommerce.rate_bps', rowId: null, value: 10 },
    { key: 'tax.tds.ecommerce.no_pan_rate_bps', rowId: null, value: 500 },
    { key: 'tax.gst_tcs.rate_bps', rowId: null, value: 50 },
  ];
  const sent = (withholdings: Withholding[], over: Partial<Breakdown> = {}): Breakdown => ({
    ...worked,
    settingRefs: refs,
    withholdings,
    ...over,
  });

  it('takes them as core-api prices them', () => {
    expect(statusOf(() => checkBreakdown(sent(TODAY), ctx()))).toBe(200);
    // Payments does not know the payee's PAN: 194-O's rate without PAN is one it was priced with.
    expect(
      statusOf(() => checkBreakdown(sent([{ ...TODAY[0]!, rateBps: 500n }, TODAY[1]!]), ctx())),
    ).toBe(200);
  });

  it('refuses a base other than the supply’s taxable value (422)', () => {
    const tds = sent([{ ...TODAY[0]!, basePaise: 9_000_000n }, TODAY[1]!]);
    expect(statusOf(() => checkBreakdown(tds, ctx()))).toBe(422);
    expect(codeOf(() => checkBreakdown(tds, ctx()))).toBe('BREAKDOWN_INVALID_LINE');
    const tcs = sent([TODAY[0]!, { ...TODAY[1]!, basePaise: 11_800_000n }]);
    expect(statusOf(() => checkBreakdown(tcs, ctx()))).toBe(422);
  });

  it('refuses an exemption other than 194-O’s own (422)', () => {
    const exempt = (exemptReason: string) =>
      sent([{ ...TODAY[0]!, amountPaise: 0n, exemptReason }, TODAY[1]!], {
        tdsPaise: 0n,
        tdsExemptReason: 'below_5_lakh_individual',
      });
    expect(
      statusOf(() => checkBreakdown(exempt('fy_aggregate_individual_huf_with_pan'), ctx())),
    ).toBe(200);
    expect(statusOf(() => checkBreakdown(exempt('below_5_lakh_individual'), ctx()))).toBe(422);
    expect(statusOf(() => checkBreakdown(exempt('none'), ctx()))).toBe(422);
  });

  it('refuses a rate the breakdown was not priced with (422)', () => {
    const tds = sent([{ ...TODAY[0]!, rateBps: 20n }, TODAY[1]!]);
    expect(statusOf(() => checkBreakdown(tds, ctx()))).toBe(422);
    const tcs = sent([TODAY[0]!, { ...TODAY[1]!, rateBps: 100n }]);
    expect(statusOf(() => checkBreakdown(tcs, ctx()))).toBe(422);
    // Without the rows (a breakdown that names none), the amounts are what is checked, as before.
    expect(
      statusOf(() =>
        checkBreakdown(
          sent(
            TODAY.map((w) => ({ ...w, rateBps: 1n })),
            { settingRefs: undefined },
          ),
          ctx(),
        ),
      ),
    ).toBe(200);
  });
});

describe('a head besides today’s two at a rate of 0', () => {
  const heads = new Map([['STATE_TDS', STATE_DEFINITION]]);
  const at = (amountPaise: bigint): Breakdown => ({
    ...worked,
    withholdings: [...TODAY, { ...STATE, rateBps: 0n, amountPaise }],
  });

  it('withholds nothing, not the one paisa a rate rounded to nothing does', () => {
    expect(checkBreakdown(at(0n), ctx({ heads })).vendorPayablePaise).toBe(10_560_000n);
    expect(codeOf(() => checkBreakdown(at(1n), ctx({ heads })))).toBe('BREAKDOWN_INVALID_LINE');
  });
});
