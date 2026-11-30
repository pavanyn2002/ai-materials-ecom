// The approval policy editor (adaptability.md §6.2, §6.2.1; R3-27): a body read into the form and
// written back unchanged, amounts typed in rupees and sent in paise, an auto-approved band, any n
// of several approvers, escalation, what core-api would refuse in words, the edits as new drafts,
// and the permissions read from the kind's schema.
import { describe, expect, it } from 'vitest';
import {
  addApprover,
  addRule,
  addStage,
  bodyFromDraft,
  conditionText,
  draftFromBody,
  draftProblems,
  emptyRule,
  moveRule,
  moveStage,
  permissionsFromSchema,
  removeApprover,
  removeRule,
  removeStage,
  updateApprover,
  updateRule,
  updateStage,
  type PolicyDraft,
} from '../src/lib/approval-policy';

const FARHAN = 'usr_01M4T000000000000000FARHAN';
const SANA = 'usr_01M4T00000000000000000SANA';
const ALL = ['amount', 'service', 'city', 'trade', 'custom'];

const BODY = {
  rules: [
    { label: 'Small', when: { amountBelowPaise: 500_000 }, stages: [] },
    {
      label: 'Large budgets',
      when: { amountAtLeastPaise: 5_000_000, cities: ['Bengaluru', 'Hyderabad'] },
      stages: [
        {
          label: 'Finance check',
          approvers: { permission: 'promotions:manage', inRecordCity: false },
          constraints: ['not_requester'],
          slaHours: 24,
          onBreach: 'escalate_to',
          escalateTo: { staff: [SANA] },
        },
        {
          approvers: {
            anyOf: 2,
            of: [{ staff: [FARHAN, SANA] }, { permission: 'config:activate', inRecordCity: true }],
          },
          constraints: ['not_requester', 'not_previous_approver'],
          slaHours: 48,
          onBreach: 'notify',
        },
      ],
    },
    {
      when: {
        serviceCodes: ['tiling'],
        trades: ['civil', 'tiles'],
        custom: [
          { field: 'priority', equals: 'high' },
          { field: 'floors', equals: 3 },
          { field: 'rush', equals: true },
          { field: 'code', equals: '42' },
        ],
      },
      stages: [
        {
          approvers: { staff: [FARHAN] },
          constraints: ['not_requester', 'not_previous_approver'],
          slaHours: 8,
          onBreach: 'notify',
        },
      ],
    },
  ],
};

describe('a body as the form holds it', () => {
  it('reads a body and writes it back as it was', () => {
    const draft = draftFromBody(BODY);
    expect(draft.rules[0]).toMatchObject({ amountBelow: '5000', autoApprove: true });
    expect(draft.rules[1]).toMatchObject({
      amountFrom: '50000',
      cities: 'Bengaluru, Hyderabad',
    });
    expect(draft.rules[1]!.stages[1]).toMatchObject({ need: '2', notPreviousApprover: true });
    expect(draft.rules[2]!.custom).toBe('priority = "high"\nfloors = 3\nrush = true\ncode = "42"');
    expect(bodyFromDraft(draft)).toEqual(BODY);
  });

  it('starts from one empty rule, and reads what it cannot as empty', () => {
    expect(draftFromBody(undefined)).toEqual({ rules: [emptyRule()] });
    expect(draftFromBody({ rules: [] }).rules).toHaveLength(1);
    expect(draftFromBody({ rules: [null, { stages: [null], when: null }] }).rules).toHaveLength(2);
    const odd = draftFromBody({ rules: [{ when: { amountAtLeastPaise: -1 }, stages: [{}] }] });
    expect(odd.rules[0]!.amountFrom).toBe('');
    expect(odd.rules[0]!.stages[0]!.approvers).toHaveLength(1);
  });

  it('sends rupees as paise, a stage of one approver plainly, and text custom values', () => {
    const draft: PolicyDraft = {
      rules: [
        {
          ...emptyRule(),
          amountFrom: '₹1,00,000.50',
          custom: 'zone = north\nlevel = 2.5',
          stages: [
            {
              ...emptyRule().stages[0]!,
              approvers: [
                { type: 'staff', staff: `${FARHAN}, ${SANA}`, permission: '', inRecordCity: true },
              ],
              notRequester: false,
              notPreviousApprover: false,
              slaHours: '1',
            },
          ],
        },
      ],
    };
    expect(bodyFromDraft(draft)).toEqual({
      rules: [
        {
          when: {
            amountAtLeastPaise: 10_000_050,
            custom: [
              { field: 'zone', equals: 'north' },
              { field: 'level', equals: 2.5 },
            ],
          },
          stages: [
            {
              approvers: { staff: [FARHAN, SANA] },
              constraints: [],
              slaHours: 1,
              onBreach: 'notify',
            },
          ],
        },
      ],
    });
  });
});

describe('what core-api would refuse', () => {
  it('accepts a body as written', () => {
    const permissions = ['promotions:manage', 'config:activate'];
    expect(draftProblems(draftFromBody(BODY), ALL, permissions)).toEqual([]);
  });

  it('names each problem with its rule and stage', () => {
    const base = draftFromBody(BODY);
    const bad = updateStage(
      updateRule(base, 1, { amountFrom: 'lots', label: 'x'.repeat(81) }),
      1,
      0,
      { slaHours: '0', need: '9', label: 'y'.repeat(81) },
    );
    const worse = updateApprover(bad, 2, 0, 0, { staff: 'usr_nope' });
    expect(draftProblems(worse, ALL, ['promotions:manage'])).toEqual([
      'Rule 2: a name of at most 80 characters.',
      'Rule 2: amounts in rupees, more than ₹0, with at most two decimals.',
      'Rule 2, stage 1: a name of at most 80 characters.',
      'Rule 2, stage 1: 1 to 5 people approve.',
      'Rule 2, stage 1: an SLA of 1 to 720 hours.',
      'Rule 2, stage 2, approver 2: config:activate is not a permission in this release.',
      'Rule 3, stage 1, approver 1: not a staff user id: usr_nope.',
    ]);
  });

  it('keeps conditions to the facts the process gives', () => {
    expect(draftProblems(draftFromBody(BODY), ['amount'])).toEqual([
      'Rule 2: this process gives no city to read.',
      'Rule 3: this process gives no service to read.',
      'Rule 3: this process gives no trade to read.',
      'Rule 3: this process gives no custom field to read.',
    ]);
  });

  it('refuses bands out of order, bad codes and custom lines, and empty approvers', () => {
    const rule = {
      ...emptyRule(),
      amountFrom: '100',
      amountBelow: '50',
      cities: 'X',
      serviceCodes: 'Tiling',
      trades: 'ok, Not OK',
      custom: 'Bad = 1\nmissing',
    };
    const draft: PolicyDraft = {
      rules: [
        {
          ...rule,
          stages: [
            {
              ...rule.stages[0]!,
              approvers: [],
              escalate: true,
              escalateTo: { type: 'staff', staff: '', permission: '', inRecordCity: true },
            },
          ],
        },
        { ...emptyRule(), stages: [] },
      ],
    };
    expect(draftProblems(draft, ALL)).toEqual([
      'Rule 1: “From” must be less than “Below”.',
      'Rule 1: up to 50 cities of 2 to 60 characters.',
      'Rule 1: up to 50 service codes, lowercase codes.',
      'Rule 1: up to 50 trades, lowercase codes.',
      'Rule 1: up to 10 lines of field = value, a field in snake_case.',
      'Rule 1, stage 1: 1 to 10 approvers.',
      'Rule 1, stage 1, escalation: name at least one staff member by user id (usr_…).',
      'Rule 2: add a stage, or approve the band automatically.',
    ]);
  });

  it('caps rules, stages, staff per approver and staff per stage', () => {
    const id = (i: number) => `usr_01M4T0000000000000000${String(i).padStart(5, '0')}`;
    const many = (n: number) => Array.from({ length: n }, (_, i) => id(i));
    const stage = emptyRule().stages[0]!;
    const crowded = {
      ...stage,
      approvers: [
        { type: 'staff' as const, staff: many(21).join(','), permission: '', inRecordCity: true },
        { type: 'staff' as const, staff: many(20).join(','), permission: '', inRecordCity: true },
        { type: 'permission' as const, staff: '', permission: '', inRecordCity: true },
      ],
      escalate: true,
      escalateTo: {
        type: 'staff' as const,
        staff: many(41).slice(20).join(','),
        permission: '',
        inRecordCity: true,
      },
    };
    const draft: PolicyDraft = {
      rules: [
        ...Array.from({ length: 20 }, () => emptyRule()),
        { ...emptyRule(), stages: [crowded, ...Array.from({ length: 6 }, () => stage)] },
      ],
    };
    const problems = draftProblems(draft, ALL);
    expect(problems).toContain('At most 20 rules.');
    expect(problems).toContain('Rule 21: at most 6 stages.');
    expect(problems).toContain('Rule 21, stage 1, approver 1: at most 20 staff in one approver.');
    expect(problems).toContain(
      'Rule 21, stage 1, approver 3: choose the permission whose holders decide.',
    );
    expect(problems).toContain(
      'Rule 21, stage 1: at most 40 staff named, its escalation included.',
    );
  });
});

describe('edits make new drafts', () => {
  it('adds, moves and removes rules, stages and approvers, leaving the draft before', () => {
    const start = draftFromBody(BODY);
    const frozen = JSON.stringify(start);
    const added = addRule(start, 0);
    expect(added.rules).toHaveLength(4);
    expect(added.rules[1]).toEqual(emptyRule());
    expect(moveRule(start, 0, 1).rules[1]!.label).toBe('Small');
    expect(moveRule(start, 0, -1).rules[0]!.label).toBe('Small');
    expect(removeRule(start, 0).rules[0]!.label).toBe('Large budgets');
    expect(addStage(start, 1).rules[1]!.stages).toHaveLength(3);
    expect(removeStage(start, 1, 0).rules[1]!.stages[0]!.need).toBe('2');
    expect(moveStage(start, 1, 1, -1).rules[1]!.stages[0]!.need).toBe('2');
    expect(addApprover(start, 2, 0).rules[2]!.stages[0]!.approvers).toHaveLength(2);
    expect(removeApprover(start, 1, 1, 0).rules[1]!.stages[1]!.approvers).toHaveLength(1);
    expect(JSON.stringify(start)).toBe(frozen);
  });

  it('says a rule’s conditions in a line', () => {
    const [small, large, coded] = draftFromBody(BODY).rules;
    expect(conditionText(small!)).toBe('below ₹5000');
    expect(conditionText(large!)).toBe('from ₹50000, in Bengaluru, Hyderabad');
    expect(conditionText(coded!)).toMatch(/^services tiling, trades civil, tiles, custom priority/);
    expect(conditionText(emptyRule())).toBe('every request');
  });
});

describe('the permissions an approver may name', () => {
  it('reads them from the kind’s JSON Schema', () => {
    const schema = {
      type: 'object',
      properties: {
        rules: {
          items: {
            anyOf: [
              { properties: { permission: { enum: ['b:x', 'a:y', 7] } } },
              { properties: { staff: { type: 'array' } } },
            ],
          },
        },
      },
    };
    expect(permissionsFromSchema(schema)).toEqual(['a:y', 'b:x']);
    expect(permissionsFromSchema(null)).toEqual([]);
  });
});
