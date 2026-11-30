// RFQs' pure rules (docs/design/rfqs.md): the machines, R1's lines, when bids close, and the
// buyer's choices of bids (R4).
import { AppError } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import {
  checkChoices,
  checkRfqLines,
  closesAt,
  RFQ,
  RFQ_BID,
  type BidFacts,
} from '../src/modules/commerce';

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return error instanceof AppError ? error.code : String(error);
  }
  return null;
};

describe('the machines (§3)', () => {
  it('orders an open RFQ once, and opens it again after a lapse', () => {
    expect(RFQ.can('open', 'ordering')).toBe(true);
    expect(RFQ.can('ordering', 'open')).toBe(true);
    expect(RFQ.can('ordering', 'ordered')).toBe(true);
    expect(RFQ.can('ordered', 'open')).toBe(false);
    expect(RFQ.can('cancelled', 'open')).toBe(false);
    expect(RFQ_BID.can('submitted', 'accepted')).toBe(true);
    expect(RFQ_BID.can('withdrawn', 'submitted')).toBe(true);
    expect(RFQ_BID.can('accepted', 'lost')).toBe(false);
  });
});

describe('checkRfqLines (R1)', () => {
  it('takes a SKU or a description with its category, never both or neither', () => {
    expect(codeOf(() => checkRfqLines([{ sku: 'T-1', quantity: 5 }]))).toBeNull();
    expect(
      codeOf(() =>
        checkRfqLines([{ description: 'Grey tiles', categoryId: 'cat_1', quantity: 5 }]),
      ),
    ).toBeNull();
    expect(codeOf(() => checkRfqLines([{ quantity: 5 }]))).toBe('RFQ_INVALID');
    expect(
      codeOf(() =>
        checkRfqLines([{ sku: 'T-1', description: 'x', categoryId: 'cat_1', quantity: 5 }]),
      ),
    ).toBe('RFQ_INVALID');
    expect(codeOf(() => checkRfqLines([{ description: 'Grey tiles', quantity: 5 }]))).toBe(
      'RFQ_INVALID',
    );
  });

  it('refuses no lines, too many, and quantities out of range', () => {
    expect(codeOf(() => checkRfqLines([]))).toBe('RFQ_INVALID');
    expect(
      codeOf(() => checkRfqLines(Array.from({ length: 51 }, () => ({ sku: 'T', quantity: 1 })))),
    ).toBe('RFQ_INVALID');
    expect(codeOf(() => checkRfqLines([{ sku: 'T', quantity: 0 }]))).toBe('RFQ_INVALID');
    expect(codeOf(() => checkRfqLines([{ sku: 'T', quantity: 100_001 }]))).toBe('RFQ_INVALID');
    expect(codeOf(() => checkRfqLines([{ sku: 'T', quantity: 1.5 }]))).toBe('RFQ_INVALID');
  });
});

describe('closesAt (Q2)', () => {
  const posted = new Date('2026-10-13T06:00:00.000Z');
  it('closes 14 days on, or at the start of the wanted-by date if sooner (IST)', () => {
    expect(closesAt(posted, '2026-12-01').toISOString()).toBe('2026-10-27T06:00:00.000Z');
    expect(closesAt(posted, '2026-10-20').toISOString()).toBe('2026-10-19T18:30:00.000Z');
  });
});

describe('checkChoices (R4)', () => {
  const now = new Date('2026-10-15T00:00:00.000Z');
  const bid = (over: Partial<BidFacts> = {}): BidFacts => ({
    id: 'rfb_1',
    status: 'submitted',
    validUntil: new Date('2026-10-20T00:00:00.000Z'),
    lines: [{ lineNo: 1 }, { lineNo: 2 }],
    ...over,
  });
  const lines = new Set([1, 2]);
  const run = (b: BidFacts, choices = [{ lineNo: 1, bidId: 'rfb_1' }]) =>
    codeOf(() => checkChoices(choices, new Map([[b.id, b]]), lines, now));

  it('accepts a standing bid that answers each line chosen', () => {
    expect(run(bid())).toBeNull();
    expect(
      run(bid(), [
        { lineNo: 1, bidId: 'rfb_1' },
        { lineNo: 2, bidId: 'rfb_1' },
      ]),
    ).toBeNull();
  });

  it('refuses expired, withdrawn and closed bids, lines chosen twice and unknown lines', () => {
    expect(run(bid({ validUntil: now }))).toBe('BID_EXPIRED');
    expect(run(bid({ status: 'withdrawn' }))).toBe('BID_WITHDRAWN');
    expect(run(bid({ status: 'lost' }))).toBe('BID_NOT_OPEN');
    expect(
      run(bid(), [
        { lineNo: 1, bidId: 'rfb_1' },
        { lineNo: 1, bidId: 'rfb_1' },
      ]),
    ).toBe('CHOICE_INVALID');
    expect(run(bid({ lines: [{ lineNo: 2 }] }))).toBe('CHOICE_INVALID');
    expect(run(bid(), [{ lineNo: 3, bidId: 'rfb_1' }])).toBe('CHOICE_INVALID');
    expect(run(bid(), [])).toBe('CHOICE_INVALID');
  });
});
