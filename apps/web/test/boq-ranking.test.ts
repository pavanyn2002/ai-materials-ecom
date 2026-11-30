// A BOQ's sellers compared line by line (docs/design/boq-ranking.md §6; TD-29): the
// page's address, the choice per line read from the form (a forged one refused), the message keys
// for a line's state, a reason and an error, the weights as shares, in three languages.
import { describe, expect, it } from 'vitest';
import { translator } from '../src/i18n/catalogue';
import { tradeBoqRanking } from '../src/i18n/messages/trade-boq-ranking';
import {
  addressFrom,
  choicesFrom,
  rankingErrorKey,
  rankingHref,
  reasonKey,
  stars,
  stateKey,
  weightShares,
} from '../src/lib/account/boq-ranking';

const ULID = '0123456789ABCDEFGHJKMNPQRS';
const BOQ = `boq_${ULID}`;
const VAR_A = `var_${ULID}`;
const VAR_B = `var_${'1'.repeat(26)}`;
const OFFER = `cpi_${ULID}`;

const formOf = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};

describe('the page', () => {
  it('links with the address and the business acting for', () => {
    expect(rankingHref(BOQ)).toBe(`/account/boqs/${BOQ}/suppliers`);
    expect(rankingHref(BOQ, { addressId: `adr_${ULID}`, orgId: `org_${ULID}` })).toBe(
      `/account/boqs/${BOQ}/suppliers?addressId=adr_${ULID}&for=org_${ULID}`,
    );
    expect(addressFrom(`adr_${ULID}`)).toBe(`adr_${ULID}`);
    expect(addressFrom('adr_x')).toBeNull();
    expect(addressFrom(null)).toBeNull();
  });
});

describe('choicesFrom (R8)', () => {
  it('reads one offer per line', () => {
    expect(
      choicesFrom(formOf({ boqId: BOQ, [`choice:${VAR_A}`]: OFFER, [`choice:${VAR_B}`]: OFFER })),
    ).toEqual([
      { variantId: VAR_A, offerId: OFFER },
      { variantId: VAR_B, offerId: OFFER },
    ]);
    expect(choicesFrom(formOf({ boqId: BOQ }))).toEqual([]);
  });

  it('refuses a forged line or offer', () => {
    expect(choicesFrom(formOf({ 'choice:var_x': OFFER }))).toBeNull();
    expect(choicesFrom(formOf({ [`choice:${VAR_A}`]: 'cpi_x' }))).toBeNull();
  });
});

describe('the words', () => {
  it('says why a line is not ranked and why a seller is left out, in three languages', () => {
    expect(stateKey('ranked')).toBeNull();
    expect(stateKey('none_can_supply')).toBe('state.none_can_supply');
    expect(reasonKey('out_of_stock')).toBe('reason.out_of_stock');
    expect(translator('en', tradeBoqRanking)(reasonKey('late'))).toBe(
      'cannot arrive by the need-by date',
    );
    expect(translator('hi', tradeBoqRanking)(reasonKey('out_of_stock'))).toBe(
      'पर्याप्त स्टॉक नहीं',
    );
    expect(translator('kn', tradeBoqRanking)(stateKey('ordered')!)).toBe('ಈಗಾಗಲೇ ಆರ್ಡರ್ ಆಗಿದೆ.');
  });

  it('keys the errors it knows, and a generic one for the rest', () => {
    expect(rankingErrorKey(undefined)).toBeNull();
    expect(rankingErrorKey('SITE_REQUIRED')).toBe('error.SITE_REQUIRED');
    expect(rankingErrorKey('RANKING_OFF')).toBe('error.RANKING_OFF');
    expect(rankingErrorKey('NOT_FOUND')).toBe('error.generic');
  });

  it('shows the weights as shares of their sum, and a rating to one decimal', () => {
    expect(
      weightShares({ costBps: 6000, deliveryBps: 2000, ratingBps: 1000, stockBps: 1000 }),
    ).toEqual({
      cost: 60,
      delivery: 20,
      rating: 10,
      stock: 10,
    });
    expect(weightShares({ costBps: 3, deliveryBps: 1, ratingBps: 0, stockBps: 0 })).toEqual({
      cost: 75,
      delivery: 25,
      rating: 0,
      stock: 0,
    });
    expect(weightShares({ costBps: 0, deliveryBps: 0, ratingBps: 0, stockBps: 0 }).cost).toBe(0);
    expect(stars(4.25)).toBe('4.3');
    expect(stars(4)).toBe('4.0');
  });
});
