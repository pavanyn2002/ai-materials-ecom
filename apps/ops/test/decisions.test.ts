// Two-person decisions (milestones.md §3a, R1-52): who may approve a request, in words, and the
// refusals' messages; a split's amounts as Ops type and read them (dispute-settlement.md, R2-06).
import { describe, expect, it } from 'vitest';
import {
  bySubject,
  DECISION_KIND,
  decisionRow,
  heldPaise,
  isSplit,
  resolveBody,
  splitRefund,
  type Decision,
} from '../src/lib/decisions';
import { errorText, noticeText } from '../src/lib/messages';

const ASKER = `usr_${'1'.repeat(26)}`;
const OTHER = `usr_${'2'.repeat(26)}`;

const decision: Decision = {
  kind: 'milestone_release',
  subjectId: `pms_${'3'.repeat(26)}`,
  projectId: `prj_${'4'.repeat(26)}`,
  seq: 1,
  note: 'Checked the photos with both parties.',
  status: 'pending',
  requestedBy: ASKER,
  requestedAt: '2026-10-16T06:00:00Z',
  decidedBy: null,
  decidedAt: null,
  declineNote: null,
  refundPaise: null,
  allocation: null,
};

describe('two-person decisions', () => {
  it('lets another decider approve, the asker only withdraw, and others only see', () => {
    expect(decisionRow(decision, OTHER, true)).toMatchObject({
      what: 'Release the milestone to the vendor',
      note: decision.note,
      role: 'decide',
      requested: '16 Oct 2026, 11:30 am',
    });
    expect(decisionRow(decision, ASKER, true).role).toBe('own');
    expect(decisionRow(decision, OTHER, false).role).toBe('view');
    expect(decisionRow({ ...decision, kind: 'project_cancel' }, OTHER, true).what).toMatch(
      /Cancel the project/,
    );
  });

  it('names the asker where a name was read, and leaves the id to show where none was (FI-07)', () => {
    const names = new Map([[ASKER, 'Asha Rao']]);
    expect(decisionRow(decision, OTHER, true, undefined, names)).toMatchObject({
      requestedBy: ASKER,
      requestedByName: 'Asha Rao',
    });
    // Finance may read no names: the map is empty, or the read failed and none was passed.
    expect(decisionRow(decision, OTHER, true, undefined, new Map()).requestedByName).toBeNull();
    expect(decisionRow(decision, OTHER, true).requestedByName).toBeNull();
  });

  it('finds a subject’s pending request', () => {
    expect(bySubject([decision]).get(decision.subjectId)).toBe(decision);
    expect(bySubject([]).size).toBe(0);
  });

  it('explains each refusal in plain words', () => {
    expect(errorText('OWN_REQUEST')).toMatch(/another Ops member/);
    expect(errorText('DECISION_STALE')).toMatch(/changed since it was asked for/);
    expect(errorText('DECISION_PENDING')).toMatch(/already asked/);
    expect(errorText('DECISION_IN_PROGRESS')).toMatch(/being carried out/);
    expect(errorText('CANCEL_NEEDS_APPROVAL')).toMatch(/second Ops member/);
    expect(errorText('decline_note')).toMatch(/3 to 1000/);
    expect(noticeText('release_requested')).toMatch(/Another Ops member approves/);
    expect(noticeText('decision_declined')).toMatch(/Nothing changed/);
  });
});

describe('splits', () => {
  const split: Decision = { ...decision, kind: 'milestone_split', refundPaise: '250050' };

  it('names every kind, and knows the split ones', () => {
    expect(DECISION_KIND.milestone_split).toMatch(/part back to the customer/);
    expect(DECISION_KIND.quick_job_split).toMatch(/the rest to the vendor/);
    expect(isSplit('milestone_split')).toBe(true);
    expect(isSplit('quick_job_split')).toBe(true);
    expect(isSplit('milestone_release')).toBe(false);
    expect(isSplit('project_cancel')).toBe(false);
  });

  it('shows a split’s parts: the vendor’s only when the hold is known', () => {
    expect(decisionRow(split, OTHER, true, '1000000').split).toEqual({
      refund: '₹2,500.50',
      vendor: '₹7,499.50',
    });
    expect(decisionRow(split, OTHER, true).split).toEqual({ refund: '₹2,500.50', vendor: null });
    expect(decisionRow(decision, OTHER, true, '1000000').split).toBeNull();
    expect(decisionRow({ ...split, refundPaise: null }, OTHER, true).split).toBeNull();
  });

  it('adds up what a hold took in', () => {
    const parts = {
      taxablePaise: '82000',
      gstPaise: '18000',
      feePaise: '5000',
      feeGstPaise: '900',
    };
    expect(heldPaise(parts)).toBe('105900');
  });

  it('reads the rupees back to the customer, more than nothing and less than the hold', () => {
    expect(splitRefund('2,500.50', '1000000')).toEqual({
      ok: true,
      refundPaise: '250050',
      vendorPaise: '749950',
    });
    expect(splitRefund('₹9,999.99', '1000000')).toMatchObject({ ok: true, vendorPaise: '1' });
    expect(splitRefund('0.01', '1000000')).toMatchObject({ ok: true, refundPaise: '1' });
    expect(splitRefund('10000', '1000000')).toEqual({ ok: false, error: 'split_range' });
    expect(splitRefund('20000', '1000000')).toEqual({ ok: false, error: 'split_range' });
    expect(splitRefund('0', '1000000')).toEqual({ ok: false, error: 'split_amount' });
    expect(splitRefund('', '1000000')).toEqual({ ok: false, error: 'split_amount' });
    expect(splitRefund('12.345', '1000000')).toEqual({ ok: false, error: 'split_amount' });
    expect(splitRefund('-5', '1000000')).toEqual({ ok: false, error: 'split_amount' });
    expect(splitRefund('ten', '1000000')).toEqual({ ok: false, error: 'split_amount' });
    // A hold the form did not carry is left to core-api.
    expect(splitRefund('2500', undefined)).toEqual({
      ok: true,
      refundPaise: '250000',
      vendorPaise: null,
    });
    expect(splitRefund('2500', 'junk')).toMatchObject({ ok: true, vendorPaise: null });
  });

  it('builds the resolve body: the amount for a split only', () => {
    const form = (fields: Record<string, string>) => {
      const data = new FormData();
      for (const [name, value] of Object.entries(fields)) data.set(name, value);
      return data;
    };
    const note = 'Both agreed on half.';
    expect(resolveBody(form({ outcome: 'release', note, refundRupees: '5' }))).toEqual({
      outcome: 'release',
      note,
    });
    expect(resolveBody(form({ outcome: 'refund', note: `  ${note}  ` }))).toEqual({
      outcome: 'refund',
      note,
    });
    expect(
      resolveBody(form({ outcome: 'split', note, refundRupees: '500', heldPaise: '100000' })),
    ).toEqual({ outcome: 'split', note, refundPaise: '50000' });
    expect(
      resolveBody(form({ outcome: 'split', note, refundRupees: '1000', heldPaise: '100000' })),
    ).toEqual({ error: 'split_range' });
    expect(resolveBody(form({ outcome: 'split', note, heldPaise: '100000' }))).toEqual({
      error: 'split_amount',
    });
    expect(resolveBody(form({ outcome: 'halve', note }))).toEqual({ error: 'outcome' });
    expect(resolveBody(form({ outcome: 'split', note: 'ok', refundRupees: '5' }))).toEqual({
      error: 'resolve_note',
    });
  });

  it('explains a split’s refusals and results', () => {
    expect(errorText('split_amount')).toMatch(/more than ₹0/);
    expect(errorText('split_range')).toMatch(/less than what is held/);
    expect(errorText('SPLIT_INVALID')).toMatch(/no longer fits what is held/);
    expect(errorText('SPLIT_REFUND_FAILED')).toMatch(/nothing was paid to the vendor/);
    expect(errorText('DECISION_PENDING')).toMatch(/withdraw your earlier request first/);
    expect(noticeText('split_requested')).toMatch(/refund to the customer goes first/);
    expect(noticeText('split_approved')).toMatch(/the rest is released to the vendor/);
  });
});
