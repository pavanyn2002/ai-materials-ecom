// A business's own suppliers, rate agreements and call-offs on the web (docs/design/
// rate-agreements.md §6; TD-27): the links carry the business; the forms are read into core-api's
// bodies, refusing what core-api would refuse before anything is sent.
import { describe, expect, it } from 'vitest';
import {
  agreementHref,
  parseCallOff,
  parseLabel,
  parseStep,
  parseTerms,
  suppliersHref,
} from '../src/lib/account/rate-agreements';

const ORG = 'org_01M4T0000000000000000TRADE';
const OFFER = 'cpi_01M4T000000000000000000001';
const SITE = 'pcx_01M4T000000000000000000001';
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

describe('links', () => {
  it('carry the business', () => {
    expect(suppliersHref(ORG)).toBe(`/account/purchases/suppliers?for=${ORG}`);
    expect(agreementHref(ORG, 'rag_1')).toBe(`/account/purchases/agreements/rag_1?for=${ORG}`);
  });
});

describe('the forms', () => {
  it('read a step only with well-formed ids', () => {
    expect(parseStep(form({ orgId: ORG })).ok).toBe(true);
    expect(parseStep(form({ orgId: 'nope' })).ok).toBe(false);
    expect(parseStep(form({ orgId: ORG, linkId: 'csl_bad' })).ok).toBe(false);
  });

  it('read a supplier’s name in 1 to 80 characters', () => {
    expect(parseLabel(form({ label: '  Shree Tiles  ' }))).toBe('Shree Tiles');
    expect(parseLabel(form({ label: '' }))).toBeNull();
    expect(parseLabel(form({ label: 'x'.repeat(81) }))).toBeNull();
  });

  it('read an agreement’s terms in rupees, skipping empty rows', () => {
    const parsed = parseTerms(
      form({
        validFrom: '2026-11-15',
        validUntil: '2027-03-31',
        offer_1: OFFER,
        price_1: '900.50',
        min_1: '5',
        max_1: '30',
        valueCeiling: '15,000',
        paymentTerms: '30 days',
      }),
    );
    expect(parsed).toEqual({
      ok: true,
      value: {
        validFrom: '2026-11-15',
        validUntil: '2027-03-31',
        contextIds: null,
        lines: [
          {
            lineNo: 1,
            kind: 'offer',
            offerId: OFFER,
            unitPricePaise: '90050',
            minQuantity: 5,
            maxQuantity: 30,
          },
        ],
        valueCeilingPaise: '1500000',
        minOrderPaise: null,
        paymentTerms: '30 days',
        note: null,
        sourceBidId: null,
      },
    });
  });

  it('refuse reversed dates, no line, a bad price or a ceiling under the minimum', () => {
    const base = {
      validFrom: '2026-11-15',
      validUntil: '2027-03-31',
      offer_1: OFFER,
      price_1: '1',
    };
    expect(parseTerms(form({ ...base, validUntil: '2026-11-01' }))).toEqual({
      ok: false,
      error: 'ra_dates',
    });
    expect(parseTerms(form({ validFrom: '2026-11-15', validUntil: '2027-03-31' }))).toEqual({
      ok: false,
      error: 'ra_lines',
    });
    expect(parseTerms(form({ ...base, price_1: 'free' }))).toEqual({
      ok: false,
      error: 'ra_lines',
    });
    expect(parseTerms(form({ ...base, min_1: '10', max_1: '5' }))).toEqual({
      ok: false,
      error: 'ra_lines',
    });
    expect(parseTerms(form({ ...base, minOrder: '0' }))).toEqual({ ok: false, error: 'ra_money' });
  });

  it('read a call-off’s site and the units of each line asked for', () => {
    expect(parseCallOff(form({ contextId: SITE, qty_1: '10', qty_2: '' }), [1, 2])).toEqual({
      ok: true,
      value: { contextId: SITE, lines: [{ lineNo: 1, quantity: 10 }] },
    });
    expect(parseCallOff(form({ contextId: 'x', qty_1: '10' }), [1])).toEqual({
      ok: false,
      error: 'co_site',
    });
    expect(parseCallOff(form({ contextId: SITE }), [1])).toEqual({ ok: false, error: 'co_lines' });
    expect(parseCallOff(form({ contextId: SITE, qty_1: '2.5' }), [1])).toEqual({
      ok: false,
      error: 'co_lines',
    });
  });
});
