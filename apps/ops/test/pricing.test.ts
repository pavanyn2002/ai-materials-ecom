// Pricing configuration as Ops type and read it: percentages to basis points and paise exactly,
// effective dates never in the past, and the preview read back in rupees.
import { describe, expect, it } from 'vitest';
import {
  bpsFromPercent,
  effectiveFrom,
  effectiveStates,
  paiseOrZero,
  parsePreview,
  parseRate,
  parseRule,
  parseTaxRate,
  parseTradeTier,
  parseVolumeRule,
  parseWorkItemIds,
  percent,
  previewLines,
  ruleCharge,
} from '../src/lib/pricing';

const NOW = new Date('2026-10-16T06:30:00.000Z'); // 12:00 IST
const WKI = 'wki_01HZY3K5W9Q7V4T2R8N6M0P1XA';

describe('percentages and basis points', () => {
  it('shows basis points as a percentage', () => {
    expect(percent(1000)).toBe('10%');
    expect(percent(250)).toBe('2.5%');
    expect(percent(5)).toBe('0.05%');
    expect(percent(0)).toBe('0%');
  });

  it('reads a typed percentage as whole basis points, exactly', () => {
    expect(bpsFromPercent('10')).toBe(1000);
    expect(bpsFromPercent('2.5')).toBe(250);
    expect(bpsFromPercent(' 0.05 % ')).toBe(5);
    expect(bpsFromPercent('100')).toBe(10_000);
    // 0.29 * 10000 is 2899.9999999999995 in floating point.
    expect(bpsFromPercent('0.29')).toBe(29);
  });

  it('refuses negatives, more than 100, fractions of a basis point and words', () => {
    expect(bpsFromPercent('-1')).toBeNull();
    expect(bpsFromPercent('100.01')).toBeNull();
    expect(bpsFromPercent('0.125')).toBeNull();
    expect(bpsFromPercent('ten')).toBeNull();
    expect(bpsFromPercent('')).toBeNull();
  });

  it('shows what a rule charges', () => {
    expect(ruleCharge({ rateBps: 1000, amountPaise: null })).toBe('10%');
    expect(ruleCharge({ rateBps: null, amountPaise: '4900' })).toBe('₹49.00 fixed');
  });
});

describe('paiseOrZero', () => {
  it('allows zero where a payee has earned nothing yet', () => {
    expect(paiseOrZero('0')).toBe('0');
    expect(paiseOrZero('₹0.00')).toBe('0');
    expect(paiseOrZero('1,50,000')).toBe('15000000');
  });

  it('refuses negatives and fractions of a paisa', () => {
    expect(paiseOrZero('-5')).toBeNull();
    expect(paiseOrZero('1.005')).toBeNull();
  });
});

describe('effectiveFrom', () => {
  it('is now when left empty', () => {
    expect(effectiveFrom('', NOW)).toEqual({ ok: true, iso: NOW.toISOString() });
  });

  it('reads the date and time as India time', () => {
    expect(effectiveFrom('2026-11-01T00:00', NOW)).toEqual({
      ok: true,
      iso: '2026-10-31T18:30:00.000Z',
    });
  });

  it('refuses a past date: past prices never change', () => {
    expect(effectiveFrom('2026-10-16T11:00', NOW)).toEqual({ ok: false });
  });

  it('allows the current minute, within core-api’s clock skew', () => {
    expect(effectiveFrom('2026-10-16T12:00', NOW).ok).toBe(true);
  });

  it('refuses dates that do not exist and text that is not a date', () => {
    expect(effectiveFrom('2027-02-30T10:00', NOW)).toEqual({ ok: false });
    expect(effectiveFrom('2027-01-01T24:30', NOW)).toEqual({ ok: false });
    expect(effectiveFrom('tomorrow', NOW)).toEqual({ ok: false });
    expect(effectiveFrom('2027-01-01', NOW)).toEqual({ ok: false });
  });
});

describe('effectiveStates', () => {
  it('marks each version scheduled, in force or superseded, per key', () => {
    const rows = [
      { key: 'a', effectiveFrom: '2026-12-01T00:00:00.000Z' },
      { key: 'a', effectiveFrom: '2026-10-01T00:00:00.000Z' },
      { key: 'a', effectiveFrom: '2026-09-01T00:00:00.000Z' },
      { key: 'b', effectiveFrom: '2026-09-01T00:00:00.000Z' },
    ];
    expect(effectiveStates(rows, (r) => r.key, NOW)).toEqual([
      'scheduled',
      'in_force',
      'superseded',
      'in_force',
    ]);
  });
});

describe('parseRule', () => {
  const base = {
    kind: 'commission',
    scope: 'default',
    percent: '10',
    amount: '',
    effectiveFrom: '',
  };

  it('takes a commission as a percentage', () => {
    expect(parseRule(base, NOW)).toEqual({
      ok: true,
      body: {
        kind: 'commission',
        scope: 'default',
        rateBps: 1000,
        effectiveFrom: NOW.toISOString(),
      },
    });
  });

  it('takes a platform fee as a fixed amount in paise', () => {
    const parsed = parseRule(
      { ...base, kind: 'platform_fee', scope: 'service:tiling', percent: '', amount: '49' },
      NOW,
    );
    expect(parsed).toMatchObject({ ok: true, body: { amountPaise: '4900' } });
  });

  it('refuses a fixed commission, both or neither charge, a bad scope or a past date', () => {
    expect(parseRule({ ...base, percent: '', amount: '49' }, NOW).ok).toBe(false);
    expect(parseRule({ ...base, kind: 'platform_fee', amount: '49' }, NOW).ok).toBe(false);
    expect(parseRule({ ...base, percent: '' }, NOW).ok).toBe(false);
    expect(parseRule({ ...base, scope: 'city:blr' }, NOW).ok).toBe(false);
    expect(parseRule({ ...base, kind: 'discount' }, NOW).ok).toBe(false);
    expect(parseRule({ ...base, effectiveFrom: '2020-01-01T00:00' }, NOW).ok).toBe(false);
    expect(parseRule({ ...base, percent: '12.345' }, NOW).ok).toBe(false);
    expect(parseRule({ ...base, kind: 'platform_fee', percent: '', amount: '4.995' }, NOW).ok).toBe(
      false,
    );
  });
});

describe('parseTaxRate', () => {
  it('takes an HSN or SAC code and a rate in basis points', () => {
    expect(parseTaxRate({ code: '995411', rateBps: '1800', effectiveFrom: '' }, NOW)).toEqual({
      ok: true,
      body: { code: '995411', rateBps: 1800, effectiveFrom: NOW.toISOString() },
    });
  });

  it('leaves which rates are in force to core-api: any whole rate up to 100%', () => {
    expect(parseTaxRate({ code: '9954', rateBps: '25', effectiveFrom: '' }, NOW).ok).toBe(true);
    expect(parseTaxRate({ code: '9954', rateBps: '4000', effectiveFrom: '' }, NOW).ok).toBe(true);
  });

  it('refuses codes that are not digits, rates past 100%, fractions and empty rates', () => {
    expect(parseTaxRate({ code: '99A4', rateBps: '1800', effectiveFrom: '' }, NOW).ok).toBe(false);
    expect(parseTaxRate({ code: '9954', rateBps: '10001', effectiveFrom: '' }, NOW).ok).toBe(false);
    expect(parseTaxRate({ code: '9954', rateBps: '18.5', effectiveFrom: '' }, NOW).ok).toBe(false);
    expect(parseTaxRate({ code: '9954', rateBps: '-5', effectiveFrom: '' }, NOW).ok).toBe(false);
    expect(parseTaxRate({ code: '9954', rateBps: '', effectiveFrom: '' }, NOW).ok).toBe(false);
  });
});

describe('parseTradeTier', () => {
  it('takes a tier, scope and discount', () => {
    expect(
      parseTradeTier(
        { tier: 'Gold', scope: 'category:tiles', percent: '5', effectiveFrom: '' },
        NOW,
      ),
    ).toMatchObject({
      ok: true,
      body: { tier: 'gold', scope: 'category:tiles', discountBps: 500 },
    });
  });

  it('refuses a tier name with spaces and a negative discount', () => {
    expect(
      parseTradeTier({ tier: 'gold plus', scope: 'default', percent: '5', effectiveFrom: '' }, NOW)
        .ok,
    ).toBe(false);
    expect(
      parseTradeTier({ tier: 'gold', scope: 'default', percent: '-5', effectiveFrom: '' }, NOW).ok,
    ).toBe(false);
  });
});

describe('parseVolumeRule', () => {
  it('takes a tier and a 90-day spend in rupees as paise', () => {
    expect(
      parseVolumeRule({ tier: ' Gold ', minSpend: '₹5,00,000.50', effectiveFrom: '' }, NOW),
    ).toEqual({
      ok: true,
      body: { tier: 'gold', minSpendPaise: '50000050', effectiveFrom: NOW.toISOString() },
    });
  });

  it('refuses a zero, negative or over-precise spend, a bad tier and a past date', () => {
    const ok = { tier: 'gold', minSpend: '500000', effectiveFrom: '' };
    for (const bad of [
      { ...ok, minSpend: '0' },
      { ...ok, minSpend: '-5' },
      { ...ok, minSpend: '1.005' },
      { ...ok, minSpend: '' },
      { ...ok, tier: 'gold plus' },
      { ...ok, effectiveFrom: '2026-10-15T12:00' },
    ]) {
      expect(parseVolumeRule(bad, NOW).ok, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('parsePreview', () => {
  const fields = {
    scopes: 'service:tiling, default',
    sacCode: '995411',
    lines: '1,00,000\n2500.50',
    classification: 'registered',
    interstate: false,
    hasPan: true,
    individualOrHuf: false,
    grossThisYear: '',
  };

  it('reads scopes, rupee lines with Indian grouping, and a gross of zero', () => {
    expect(parsePreview(fields)).toEqual({
      ok: true,
      body: {
        scopes: ['service:tiling', 'default'],
        sacCode: '995411',
        lineAmountsPaise: ['10000000', '250050'],
        gstClassification: 'registered',
        interstate: false,
        payee: { hasPan: true, individualOrHuf: false, grossThisYearPaise: '0' },
      },
    });
  });

  it('refuses floats beyond paise, no lines, bad scopes and too many scopes', () => {
    expect(parsePreview({ ...fields, lines: '100.005' }).ok).toBe(false);
    expect(parsePreview({ ...fields, lines: ' ' }).ok).toBe(false);
    expect(parsePreview({ ...fields, scopes: 'everything' }).ok).toBe(false);
    expect(
      parsePreview({ ...fields, scopes: 'default default default default default default' }).ok,
    ).toBe(false);
    expect(parsePreview({ ...fields, classification: 'composition' }).ok).toBe(false);
    expect(parsePreview({ ...fields, grossThisYear: '-1' }).ok).toBe(false);
  });
});

describe('previewLines', () => {
  it('labels the quote, its fee and the release in rupees, skipping what is malformed', () => {
    const lines = previewLines({
      quote: {
        taxablePaise: '10000000',
        gstPaise: '1800000',
        totalPaise: '11800000',
        gstPayer: 'vendor',
        fee: { feePaise: '0', feeGstPaise: '0' },
      },
      release: {
        breakdown: { supplyPaise: '11800000', tdsPaise: '10000', commissionPaise: 'lots' },
        releasablePaise: '11800000',
        payeeNetPaise: '10560000',
      },
    });
    expect(lines.quote.map((l) => l.label)).toEqual([
      'Taxable value (or service value)',
      'GST on the service',
      'Customer pays for the service',
      'Platform fee',
      'GST on the platform fee',
    ]);
    expect(lines.release).toContainEqual({ label: 'Payee receives', value: '₹1,05,600.00' });
    expect(lines.release.find((l) => l.label === 'Commission')).toBeUndefined();
    expect(lines.tdsExempt).toBe(false);
  });

  it('notes a TDS exemption', () => {
    const lines = previewLines({
      quote: {},
      release: { breakdown: { tdsExemptReason: 'below_5_lakh_individual' } },
    });
    expect(lines.tdsExempt).toBe(true);
    expect(lines.quote).toEqual([]);
  });
});

describe('rate cards', () => {
  it('takes a rate in rupees for a work item', () => {
    expect(parseRate({ workItemId: WKI, rate: '45.50', effectiveFrom: '' }, NOW)).toEqual({
      ok: true,
      body: { workItemId: WKI, ratePaise: '4550', effectiveFrom: NOW.toISOString() },
    });
  });

  it('refuses a zero rate, fractions of a paisa, rates beyond 12 digits and bad ids', () => {
    expect(parseRate({ workItemId: WKI, rate: '0', effectiveFrom: '' }, NOW).ok).toBe(false);
    expect(parseRate({ workItemId: WKI, rate: '1.234', effectiveFrom: '' }, NOW).ok).toBe(false);
    expect(parseRate({ workItemId: WKI, rate: '99999999999', effectiveFrom: '' }, NOW).ok).toBe(
      false,
    );
    expect(parseRate({ workItemId: 'wki_1', rate: '10', effectiveFrom: '' }, NOW).ok).toBe(false);
  });

  it('reads the resolver’s work items, once each', () => {
    expect(parseWorkItemIds(`${WKI}, ${WKI}`)).toEqual([WKI]);
    expect(parseWorkItemIds('')).toBeNull();
    expect(parseWorkItemIds('wki_nope')).toBeNull();
  });
});
