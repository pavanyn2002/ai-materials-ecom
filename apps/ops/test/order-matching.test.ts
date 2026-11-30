// A marketplace order's invoice matching in Ops (docs/design/invoice-matching.md §6; plan
// TD-15): every state, remedy and finding has its words with its figures, a blocking finding's
// remedy says what Ops do, and an override is read from its form only as core-api takes it.
import { describe, expect, it } from 'vitest';
import { ERRORS, NOTICES } from '../src/lib/messages';
import {
  findingText,
  MATCH_STATUS,
  readOverride,
  REMEDY,
  type MatchFinding,
} from '../src/lib/order-matching';

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

const finding = (over: Partial<MatchFinding>): MatchFinding => ({
  key: 'qty_over_ordered:supplier:1',
  code: 'qty_over_ordered',
  set: 'supplier',
  lineNo: 1,
  documentId: null,
  unit: 'units',
  expected: '90',
  actual: '100',
  difference: '10',
  tolerance: '0',
  otherOrderIds: [],
  fingerprint: 'ab12',
  firstSeen: '2026-11-17T06:00:00.000Z',
  blocks: true,
  overridden: null,
  ...over,
});

describe('the match’s words (M3, M10)', () => {
  it('names every state and remedy', () => {
    expect(Object.keys(MATCH_STATUS).sort()).toEqual(
      ['awaiting_documents', 'awaiting_receipt', 'exceptions', 'matched', 'not_applicable'].sort(),
    );
    expect(REMEDY.hold_payout).toContain('held');
    expect(REMEDY.refund_investigation).toContain('refund');
  });

  it('says each finding with its figures', () => {
    expect(findingText(finding({}))).toBe(
      'The supplier’s own invoices bill 100 of line 1; the purchase order has 90.',
    );
    expect(
      findingText(
        finding({ code: 'qty_over_received', set: 'issued', expected: '85', actual: '90' }),
      ),
    ).toContain('the site received 85');
    expect(
      findingText(
        finding({
          code: 'price',
          unit: 'paise',
          expected: '2975000',
          actual: '2975170',
          tolerance: '100',
        }),
      ),
    ).toMatch(/allowed .*1/);
    expect(
      findingText(finding({ code: 'tax', unit: 'bps', expected: '1800', actual: '1200' })),
    ).toContain('12%');
    expect(
      findingText(
        finding({
          code: 'duplicate_invoice',
          unit: 'text',
          actual: 'DUP/1',
          otherOrderIds: ['mto_b'],
        }),
      ),
    ).toContain('mto_b');
    expect(
      findingText(
        finding({
          code: 'issued_conflict',
          unit: 'text',
          expected: 'SP/2627/000001',
          actual: 'TALLY/42',
        }),
      ),
    ).toContain('second tax invoice');
    for (const code of ['freight', 'receipt_missing'] as const) {
      expect(
        findingText(finding({ code, unit: code === 'freight' ? 'paise' : 'text' })),
      ).toBeTruthy();
    }
  });

  it('has a notice and an error for every step and refusal', () => {
    expect(NOTICES.matching_checked).toBeTruthy();
    expect(NOTICES.finding_overridden).toBeTruthy();
    for (const code of [
      'FINDING_CHANGED',
      'OVERRIDE_DECIDED',
      'MATCH_FINDINGS_OPEN',
      'override_form',
    ]) {
      expect(ERRORS[code], code).toBeTruthy();
    }
  });
});

describe('an override’s form (M11)', () => {
  it('takes the finding, its figures and a reason, and nothing less', () => {
    const good = {
      findingKey: 'price:sdc_1:1',
      fingerprint: 'ab12cd',
      reason: 'Rate agreed on call.',
    };
    expect(readOverride(form(good))).toEqual(good);
    expect(readOverride(form({ ...good, reason: 'ok' }))).toBeNull();
    expect(readOverride(form({ ...good, fingerprint: 'not hex' }))).toBeNull();
    expect(readOverride(form({ ...good, findingKey: '' }))).toBeNull();
  });
});
