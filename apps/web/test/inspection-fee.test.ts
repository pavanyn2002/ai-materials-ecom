// A paid site inspection's terms in words (inspection-fees.md IF1, TF-13): every term the customer
// is shown before paying, the refund rule's late share only when the rule has one, the credit, and
// where the fee's money is.
import { describe, expect, it } from 'vitest';
import { translator } from '../src/i18n/catalogue';
import { projectsInspectionFee } from '../src/i18n/messages/projects-inspection-fee';
import {
  payable,
  percentOf,
  statusLine,
  termsLines,
  type FeeTerms,
} from '../src/lib/account/inspection-fee';

const t = translator('en', projectsInspectionFee);
const TERMS: FeeTerms = {
  amountPaise: '59000',
  gstPaise: '9000',
  gstRateBps: 1800,
  covers: 'A site visit by our inspector and a written report.',
  rule: { freeUntilHours: 24, refundBps: 5000, credit: 'milestones' },
};

describe('the terms shown before paying', () => {
  it('says the amount with its GST, what it covers, the refund rule and the credit', () => {
    expect(termsLines(t, TERMS)).toEqual([
      '₹590, GST included (₹90 GST at 18%).',
      'What it covers: A site visit by our inspector and a written report.',
      'Cancel at least 24 hours before the visit and all of it comes back.',
      'Cancel later, before the visit starts, and 50% of it comes back.',
      'Once the visit has started it is not refunded.',
      'If we or the contractor cancel, all of it comes back.',
      'Once the inspection is done, it is taken off your milestone payments if you go ahead.',
    ]);
  });

  it('leaves out the late share when the rule keeps all of it, and says when nothing is credited', () => {
    const lines = termsLines(t, {
      ...TERMS,
      rule: { ...TERMS.rule, refundBps: 0, credit: 'none' },
    });
    expect(lines.some((l) => l.includes('% of it comes back'))).toBe(false);
    expect(lines.at(-1)).toBe('It is not taken off the price of the work.');
  });

  it('says all of it comes back until the visit when the late share is all of it (FG-01)', () => {
    const lines = termsLines(t, { ...TERMS, rule: { ...TERMS.rule, refundBps: 10_000 } });
    expect(lines.slice(2, 5)).toEqual([
      'Cancel any time before the visit starts and all of it comes back: there is no cancellation charge.',
      'Once the visit has started it is not refunded.',
      'If we or the contractor cancel, all of it comes back.',
    ]);
    expect(lines.some((l) => l.includes('hours before the visit'))).toBe(false);
  });

  it('writes basis points as a short percentage', () => {
    expect([percentOf(1800), percentOf(1250), percentOf(5)]).toEqual(['18', '12.5', '0.05']);
  });
});

describe('where the money is', () => {
  const fee = (status: string, over: Partial<{ refundPaise: string | null }> = {}) => ({
    status,
    refundPaise: null,
    refundedPaise: '29500',
    ...over,
  });

  it('names each state, with the refund under way or made', () => {
    expect(statusLine(t, fee('held'))).toBe('Paid. We hold it until the inspection is done.');
    expect(statusLine(t, fee('refunding', { refundPaise: '29500' }))).toBe(
      'A refund of ₹295 is on its way.',
    );
    expect(statusLine(t, fee('refunded'))).toBe('₹295 refunded.');
    expect(statusLine(t, fee('something_new'))).toBeNull();
  });

  it('may be paid while unpaid or with its checkout open only', () => {
    expect(['unpaid', 'paying', 'held', 'waived', 'void'].map(payable)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });
});
