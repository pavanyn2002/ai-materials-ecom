// Approval policies' rules (docs/design/adaptability.md §6.2, D-ADAPT-10, A4; R3-26): the seeds
// decide as the code did for every process; the first matching rule decides, by amount band,
// service, city and custom field; a policy names only what its process offers; who may decide a
// step, with the coded floors (SVC-8) a policy cannot remove, the constraints, escalation and
// delegations recorded as "X for Y". Pure.
import { DEFAULT_EDITION, partOn, type EditionPart } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import { APPROVAL_POLICY, APPROVAL_PROCESSES } from '../src/app';
import {
  ApprovalPolicyBody,
  approvalStamp,
  decideAs,
  matchRule,
  parseBody,
  planSteps,
  SHIPPED_POLICY,
  type ApprovalToDecide,
  type ItemContext,
  type StepToDecide,
} from '../src/modules/customise';

/** The quote review's cases are Projects': where the default edition has it. */
const hasProjects = partOn(DEFAULT_EDITION, 'projects');

const REQUESTER = 'usr_01M4T0000000000000000STAFF';
const SECOND = 'usr_01M4T00000000000000PRMSEC2';
const THIRD = 'usr_01M4T000000000000000FNAPRV';
const SUBMITTER = 'usr_01M4T00000000000000NETWRK2';

const policy = (body: unknown) => ApprovalPolicyBody.parse(body);
const stage = (extra: Record<string, unknown> = {}) => ({
  approvers: { permission: 'promotions:manage' },
  slaHours: 24,
  ...extra,
});

/** A context with nothing else in force. */
const ctx = (key: string, inForce: Record<string, unknown> = {}): ItemContext => ({
  now: new Date('2026-10-27T06:00:00.000Z'),
  key,
  inForce: (kind, k) => inForce[`${kind}:${k}`] ?? null,
  keysInForce: () => [],
  previous: null,
});

describe('the seeds reproduce today', () => {
  const amounts = [null, 0n, 1n, 99_999_99n, 10_000_000_00n, 9_000_000_000_000_00n];

  it.each(APPROVAL_PROCESSES.map((p) => [p.process, p] as const))(
    '%s: the coded approver alone, for any request',
    (_name, process) => {
      expect(APPROVAL_POLICY.validate!(SHIPPED_POLICY, ctx(process.process))).toEqual([]);
      for (const amountPaise of amounts) {
        const facts = {
          amountPaise,
          serviceCode: 'tiling',
          city: 'Bengaluru',
          trades: ['civil'],
          custom: { roof_type: 'rcc' },
        };
        expect(matchRule(SHIPPED_POLICY, facts)).toBeNull();
      }
    },
  );

  it('declares thirteen processes, each once, enquiries’ booking with R3-22’s module', () => {
    const names = APPROVAL_PROCESSES.map((p) => p.process);
    expect(new Set(names).size).toBe(names.length);
    // Each with the module declaring it: a product's tree declares its own and the shared ones.
    const declared: [string, EditionPart | null][] = [
      ['projects.quote.review', 'projects'],
      ['projects.plan.override', 'projects'],
      ['projects.dispute.resolve_for_customer', 'projects'],
      ['projects.revision.forward', 'projects'],
      ['pricing.promotion.activate', null],
      ['network.vendor.activate', null],
      ['network.seller_category.approve', null],
      ['ads.campaign.approve', 'ads'],
      ['catalogue.proposal.accept', null],
      ['commerce.refund.goodwill', 'commerce'],
      ['enquiries.booking.confirm', 'enquiries'],
      // A vendor scorecard's exclusion (vendor-scorecards.md V4, TP-16).
      ['network.scorecard.exclude', 'scorecards'],
      // Ops' waiver of a project's inspection fee (inspection-fees.md IF6, TF-13).
      ['projects.inspection_fee.waive', 'projects'],
    ];
    const expected = declared
      .filter(([, part]) => !part || partOn(DEFAULT_EDITION, part))
      .map(([process]) => process);
    expect(names).toEqual(expect.arrayContaining(expected));
    expect(names).toHaveLength(expected.length);
    if (DEFAULT_EDITION === 'combined') expect(names).toHaveLength(13);
  });
});

describe('the approval_policy kind', () => {
  it('is always two-person (CD-7) and keyed by its process', () => {
    expect(APPROVAL_POLICY.twoPerson(SHIPPED_POLICY, null)).toBe(true);
    expect(APPROVAL_POLICY.keyPattern!.test('pricing.promotion.activate')).toBe(true);
    expect(APPROVAL_POLICY.keyPattern!.test('promotions')).toBe(false);
  });

  it('disables a policy whose process the release removed (A5)', () => {
    expect(APPROVAL_POLICY.validate!(SHIPPED_POLICY, ctx('enquiries.offering.publish'))).toEqual([
      'enquiries.offering.publish is not an approval process in this release',
    ]);
  });

  it('names only the facts its process gives, and custom fields in force', () => {
    const body = policy({
      rules: [
        { when: { amountAtLeastPaise: 100, cities: ['Pune'] }, stages: [stage()] },
        { when: { custom: [{ field: 'roof_type', equals: 'rcc' }] }, stages: [] },
      ],
    });
    // A promotion has an amount only.
    expect(APPROVAL_POLICY.validate!(body, ctx('pricing.promotion.activate'))).toEqual([
      'rules.0.when.cities: pricing.promotion.activate has no city to read',
      'rules.1.when.custom: pricing.promotion.activate has no custom to read',
    ]);
    // A quote's project has all of them; the custom field must be in force.
    if (!hasProjects) return;
    expect(APPROVAL_POLICY.validate!(body, ctx('projects.quote.review'))).toEqual([
      'rules.1.when.custom: no custom field projects.roof_type',
    ]);
    const withField = ctx('projects.quote.review', {
      'custom_field:projects.roof_type': { type: 'select' },
    });
    expect(APPROVAL_POLICY.validate!(body, withField)).toEqual([]);
  });

  it.runIf(hasProjects)(
    'never reads a field its customer or vendor writes, and names the fields it reads (R3-11 ADAPT-1, ADAPT-2)',
    () => {
      const body = policy({
        rules: [{ when: { custom: [{ field: 'roof_type', equals: 'rcc' }] }, stages: [] }],
      });
      const withAudiences = (customer: string, vendor: string) =>
        ctx('projects.quote.review', {
          'custom_field:projects.roof_type': { type: 'select', audiences: { customer, vendor } },
        });
      expect(APPROVAL_POLICY.validate!(body, withAudiences('write', 'none'))).toEqual([
        'rules.0.when.custom: projects.roof_type is written by the customer or vendor; a rule never reads what a party sets',
      ]);
      expect(APPROVAL_POLICY.validate!(body, withAudiences('read', 'write'))).toHaveLength(1);
      expect(APPROVAL_POLICY.validate!(body, withAudiences('read', 'read'))).toEqual([]);
      expect(APPROVAL_POLICY.dependsOn!(body, 'projects.quote.review')).toEqual([
        { kind: 'custom_field', key: 'projects.roof_type' },
      ]);
      // A process whose records take no custom fields names none.
      expect(APPROVAL_POLICY.dependsOn!(body, 'pricing.promotion.activate')).toEqual([]);
    },
  );

  it('holds at most six stages, a known permission, and escalation with its target', () => {
    const parse = (body: unknown) => parseBody(APPROVAL_POLICY, body);
    expect(parse({ rules: [{ stages: Array.from({ length: 7 }, () => stage()) }] }).ok).toBe(false);
    expect(parse({ rules: [{ stages: [stage({ approvers: { permission: 'x:y' } })] }] }).ok).toBe(
      false,
    );
    expect(parse({ rules: [{ stages: [stage({ onBreach: 'escalate_to' })] }] }).ok).toBe(false);
    const escalating = stage({
      onBreach: 'escalate_to',
      escalateTo: { permission: 'approvals:policies:manage' },
    });
    expect(parse({ rules: [{ stages: [escalating] }] }).ok).toBe(true);
    expect(
      parse({ rules: [{ when: { amountAtLeastPaise: 10, amountBelowPaise: 10 }, stages: [] }] }).ok,
    ).toBe(false);
    // At most 40 staff named in a stage, its escalation included (the event's limit).
    const staff = (n: number, from = 0) =>
      Array.from({ length: n }, (_, i) => `usr_${String(from + i).padStart(26, '0')}`);
    const forty = { anyOf: 1, of: [{ staff: staff(20) }, { staff: staff(20, 20) }] };
    expect(parse({ rules: [{ stages: [stage({ approvers: forty })] }] }).ok).toBe(true);
    const overByEscalation = stage({
      approvers: forty,
      onBreach: 'escalate_to',
      escalateTo: { staff: staff(1, 40) },
    });
    expect(parse({ rules: [{ stages: [overByEscalation] }] }).ok).toBe(false);
    // Both constraints by default, and city-scoped staff in the record's city (C7).
    const parsed = policy({ rules: [{ stages: [stage()] }] });
    expect(parsed.rules[0]!.stages[0]!.approvers).toEqual({
      permission: 'promotions:manage',
      inRecordCity: true,
    });
    expect(parsed.rules[0]!.stages[0]!.constraints).toEqual([
      'not_requester',
      'not_previous_approver',
    ]);
  });
});

describe('matching a rule', () => {
  const body = policy({
    rules: [
      { label: 'Large', when: { amountAtLeastPaise: 50_000_00 }, stages: [stage(), stage()] },
      { label: 'Pune', when: { cities: ['pune '] }, stages: [stage()] },
      {
        label: 'RCC',
        when: { custom: [{ field: 'finishes', equals: 'marble' }] },
        stages: [stage()],
      },
      { label: 'Small', when: { amountBelowPaise: 50_000_00 }, stages: [] },
    ],
  });

  it('takes the first rule that holds, bands from at least to below', () => {
    expect(matchRule(body, { amountPaise: 50_000_00n })?.rule.label).toBe('Large');
    expect(matchRule(body, { amountPaise: 49_999_99n, city: 'Pune' })?.rule.label).toBe('Pune');
    expect(matchRule(body, { amountPaise: 49_999_99n })?.rule.label).toBe('Small');
    // No amount: neither band holds.
    expect(matchRule(body, { amountPaise: null })).toBeNull();
  });

  it('reads custom field values, a multiselect by membership', () => {
    const facts = { amountPaise: null, custom: { finishes: ['granite', 'marble'] } };
    expect(matchRule(body, facts)?.rule.label).toBe('RCC');
    expect(matchRule(body, { custom: { finishes: 'granite' } })).toBeNull();
  });

  it('stamps a request by its parts, so a changed request is another', () => {
    expect(approvalStamp('p', 'prm_1', 2)).toBe(approvalStamp('p', 'prm_1', 2));
    expect(approvalStamp('p', 'prm_1', 2)).not.toBe(approvalStamp('p', 'prm_1', 3));
    expect(approvalStamp('p', { a: 1, b: undefined })).toBe(approvalStamp('p', { a: 1 }));
  });
});

const step = (extra: Partial<StepToDecide> = {}): StepToDecide => ({
  need: 1,
  of: [{ permission: 'promotions:manage', inRecordCity: false }],
  constraints: ['not_requester', 'not_previous_approver'],
  escalateTo: null,
  escalated: false,
  approvals: [],
  ...extra,
});
const approval = (extra: Partial<ApprovalToDecide> = {}): ApprovalToDecide => ({
  requestedBy: REQUESTER,
  excluded: [],
  earlier: [],
  city: 'Bengaluru',
  ...extra,
});
const person = (id: string, permissions: string[] = ['promotions:manage'], cities?: string[]) => ({
  id,
  permissions,
  cities,
});

describe('who decides a step', () => {
  it('never the one who asked, nor someone who decided before', () => {
    expect(decideAs(person(REQUESTER), step(), approval(), [])).toEqual({
      refused: 'APPROVAL_OWN_REQUEST',
    });
    expect(decideAs(person(SECOND), step(), approval({ earlier: [SECOND] }), [])).toEqual({
      refused: 'APPROVAL_PREVIOUS_APPROVER',
    });
    expect(decideAs(person(SECOND), step(), approval(), [])).toEqual({ by: SECOND, for: null });
    expect(decideAs(person(THIRD, []), step(), approval(), [])).toEqual({
      refused: 'APPROVAL_NOT_YOURS',
    });
  });

  it('keeps the coded floor (SVC-8) whatever the constraints say', () => {
    const open = step({ constraints: [] });
    const floor = approval({ excluded: [SUBMITTER] });
    expect(decideAs(person(SUBMITTER), open, floor, [])).toEqual({ refused: 'APPROVAL_FLOOR' });
    // Nor by delegation: the submitter cannot decide for someone else, nor someone for them.
    const fromSecond = [{ delegatorId: SECOND, permissions: ['promotions:manage'], cities: null }];
    expect(decideAs(person(SUBMITTER, []), open, floor, fromSecond)).toEqual({
      refused: 'APPROVAL_FLOOR',
    });
    const fromSubmitter = [
      { delegatorId: SUBMITTER, permissions: ['promotions:manage'], cities: null },
    ];
    expect(decideAs(person(THIRD, []), open, floor, fromSubmitter)).toEqual({
      refused: 'APPROVAL_FLOOR',
    });
    // Without constraints the requester still never decides: their decision was the first.
    expect(decideAs(person(REQUESTER), open, floor, [])).toEqual({
      refused: 'APPROVAL_OWN_REQUEST',
    });
    const previousOnly = step({ constraints: ['not_previous_approver'] });
    expect(decideAs(person(REQUESTER), previousOnly, floor, [])).toEqual({
      refused: 'APPROVAL_OWN_REQUEST',
    });
  });

  it('never lets the requester in by delegation, either way round or in a circle', () => {
    const open = step({ constraints: [] });
    // Someone deciding for the requester.
    const fromRequester = [
      { delegatorId: REQUESTER, permissions: ['promotions:manage'], cities: null },
    ];
    expect(decideAs(person(THIRD, []), open, approval(), fromRequester)).toEqual({
      refused: 'APPROVAL_OWN_REQUEST',
    });
    // The requester deciding for someone else.
    const toRequester = [{ delegatorId: SECOND, permissions: ['promotions:manage'], cities: null }];
    expect(decideAs(person(REQUESTER, []), open, approval(), toRequester)).toEqual({
      refused: 'APPROVAL_OWN_REQUEST',
    });
    // A delegation to oneself counts for nothing.
    const toSelf = [{ delegatorId: THIRD, permissions: ['promotions:manage'], cities: null }];
    expect(decideAs(person(THIRD, []), open, approval(), toSelf)).toEqual({
      refused: 'APPROVAL_NOT_YOURS',
    });
    // SECOND and THIRD delegate to each other: one person still fills one place of a two-of.
    const twoOf = step({ need: 2, constraints: [] });
    const decided = { ...twoOf, approvals: [{ by: THIRD, for: SECOND, at: 'x', note: null }] };
    const fromThird = [{ delegatorId: THIRD, permissions: ['promotions:manage'], cities: null }];
    expect(decideAs(person(SECOND), decided, approval(), fromThird)).toEqual({
      refused: 'APPROVAL_ALREADY_APPROVED',
    });
    expect(decideAs(person(THIRD, []), decided, approval(), toRequester)).toEqual({
      refused: 'APPROVAL_ALREADY_APPROVED',
    });
  });

  it('records a delegate as "X for Y"', () => {
    const given = [{ delegatorId: SECOND, permissions: ['promotions:manage'], cities: null }];
    expect(decideAs(person(THIRD, []), step(), approval(), given)).toEqual({
      by: THIRD,
      for: SECOND,
    });
    // A delegation from the requester carries their constraint.
    const fromRequester = [
      { delegatorId: REQUESTER, permissions: ['promotions:manage'], cities: null },
    ];
    expect(decideAs(person(THIRD, []), step(), approval(), fromRequester)).toEqual({
      refused: 'APPROVAL_OWN_REQUEST',
    });
  });

  it('lets the escalation target decide once the step is escalated', () => {
    const escalating = step({
      escalateTo: { permission: 'finance:reconciliation:read', inRecordCity: false },
    });
    const finance = person(THIRD, ['finance:reconciliation:read']);
    expect(decideAs(finance, escalating, approval(), [])).toEqual({
      refused: 'APPROVAL_NOT_YOURS',
    });
    expect(decideAs(finance, { ...escalating, escalated: true }, approval(), [])).toEqual({
      by: THIRD,
      for: null,
    });
  });

  it('asks a second person of an n-of stage, and city-scoped staff in their city only', () => {
    const twoOf = step({ need: 2, approvals: [{ by: SECOND, for: null, at: 'x', note: null }] });
    expect(decideAs(person(SECOND), twoOf, approval(), [])).toEqual({
      refused: 'APPROVAL_ALREADY_APPROVED',
    });
    const inCity = step({ of: [{ permission: 'promotions:manage', inRecordCity: true }] });
    expect(
      decideAs(person(THIRD, ['promotions:manage'], ['hyderabad']), inCity, approval(), []),
    ).toEqual({
      refused: 'APPROVAL_NOT_YOURS',
    });
    expect(
      decideAs(person(THIRD, ['promotions:manage'], ['bengaluru']), inCity, approval(), []),
    ).toEqual({
      by: THIRD,
      for: null,
    });
  });
});

describe('planning the steps', () => {
  it('snapshots each stage, n-of as its count', () => {
    const rule = policy({
      rules: [
        {
          stages: [
            stage(),
            stage({ approvers: { anyOf: 2, of: [{ permission: 'config:activate' }] } }),
          ],
        },
      ],
    }).rules[0]!;
    const plans = planSteps(rule, { requestedBy: REQUESTER, excluded: [] });
    expect(plans.map((p) => [p.stage, p.need, p.fallback])).toEqual([
      [1, 1, false],
      [2, 2, false],
    ]);
  });

  it('falls to admins, flagged, when the staff it names may not decide', () => {
    const rule = policy({
      rules: [{ stages: [stage({ approvers: { staff: [SUBMITTER, REQUESTER] } })] }],
    }).rules[0]!;
    const [plan] = planSteps(rule, { requestedBy: REQUESTER, excluded: [SUBMITTER] });
    expect(plan!.fallback).toBe(true);
    expect(plan!.of).toEqual([{ permission: 'approvals:policies:manage', inRecordCity: false }]);
    const [named] = planSteps(rule, { requestedBy: SECOND, excluded: [SUBMITTER] });
    expect(named!.fallback).toBe(false);
    // A stage with no constraints still leaves the requester out.
    const open = policy({
      rules: [{ stages: [stage({ approvers: { staff: [REQUESTER] }, constraints: [] })] }],
    }).rules[0]!;
    expect(planSteps(open, { requestedBy: REQUESTER, excluded: [] })[0]!.fallback).toBe(true);
  });
});
