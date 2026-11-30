// Approvals in Ops (adaptability.md §6.2, §6.2.2; R3-27): the inbox soonest due first with
// past-due steps marked and "for Y" for a delegate's, decisions as "X for Y", a request's payload
// in words, the decision and delegation forms within core-api's bounds, where forms return, and
// the refusals in words.
import { describe, expect, it } from 'vitest';
import {
  APPROVAL_STATUS,
  approvalsPath,
  approverText,
  decidesFor,
  decisionFrom,
  decisionText,
  delegationFrom,
  delegationRunning,
  delegationState,
  inboxRows,
  isBreached,
  openStep,
  payloadLines,
  personText,
  progressText,
  queuedFor,
  stepApprovers,
  stepText,
  subjectHref,
  type ApprovalOut,
  type ApprovalStepOut,
  type DelegationOut,
} from '../src/lib/approvals';
import { errorText, noticeText } from '../src/lib/messages';
import { MODULES } from '../src/modules';

const NOW = new Date('2026-10-27T06:30:00.000Z');
const HOUR = 3_600_000;
const ME = 'usr_01M4T00000000000000000MAR0';
const FARHAN = 'usr_01M4T000000000000000FARHAN';
const SANA = 'usr_01M4T00000000000000000SANA';
const ASHA = 'usr_01M4T00000000000000000ASHA';
const APR = 'apr_01M4T0000000000000000APR01';
const STEP = 'aps_01M4T0000000000000000APS01';
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

const step = (extra: Partial<ApprovalStepOut> = {}): ApprovalStepOut => ({
  id: STEP,
  stage: 1,
  label: null,
  status: 'open',
  need: 1,
  approvers: [{ staff: [FARHAN] }],
  constraints: ['not_requester', 'not_previous_approver'],
  fallback: false,
  slaHours: 24,
  onBreach: 'notify',
  escalateTo: null,
  openedAt: at(-HOUR),
  dueAt: at(23 * HOUR),
  breachedAt: null,
  escalatedAt: null,
  decidedAt: null,
  approvals: [],
  ...extra,
});

const approval = (extra: Partial<ApprovalOut> = {}): ApprovalOut => ({
  id: APR,
  process: 'pricing.promotion.activate',
  subjectType: 'pricing_promotion',
  subjectId: 'prm_01M4T0000000000000000PRM01',
  status: 'open',
  payload: { promotionId: 'prm_01M4T0000000000000000PRM01', version: 3 },
  amountPaise: '1000000',
  city: null,
  policyItemId: 'cfi_01M4T0000000000000000CFI01',
  policyRevision: 2,
  ruleLabel: 'Large budgets',
  stages: 1,
  currentStage: 1,
  requestedBy: ASHA,
  requestedAt: at(-HOUR),
  closedAt: null,
  closedReason: null,
  steps: [step()],
  ...extra,
});

const delegation = (extra: Partial<DelegationOut> = {}): DelegationOut => ({
  id: 'apd_01M4T0000000000000000APD01',
  delegatorId: FARHAN,
  delegateId: ME,
  process: 'pricing.promotion.activate',
  startsAt: at(-HOUR),
  endsAt: at(24 * HOUR),
  note: null,
  revokedAt: null,
  ...extra,
});

const viewer = { userId: ME, permissions: ['customise:read'] };

describe('the inbox', () => {
  it('lists open steps soonest due first, marking those past due and escalated', () => {
    const late = approval({
      id: 'apr_01M4T0000000000000000APR02',
      steps: [step({ dueAt: at(-60_000), escalatedAt: null })],
    });
    const swept = approval({
      id: 'apr_01M4T0000000000000000APR03',
      steps: [step({ dueAt: at(-2 * HOUR), breachedAt: at(-HOUR), escalatedAt: at(-HOUR) })],
    });
    const undated = approval({
      id: 'apr_01M4T0000000000000000APR04',
      steps: [step({ dueAt: null })],
    });
    const closed = approval({
      id: 'apr_01M4T0000000000000000APR05',
      steps: [step({ status: 'approved' })],
    });
    const rows = inboxRows([undated, approval(), late, swept, closed], viewer, [delegation()], NOW);
    expect(rows.map((r) => [r.approval.id.slice(-2), r.breached, r.escalated])).toEqual([
      ['03', true, true],
      ['02', true, false],
      ['01', false, false],
      ['04', false, false],
    ]);
  });

  it('shows whom a delegate decides for, and nobody when the step is the viewer’s own', () => {
    expect(decidesFor(step(), 'pricing.promotion.activate', viewer, [delegation()], NOW)).toEqual([
      FARHAN,
    ]);
    const own = step({ approvers: [{ permission: 'customise:read', inRecordCity: true }] });
    expect(decidesFor(own, 'pricing.promotion.activate', viewer, [delegation()], NOW)).toEqual([]);
    // A delegation for another process, ended early, not started or over does not count.
    for (const d of [
      delegation({ process: 'network.vendor.activate' }),
      delegation({ revokedAt: at(-60_000) }),
      delegation({ startsAt: at(HOUR) }),
      delegation({ endsAt: at(-60_000) }),
    ]) {
      expect(decidesFor(step(), 'pricing.promotion.activate', viewer, [d], NOW)).toEqual([]);
    }
    // For every process; a step naming a permission lists every running delegator.
    const any = step({ approvers: [{ permission: 'promotions:manage', inRecordCity: true }] });
    const all = [delegation({ process: null }), delegation({ delegatorId: SANA })];
    expect(decidesFor(any, 'pricing.promotion.activate', viewer, all, NOW)).toEqual([FARHAN, SANA]);
    // The named delegator first.
    expect(decidesFor(step(), 'pricing.promotion.activate', viewer, all, NOW)).toEqual([FARHAN]);
  });

  it('takes whom core-api would record a decision for from the queue, when it says', () => {
    // A permission's holder outside the record's city decides for the delegator in it.
    const any = step({ approvers: [{ permission: 'customise:read', inRecordCity: true }] });
    const queued = approval({ decidesFor: FARHAN });
    expect(queuedFor(queued, any, viewer, [delegation()], NOW)).toEqual([FARHAN]);
    const own = approval({ decidesFor: null });
    expect(queuedFor(own, step(), viewer, [delegation()], NOW)).toEqual([]);
    // Without core-api's answer, the delegations say.
    expect(queuedFor(approval(), step(), viewer, [delegation()], NOW)).toEqual([FARHAN]);
    const rows = inboxRows([approval({ decidesFor: SANA })], viewer, [delegation()], NOW);
    expect(rows[0]!.forWhom).toEqual([SANA]);
  });

  it('lets the escalation decide once escalated', () => {
    const escalating = step({
      onBreach: 'escalate_to',
      escalateTo: { staff: [ME] },
    });
    expect(stepApprovers(escalating)).toEqual([{ staff: [FARHAN] }]);
    const escalated = { ...escalating, breachedAt: at(-1), escalatedAt: at(-1) };
    expect(stepApprovers(escalated)).toEqual([{ staff: [FARHAN] }, { staff: [ME] }]);
    expect(decidesFor(escalated, 'x.y.z', viewer, [], NOW)).toEqual([]);
    expect(isBreached(escalated, NOW)).toBe(true);
    expect(isBreached(step(), NOW)).toBe(false);
  });
});

describe('approvals in words', () => {
  const people = new Map([
    [ME, 'Omar Ops'],
    [FARHAN, 'Farhan Finance'],
  ]);

  it('names people, the viewer as You, and decisions by delegation as "X for Y"', () => {
    expect(personText(ME, ME, people)).toBe('You');
    expect(personText('system', ME)).toBe('The system');
    expect(personText(SANA, ME, people)).toBe(SANA);
    expect(decisionText({ by: ME, for: FARHAN }, ASHA, people)).toBe('Omar Ops for Farhan Finance');
    expect(decisionText({ by: ME, for: FARHAN }, ME)).toBe(`You for ${FARHAN}`);
    expect(decisionText({ by: SANA, for: null }, ME)).toBe(SANA);
  });

  it('says who decides a step and where an approval stands', () => {
    expect(approverText({ staff: [ME, FARHAN] }, ASHA, people)).toBe('Omar Ops, Farhan Finance');
    expect(approverText({ permission: 'promotions:manage', inRecordCity: true }, ME)).toBe(
      'Holders of promotions:manage (in the record’s city)',
    );
    expect(approverText({ permission: 'promotions:manage', inRecordCity: false }, ME)).toBe(
      'Holders of promotions:manage',
    );
    expect(stepText(step({ label: 'Finance check' }), 2)).toBe(
      'Stage 1 of 2, Finance check: 0 of 1 approval',
    );
    expect(stepText(step({ need: 2 }), 1)).toBe('Stage 1 of 1: 0 of 2 approvals');
    expect(progressText(approval())).toBe('Stage 1 of 1: 0 of 1 approval');
    expect(progressText(approval({ steps: [], stages: 2 }))).toBe('Stage 1 of 2');
    expect(progressText(approval({ status: 'done' }))).toBe(APPROVAL_STATUS.done.label);
    expect(openStep(approval({ steps: [step({ status: 'waiting' })] }))).toBeNull();
  });

  it('puts what was asked in words, amounts in rupees', () => {
    expect(
      payloadLines({
        promotionId: 'prm_1',
        running: { name: 'Tiles week', budgetPaise: '1000000', endsAt: null },
        lines: ['a', 'b'],
        nested: { deep: { x: 1 } },
        note: 'x'.repeat(200),
      }),
    ).toEqual([
      { label: 'Promotion id', value: 'prm_1' },
      { label: 'Running: name', value: 'Tiles week' },
      { label: 'Running: budget', value: '₹10,000.00' },
      { label: 'Running: ends at', value: '—' },
      { label: 'Lines', value: 'a, b' },
      { label: 'Nested: deep', value: '{"x":1}' },
      { label: 'Note', value: `${'x'.repeat(119)}…` },
    ]);
    const many = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, i]));
    expect(payloadLines(many)).toHaveLength(12);
  });

  it('links the record where Ops has a page for it', () => {
    const id = 'prm_01M4T0000000000000000PRM01';
    expect(subjectHref(approval())).toBe(`/admin/promotions/${id}`);
    const org = 'org_01M4T00000000000000000GR01';
    const project = 'prj_01M4T0000000000000000PRJ01';
    expect(subjectHref({ subjectType: 'network_party', subjectId: org, payload: {} })).toBe(
      `/queues/network/${org}`,
    );
    expect(subjectHref({ subjectType: 'project', subjectId: project, payload: {} })).toBe(
      `/projects/${project}`,
    );
    expect(
      subjectHref({
        subjectType: 'project_quote',
        subjectId: 'pqt_01M4T0000000000000000PQT01',
        payload: { projectId: project },
      }),
    ).toBe(`/projects/${project}`);
    const none = (subjectType: string, subjectId: string) =>
      subjectHref({ subjectType, subjectId, payload: {} });
    expect(none('project_milestone', 'x')).toBeNull();
    expect(none('ads_campaign', id)).toBeNull();
    expect(none('pricing_promotion', '../x')).toBeNull();
  });
});

const form = (values: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
};

describe('the decision form', () => {
  it('reads approve, and reject with its note', () => {
    expect(decisionFrom(form({ stepId: STEP, decision: 'approve' }))).toEqual({
      ok: true,
      stepId: STEP,
      body: { decision: 'approve' },
    });
    const reject = form({ stepId: STEP, decision: 'reject', note: ' Too generous. ' });
    expect(decisionFrom(reject)).toEqual({
      ok: true,
      stepId: STEP,
      body: { decision: 'reject', note: 'Too generous.' },
    });
  });

  it('refuses a rejection without a note, a long note and a forged form', () => {
    expect(decisionFrom(form({ stepId: STEP, decision: 'reject' }))).toEqual({
      ok: false,
      error: 'approval_note',
    });
    const long = form({ stepId: STEP, decision: 'approve', note: 'x'.repeat(501) });
    expect(decisionFrom(long)).toEqual({
      ok: false,
      error: 'approval_note_long',
    });
    expect(decisionFrom(form({ stepId: 'aps_x', decision: 'approve' })).ok).toBe(false);
    expect(decisionFrom(form({ stepId: STEP, decision: 'maybe' })).ok).toBe(false);
  });
});

describe('the delegation form', () => {
  // India time: NOW is 12:00 on 27 October 2026.
  it('reads a delegation from now, or from later, within 7 days', () => {
    expect(
      delegationFrom(
        form({ delegateId: FARHAN, process: '', endsAt: '2026-10-30T18:00', note: ' Leave ' }),
        ME,
        NOW,
      ),
    ).toEqual({
      ok: true,
      body: {
        delegateId: FARHAN,
        process: null,
        endsAt: '2026-10-30T12:30:00.000Z',
        note: 'Leave',
      },
    });
    expect(
      delegationFrom(
        form({
          delegateId: FARHAN,
          process: 'pricing.promotion.activate',
          startsAt: '2026-10-28T09:00',
          endsAt: '2026-11-03T09:00',
        }),
        ME,
        NOW,
      ),
    ).toEqual({
      ok: true,
      body: {
        delegateId: FARHAN,
        process: 'pricing.promotion.activate',
        startsAt: '2026-10-28T03:30:00.000Z',
        endsAt: '2026-11-03T03:30:00.000Z',
      },
    });
    // A start typed for this minute is now: not sent.
    const nowish = delegationFrom(
      form({ delegateId: FARHAN, startsAt: '2026-10-27T12:00', endsAt: '2026-10-28T12:00' }),
      ME,
      NOW,
    );
    expect(nowish.ok && 'startsAt' in nowish.body).toBe(false);
  });

  it('refuses what core-api would', () => {
    const read = (values: Record<string, string>) =>
      delegationFrom(form({ delegateId: FARHAN, endsAt: '2026-10-28T12:00', ...values }), ME, NOW);
    expect(read({ delegateId: 'someone' })).toEqual({ ok: false, error: 'delegation_delegate' });
    expect(read({ delegateId: ME })).toEqual({ ok: false, error: 'delegation_self' });
    expect(read({ process: 'Pricing' })).toEqual({ ok: false, error: 'delegation_process' });
    expect(read({ endsAt: '' })).toEqual({ ok: false, error: 'delegation_dates' });
    expect(read({ startsAt: 'soon' })).toEqual({ ok: false, error: 'delegation_dates' });
    const dates = { ok: false, error: 'delegation_dates' };
    expect(read({ startsAt: '2026-10-26T12:00' })).toEqual(dates);
    expect(read({ endsAt: '2026-10-27T11:00' })).toEqual(dates);
    expect(read({ startsAt: '2026-10-29T12:00' })).toEqual(dates);
    expect(read({ endsAt: '2026-11-03T12:01' })).toEqual({
      ok: false,
      error: 'delegation_too_long',
    });
    expect(read({ note: 'x'.repeat(501) })).toEqual({ ok: false, error: 'approval_note_long' });
  });

  it('says where a delegation stands', () => {
    expect(delegationState(delegation(), NOW)).toBe('Running');
    expect(delegationRunning(delegation(), NOW)).toBe(true);
    expect(delegationState(delegation({ startsAt: at(HOUR) }), NOW)).toBe('Starts later');
    expect(delegationState(delegation({ endsAt: at(-1) }), NOW)).toBe('Ended');
    expect(delegationState(delegation({ revokedAt: at(-1) }), NOW)).toBe('Ended early');
  });
});

describe('around the approvals pages', () => {
  it('returns forms only to the approvals pages', () => {
    expect(approvalsPath('/settings/approvals')).toBe('/settings/approvals');
    const delegations = '/settings/approvals/delegations';
    expect(approvalsPath(delegations)).toBe(delegations);
    expect(approvalsPath(`/settings/approvals/${APR}`)).toBe(`/settings/approvals/${APR}`);
    expect(approvalsPath('https://evil.example')).toBe('/settings/approvals');
    expect(approvalsPath(undefined)).toBe('/settings/approvals');
  });

  it('puts the engine’s refusals and the forms’ codes in words', () => {
    expect(errorText('APPROVAL_OWN_REQUEST')).toMatch(/someone else approves/);
    expect(errorText('APPROVAL_FLOOR')).toMatch(/coded rule/);
    expect(errorText('APPROVAL_NOT_YOURS')).toMatch(/not yours to decide/);
    expect(errorText('APPROVAL_DECIDED')).toMatch(/decided meanwhile/);
    expect(errorText('DELEGATION_INVALID')).toMatch(/7 days/);
    expect(errorText('delegation_too_long')).toMatch(/within 7 days/);
    expect(noticeText('delegation_created')).toMatch(/X for Y/);
    expect(noticeText('approval_approved')).toMatch(/Approved/);
  });

  it('puts the inbox in every staff role’s navigation', () => {
    expect(MODULES.find((m) => m.key === 'approval-steps')).toMatchObject({
      href: '/settings/approvals',
      permission: ['customise:read', 'support:read', 'config:read'],
    });
  });
});
