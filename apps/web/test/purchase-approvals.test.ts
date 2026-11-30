// A business's purchase approvals on the web (docs/design/purchasing.md §8, P10 to P13; TD-05):
// who keeps the policy, the links that carry the business, the steps open to each member as a
// request stands, which request speaks for a purchase's revision, and the policy's form read into
// core-api's body (rupees to paise, percent to basis points).
import { describe, expect, it } from 'vitest';
import {
  APPROVAL_STATUSES,
  APPROVAL_TONE,
  approvalActions,
  approvalHref,
  approvalOfPurchase,
  approvalsHref,
  bpsToPercent,
  keepsPolicy,
  mayAskAgain,
  paiseToRupees,
  parseApprovalStep,
  parseDecision,
  parsePayWith,
  parsePolicy,
  percentToBps,
  policyHref,
  rupeesToPaise,
} from '../src/lib/account/purchase-approvals';

const ORG = `org_${'T'.repeat(26)}`;
const SITE = `pcx_${'C'.repeat(26)}`;
const PURCHASE = `spu_${'P'.repeat(26)}`;
const APPROVAL = `pap_${'A'.repeat(26)}`;
const ASKER = `usr_${'1'.repeat(26)}`;
const MANAGER = `usr_${'2'.repeat(26)}`;

const form = (fields: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    for (const value of Array.isArray(v) ? v : [v]) data.append(k, value);
  }
  return data;
};

describe('who keeps the policy, and the links', () => {
  it('lets owners alone keep a business’s approval policy', () => {
    expect(keepsPolicy({ role: 'owner' })).toBe(true);
    expect(keepsPolicy({ role: 'purchaser' })).toBe(false);
    expect(keepsPolicy({ role: 'member' })).toBe(false);
  });

  it('carries the business in the links', () => {
    expect(approvalsHref(ORG)).toBe(`/account/purchases/approvals?for=${ORG}`);
    expect(approvalHref(ORG, APPROVAL)).toBe(`/account/purchases/approvals/${APPROVAL}?for=${ORG}`);
    expect(policyHref(ORG)).toBe(`/account/purchases/policy?for=${ORG}`);
  });

  it('has a tone for every state', () => {
    expect(Object.keys(APPROVAL_TONE).sort()).toEqual([...APPROVAL_STATUSES].sort());
  });
});

describe('what a member may do with a request', () => {
  const asker = { userId: ASKER, keepsPolicy: false };
  const owner = { userId: MANAGER, keepsPolicy: true };
  const request = (status: (typeof APPROVAL_STATUSES)[number], mayDecide = false) => ({
    status,
    requestedBy: ASKER,
    mayDecide,
  });

  it('decides only a waiting request core-api says is theirs', () => {
    expect(approvalActions(request('pending', true), owner).decide).toBe(true);
    expect(approvalActions(request('pending', false), owner).decide).toBe(false);
    expect(approvalActions(request('approved', true), owner).decide).toBe(false);
  });

  it('withdraws a request in play when they asked for it or keep the policy', () => {
    expect(approvalActions(request('pending'), asker).withdraw).toBe(true);
    expect(approvalActions(request('approved'), owner).withdraw).toBe(true);
    expect(
      approvalActions(request('pending'), { userId: MANAGER, keepsPolicy: false }).withdraw,
    ).toBe(false);
    for (const status of ['rejected', 'withdrawn', 'stale', 'expired', 'used'] as const) {
      expect(approvalActions(request(status), owner).withdraw).toBe(false);
    }
  });
});

describe('the request that speaks for a purchase', () => {
  const of = (subjectRevision: number | null, requestedAt: string, more = {}) => ({
    subjectKind: 'saved_purchase',
    subjectId: PURCHASE,
    subjectRevision,
    requestedAt,
    ...more,
  });

  it('is the latest asked for the revision shown, never one for another revision', () => {
    const approvals = [
      of(1, '2026-11-01T06:00:00.000Z'),
      of(2, '2026-11-02T06:00:00.000Z'),
      of(2, '2026-11-03T06:00:00.000Z'),
      of(2, '2026-11-04T06:00:00.000Z', { subjectId: `spu_${'X'.repeat(26)}` }),
      of(null, '2026-11-05T06:00:00.000Z', { subjectKind: 'rfq' }),
    ];
    expect(approvalOfPurchase(approvals, { id: PURCHASE, revision: 2 })?.requestedAt).toBe(
      '2026-11-03T06:00:00.000Z',
    );
    expect(approvalOfPurchase(approvals, { id: PURCHASE, revision: 3 })).toBeUndefined();
  });

  it('may be asked for again once the last one ended', () => {
    expect(mayAskAgain(undefined)).toBe(true);
    expect(mayAskAgain({ status: 'pending' })).toBe(false);
    expect(mayAskAgain({ status: 'approved' })).toBe(false);
    for (const status of ['rejected', 'withdrawn', 'stale', 'expired', 'used'] as const) {
      expect(mayAskAgain({ status })).toBe(true);
    }
  });
});

describe('amounts and percentages as people write them', () => {
  it('reads rupees into whole paise', () => {
    expect(rupeesToPaise('15000')).toBe('1500000');
    expect(rupeesToPaise('15,000.5')).toBe('1500050');
    expect(rupeesToPaise('0')).toBe('0');
    expect(rupeesToPaise('12.345')).toBeNull();
    expect(rupeesToPaise('-5')).toBeNull();
    expect(rupeesToPaise('')).toBeNull();
    expect(paiseToRupees('1500000')).toBe('15000');
    expect(paiseToRupees('1500050')).toBe('15000.50');
  });

  it('reads a percentage into basis points, up to 100', () => {
    expect(percentToBps('5')).toBe(500);
    expect(percentToBps('2.5')).toBe(250);
    expect(percentToBps('100')).toBe(10_000);
    expect(percentToBps('100.01')).toBeNull();
    expect(percentToBps('five')).toBeNull();
    expect(bpsToPercent(500)).toBe('5');
    expect(bpsToPercent(250)).toBe('2.50');
  });
});

describe('the forms', () => {
  it('reads the policy with the members ticked as approvers, their limits and sites', () => {
    const parsed = parsePolicy(
      form({
        orgId: ORG,
        version: '3',
        enabled: 'on',
        approvalFrom: '15,000',
        priceTolerance: '2.5',
        members: [ASKER, MANAGER],
        [`approver:${MANAGER}`]: 'on',
        [`limit:${MANAGER}`]: '50000',
        [`sites:${MANAGER}`]: [SITE],
        // Not ticked: a limit written for them names nobody.
        [`limit:${ASKER}`]: '100',
      }),
    );
    expect(parsed).toEqual({
      ok: true,
      value: {
        orgId: ORG,
        body: {
          version: 3,
          enabled: true,
          approvalFromPaise: '1500000',
          selfApproval: false,
          priceToleranceBps: 250,
          approvers: [{ userId: MANAGER, limitPaise: '5000000', contextIds: [SITE] }],
        },
      },
    });
  });

  it('reads an empty limit as any amount, no site as every site, and blanks as zero', () => {
    const parsed = parsePolicy(
      form({ orgId: ORG, version: '0', members: [MANAGER], [`approver:${MANAGER}`]: 'on' }),
    );
    expect(parsed).toEqual({
      ok: true,
      value: {
        orgId: ORG,
        body: {
          version: 0,
          enabled: false,
          approvalFromPaise: '0',
          selfApproval: false,
          priceToleranceBps: 0,
          approvers: [{ userId: MANAGER, limitPaise: null, contextIds: null }],
        },
      },
    });
  });

  it('says which field is wrong', () => {
    const base = { orgId: ORG, version: '1' };
    expect(parsePolicy(form({ ...base, orgId: 'nope' }))).toEqual({ ok: false, error: 'form' });
    expect(parsePolicy(form({ ...base, version: '-1' }))).toEqual({ ok: false, error: 'form' });
    expect(parsePolicy(form({ ...base, approvalFrom: 'lots' }))).toEqual({
      ok: false,
      error: 'policy_amount',
    });
    expect(parsePolicy(form({ ...base, priceTolerance: '150' }))).toEqual({
      ok: false,
      error: 'policy_tolerance',
    });
    const member = { ...base, members: [MANAGER], [`approver:${MANAGER}`]: 'on' };
    expect(parsePolicy(form({ ...member, [`limit:${MANAGER}`]: 'much' }))).toEqual({
      ok: false,
      error: 'policy_limit',
    });
    expect(parsePolicy(form({ ...member, [`sites:${MANAGER}`]: ['nope'] }))).toEqual({
      ok: false,
      error: 'form',
    });
    expect(parsePolicy(form({ ...base, members: ['nobody'] }))).toEqual({
      ok: false,
      error: 'form',
    });
  });

  it('reads a request’s step, its decision and how it is paid', () => {
    expect(parseApprovalStep(form({ orgId: ORG, approvalId: APPROVAL }))).toEqual({
      ok: true,
      value: { orgId: ORG, approvalId: APPROVAL },
    });
    expect(parseApprovalStep(form({ orgId: ORG, approvalId: PURCHASE }))).toEqual({ ok: false });
    expect(parseDecision(form({ decision: 'approve' }))).toBe('approve');
    expect(parseDecision(form({ decision: 'reject' }))).toBe('reject');
    expect(parseDecision(form({ decision: 'maybe' }))).toBeUndefined();
    expect(parsePayWith(form({ payWith: 'trade_credit' }))).toBe('trade_credit');
    expect(parsePayWith(form({}))).toBe('checkout');
  });
});
