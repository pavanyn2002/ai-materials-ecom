// A business's budgets on the web (docs/design/purchasing.md §10, B1 to B6; TD-14): the links that
// carry the business, how far over a budget is and what part of it is used, the steps open to each
// member as an overspend request stands, and the forms read into core-api's bodies (rupees to
// paise; a note and a reason within their bounds).
import { describe, expect, it } from 'vitest';
import {
  budgetHref,
  budgetsHref,
  budgetState,
  OVERSPEND_STATUSES,
  OVERSPEND_TONE,
  overBy,
  overspendActions,
  parseBudgetPolicy,
  parseBudgetStep,
  parseNewBudget,
  parseOverspend,
  parseOverspendStep,
  parseRevision,
  usedPercent,
  waitingOverBy,
} from '../src/lib/account/budgets';

const ORG = `org_${'T'.repeat(26)}`;
const SITE = `pcx_${'C'.repeat(26)}`;
const CATEGORY = `cat_${'K'.repeat(26)}`;
const BUDGET = `bdg_${'B'.repeat(26)}`;
const OVERSPEND = `bos_${'S'.repeat(26)}`;
const APPROVAL = `pap_${'A'.repeat(26)}`;
const ASKER = `usr_${'1'.repeat(26)}`;
const OWNER = `usr_${'2'.repeat(26)}`;

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.append(k, v);
  return data;
};
const figures = (ceiling: string, approved: string, committed: string, available: string) => ({
  ceilingPaise: ceiling,
  approvedPaise: approved,
  committedPaise: committed,
  availablePaise: available,
});

describe('links and figures', () => {
  it('carries the business in every link', () => {
    expect(budgetsHref(ORG)).toBe(`/account/purchases/budgets?for=${ORG}`);
    expect(budgetHref(ORG, BUDGET)).toBe(`/account/purchases/budgets/${BUDGET}?for=${ORG}`);
  });

  it('says how far over a budget is, and what part of it is used', () => {
    const within = figures('1000000', '200000', '300000', '500000');
    const over = figures('1000000', '400000', '700000', '-100000');
    expect([budgetState(within), overBy(within), usedPercent(within)]).toEqual(['within', '0', 50]);
    expect([budgetState(over), overBy(over), usedPercent(over)]).toEqual(['over', '100000', 110]);
    // A budget of nothing with nothing used is unused; with something used, used up.
    expect(usedPercent(figures('0', '0', '0', '0'))).toBe(0);
    expect(usedPercent(figures('0', '0', '5', '-5'))).toBe(100);
  });

  it('has a tone for every state of an overspend request', () => {
    for (const status of OVERSPEND_STATUSES) expect(OVERSPEND_TONE[status]).toBeDefined();
  });
});

describe('what a member may do with an overspend request (B6)', () => {
  const asked = { status: 'pending' as const, requestedBy: ASKER, mayDecide: false };
  it('decides one waiting when core-api says so; withdraws it when they asked or keep the policy', () => {
    expect(overspendActions(asked, { userId: ASKER, keepsPolicy: false })).toEqual({
      decide: false,
      withdraw: true,
    });
    expect(
      overspendActions({ ...asked, mayDecide: true }, { userId: OWNER, keepsPolicy: true }),
    ).toEqual({ decide: true, withdraw: true });
    expect(overspendActions(asked, { userId: OWNER, keepsPolicy: false })).toEqual({
      decide: false,
      withdraw: false,
    });
    expect(
      overspendActions(
        { ...asked, status: 'approved', mayDecide: true },
        { userId: ASKER, keepsPolicy: true },
      ),
    ).toEqual({ decide: false, withdraw: false });
  });
});

describe('the forms (B1, B6)', () => {
  it('reads a new budget for the whole site or a category, in rupees', () => {
    const base = { orgId: ORG, contextId: SITE, amount: '1,50,000.50' };
    expect(parseNewBudget(form({ ...base, categoryId: '' }))).toEqual({
      ok: true,
      value: {
        orgId: ORG,
        contextId: SITE,
        categoryId: null,
        amountPaise: '15000050',
        note: undefined,
      },
    });
    expect(
      parseNewBudget(form({ ...base, categoryId: CATEGORY, note: ' Phase 1 ' })),
    ).toMatchObject({ ok: true, value: { categoryId: CATEGORY, note: 'Phase 1' } });
    expect(parseNewBudget(form({ ...base, amount: 'lots' }))).toEqual({
      ok: false,
      error: 'budget_amount',
    });
    expect(parseNewBudget(form({ ...base, note: 'x'.repeat(301) }))).toEqual({
      ok: false,
      error: 'budget_note',
    });
    expect(parseNewBudget(form({ ...base, contextId: 'site' }))).toEqual({
      ok: false,
      error: 'form',
    });
    expect(parseNewBudget(form({ ...base, categoryId: 'tiles' }))).toEqual({
      ok: false,
      error: 'form',
    });
  });

  it('reads a budget’s step, its next amount, and an overspend with its reason', () => {
    expect(parseBudgetStep(form({ orgId: ORG, budgetId: BUDGET, version: '3' }))).toEqual({
      ok: true,
      value: { orgId: ORG, budgetId: BUDGET, version: 3 },
    });
    expect(parseBudgetStep(form({ orgId: ORG, budgetId: BUDGET, version: '0' })).ok).toBe(false);
    expect(parseRevision(form({ amount: '200000' }))).toEqual({
      ok: true,
      value: { amountPaise: '20000000', note: undefined },
    });
    expect(parseOverspend(form({ amount: '5000', reason: 'Terrace tiles' }))).toEqual({
      ok: true,
      value: { amountPaise: '500000', reason: 'Terrace tiles' },
    });
    expect(parseOverspend(form({ amount: '0', reason: 'Terrace tiles' }))).toEqual({
      ok: false,
      error: 'budget_amount',
    });
    expect(parseOverspend(form({ amount: '5000', reason: 'ok' }))).toEqual({
      ok: false,
      error: 'overspend_reason',
    });
    expect(
      parseOverspendStep(form({ orgId: ORG, overspendId: OVERSPEND, budgetId: BUDGET })),
    ).toEqual({ ok: true, value: { orgId: ORG, overspendId: OVERSPEND, budgetId: BUDGET } });
    expect(parseOverspendStep(form({ orgId: ORG, overspendId: BUDGET, budgetId: BUDGET })).ok).toBe(
      false,
    );
  });
});

describe('the budget settings (§10.8, Q20 to Q25)', () => {
  const choices = {
    orgId: ORG,
    version: '2',
    basis: 'delivered_with_gst',
    waitingRequests: 'held',
    overspendScope: 'version',
    setBy: 'approvers',
    overBudget: 'warn',
    receiversDecide: 'yes',
  };
  it('reads the six choices on the version the page showed', () => {
    expect(parseBudgetPolicy(form(choices))).toEqual({
      ok: true,
      value: {
        orgId: ORG,
        version: 2,
        basis: 'delivered_with_gst',
        waitingRequests: 'held',
        overspendScope: 'version',
        setBy: 'approvers',
        overBudget: 'warn',
        receiversDecide: true,
      },
    });
    expect(
      parseBudgetPolicy(form({ ...choices, version: '0', receiversDecide: 'no' })),
    ).toMatchObject({ ok: true, value: { version: 0, receiversDecide: false } });
  });

  it('refuses a choice it does not know, or a form for no business', () => {
    for (const [field, value] of [
      ['basis', 'gross'],
      ['waitingRequests', 'queued'],
      ['overspendScope', 'site'],
      ['setBy', 'anyone'],
      ['overBudget', 'ignore'],
      ['receiversDecide', 'maybe'],
      ['orgId', 'org'],
      ['version', '-1'],
    ] as const) {
      expect(parseBudgetPolicy(form({ ...choices, [field]: value })).ok).toBe(false);
    }
  });

  it('names the request an overspend is for, and warns of waiting requests together', () => {
    expect(
      parseOverspend(form({ amount: '5000', reason: 'Terrace tiles', approvalId: APPROVAL })),
    ).toEqual({
      ok: true,
      value: { amountPaise: '500000', reason: 'Terrace tiles', approvalId: APPROVAL },
    });
    expect(
      parseOverspend(form({ amount: '5000', reason: 'Terrace tiles', approvalId: 'pap_x' })),
    ).toEqual({ ok: false, error: 'form' });
    expect(waitingOverBy({ afterWaitingPaise: '-400000' })).toBe('400000');
    expect(waitingOverBy({ afterWaitingPaise: '0' })).toBe('0');
    expect(waitingOverBy({ afterWaitingPaise: '120000' })).toBe('0');
  });
});
