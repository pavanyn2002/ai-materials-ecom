// Ops' FG-13 screens (docs/design/buyer-extras.md §6): a brand letter's decisions and words, a
// missing-product request's answer read from its form, and a merge's refusals and outcome in words.
import { describe, expect, it } from 'vitest';
import {
  isLetterStatus,
  isRequestStatus,
  LETTER_STATUS,
  letterDecisionFrom,
  letterDecisions,
  MERGE_PROBLEM,
  mergeErrorCode,
  mergeOutcomeText,
  outcomeFrom,
  outcomeQuery,
  productIdFrom,
  REQUEST_STATUS,
  requestDecisionFrom,
} from '../src/lib/buyer-extras';
import { ERRORS, GENERIC_ERROR, NOTICES, errorText } from '../src/lib/messages';

const LETTER = 'blt_01M4T0000000000000000000AA';
const REQUEST = 'mpq_01M4T0000000000000000000AA';
const PRODUCT = 'prd_01M4T0000000000000000000AA';
const form = (entries: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
};

describe('brand letters', () => {
  it('offers verify or reject while pending, revoke once verified, nothing after', () => {
    expect(letterDecisions('pending').map((d) => d.decision)).toEqual(['verify', 'reject']);
    expect(letterDecisions('verified').map((d) => d.decision)).toEqual(['revoke']);
    expect(letterDecisions('rejected')).toEqual([]);
    expect(letterDecisions('withdrawn')).toEqual([]);
    expect(isLetterStatus('pending')).toBe(true);
    expect(isLetterStatus('open')).toBe(false);
    expect(Object.keys(LETTER_STATUS)).toHaveLength(5);
  });

  it('reads a decision with its note, and refuses a bad one', () => {
    expect(
      letterDecisionFrom(form({ letterId: LETTER, decision: 'verify', note: ' Signed. ' })),
    ).toEqual({ ok: true, letterId: LETTER, decision: 'verify', note: 'Signed.' });
    expect(
      letterDecisionFrom(form({ letterId: LETTER, decision: 'approve', note: 'Signed.' })),
    ).toEqual({ ok: false, error: 'form' });
    expect(
      letterDecisionFrom(form({ letterId: 'x', decision: 'verify', note: 'Signed.' })),
    ).toEqual({
      ok: false,
      error: 'form',
    });
    expect(letterDecisionFrom(form({ letterId: LETTER, decision: 'reject', note: 'no' }))).toEqual({
      ok: false,
      error: 'letter_note',
    });
  });

  it('has words for each decision and refusal', () => {
    for (const d of ['verify', 'reject', 'revoke']) expect(NOTICES).toHaveProperty(`letter_${d}`);
    expect(errorText('BRAND_ON_PLATFORM')).not.toBe(GENERIC_ERROR);
    expect(errorText('letter_note')).not.toBe(GENERIC_ERROR);
  });
});

describe('missing-product requests', () => {
  it('reads an answer: the product added, or why not', () => {
    expect(
      requestDecisionFrom(
        form({
          requestId: REQUEST,
          decision: 'added',
          productId: `https://ops.example/catalogue/products/${PRODUCT}`,
        }),
      ),
    ).toEqual({ ok: true, requestId: REQUEST, body: { decision: 'added', productId: PRODUCT } });
    expect(
      requestDecisionFrom(
        form({ requestId: REQUEST, decision: 'declined', note: ' Not sold here. ' }),
      ),
    ).toEqual({
      ok: true,
      requestId: REQUEST,
      body: { decision: 'declined', note: 'Not sold here.' },
    });
    expect(
      requestDecisionFrom(form({ requestId: REQUEST, decision: 'added', productId: 'tiles' })),
    ).toEqual({ ok: false, error: 'request_product' });
    expect(
      requestDecisionFrom(form({ requestId: REQUEST, decision: 'declined', note: '' })),
    ).toEqual({
      ok: false,
      error: 'request_note',
    });
    expect(
      requestDecisionFrom(form({ requestId: 'x', decision: 'added', productId: PRODUCT })),
    ).toEqual({
      ok: false,
      error: 'form',
    });
    expect(isRequestStatus('open')).toBe(true);
    expect(isRequestStatus('pending')).toBe(false);
    expect(Object.keys(REQUEST_STATUS)).toEqual(['open', 'added', 'declined']);
    for (const code of ['request_added', 'request_declined']) expect(NOTICES).toHaveProperty(code);
    for (const code of [
      'request_product',
      'request_note',
      'REQUEST_ANSWERED',
      'PRODUCT_NOT_FOUND',
    ]) {
      expect(ERRORS[code]).toBeDefined();
    }
  });

  it('takes a product id only in its exact form', () => {
    expect(productIdFrom(PRODUCT)).toBe(PRODUCT);
    expect(productIdFrom('prd_short')).toBeNull();
    expect(productIdFrom('')).toBeNull();
  });
});

describe('merging duplicates', () => {
  it('names a refused merge by its problem, each in words', () => {
    for (const problem of Object.keys(MERGE_PROBLEM)) {
      const code = mergeErrorCode({ error: { code: 'MERGE_INVALID', details: { problem } } });
      expect(code).toBe(`merge_${problem}`);
      expect(ERRORS[code]).toBeDefined();
    }
    expect(mergeErrorCode({ error: { code: 'PRODUCT_MERGED' } })).toBe('PRODUCT_MERGED');
    expect(ERRORS.PRODUCT_MERGED).toBeDefined();
    expect(mergeErrorCode(undefined)).toBe('failed');
  });

  it('carries the outcome in the address and says it in words', () => {
    const outcome = { moved: 2, discontinued: 1, offersMoved: 3, offersLeft: 1 };
    expect(outcomeFrom(outcomeQuery(outcome))).toEqual(outcome);
    expect(outcomeFrom('1.2.3')).toBeUndefined();
    expect(outcomeFrom(undefined)).toBeUndefined();
    const text = mergeOutcomeText(outcome);
    expect(text).toContain('2 variants moved');
    expect(text).toContain('1 duplicate variant discontinued');
    expect(text).toContain('3 offers moved');
    expect(text).toContain('1 offer left off sale');
    expect(mergeOutcomeText({ moved: 1, discontinued: 0, offersMoved: 0, offersLeft: 0 })).toBe(
      'Merged: 1 variant moved. The old page now redirects.',
    );
    expect(NOTICES.product_merged).toBeDefined();
  });
});
