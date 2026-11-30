// Seller Hub's returns and credits (docs/design/returns.md R3, R6; plan TD-11): which returns
// wait for the seller's answer or inspection, the inspection form read within what came back, and
// the messages for each outcome.
import { describe, expect, it } from 'vitest';
import { errorText, GENERIC_ERROR, noticeText } from '../src/lib/messages';
import {
  awaitsAnswer,
  awaitsInspection,
  inspectionFrom,
  type SellerReturn,
} from '../src/lib/returns';

const row = (over: Partial<SellerReturn> = {}): SellerReturn =>
  ({
    id: 'ret_0123456789ABCDEFGHJKMNPQRS',
    kind: 'return',
    status: 'requested',
    lines: [{ lineNo: 1, quantity: 3 }],
    authorisedAs: null,
    respondBy: '2026-11-15T10:00:00.000Z',
    supplierResponse: null,
    opsDecision: null,
    inspectedAt: null,
    ...over,
  }) as SellerReturn;

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

describe('returns waiting for the seller', () => {
  it('asks an answer only of a return waiting for it', () => {
    expect(awaitsAnswer(row())).toBe(true);
    expect(awaitsAnswer(row({ respondBy: null }))).toBe(false);
    expect(awaitsAnswer(row({ authorisedAs: 'policy' }))).toBe(false);
    expect(awaitsAnswer(row({ supplierResponse: 'refuse' }))).toBe(false);
    expect(awaitsAnswer(row({ opsDecision: 'reject' }))).toBe(false);
  });

  it('asks an inspection only of goods come back and not yet inspected', () => {
    expect(awaitsInspection(row())).toBe(false);
    expect(awaitsInspection(row({ status: 'received' }))).toBe(true);
    expect(awaitsInspection(row({ status: 'settled' }))).toBe(true);
    expect(
      awaitsInspection(row({ status: 'received', inspectedAt: '2026-11-14T10:00:00.000Z' })),
    ).toBe(false);
    expect(awaitsInspection(row({ status: 'received', kind: 'shortfall' }))).toBe(false);
  });

  it('reads the inspection within what came back; the rest is damaged', () => {
    expect(inspectionFrom(form({ 'resaleable-1': '2' }), row())).toEqual([
      { lineNo: 1, resaleable: 2, damaged: 1 },
    ]);
    expect(inspectionFrom(form({}), row())).toEqual([{ lineNo: 1, resaleable: 0, damaged: 3 }]);
    expect(inspectionFrom(form({ 'resaleable-1': '4' }), row())).toBeNull();
    expect(inspectionFrom(form({ 'resaleable-1': '-1' }), row())).toBeNull();
  });

  it('says what happened, and what went wrong, in words', () => {
    expect(noticeText('return_accepted')).toMatch(/pickup is booked/);
    expect(noticeText('return_objected')).toMatch(/waits for our team/);
    expect(errorText('RETURN_ANSWERED')).not.toBe(GENERIC_ERROR);
    expect(errorText('INSPECTION_INVALID')).not.toBe(GENERIC_ERROR);
  });
});
