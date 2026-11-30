// The 30-day replay of a draft approval policy (docs/design/adaptability.md §6.2, §10.2; R3-27):
// each recorded approval re-decided by the draft's first rule that holds over the facts kept
// (amount and place), a rule reading facts not kept is `unknown`, and samples show the changed
// ones first; staff scoped to cities see only their cities' samples. Pure.
import { describe, expect, it } from 'vitest';
import {
  ApprovalPolicyBody,
  approvalInCities,
  REPLAY_SAMPLES,
  replayOne,
  replayPolicy,
  type ReplayedApproval,
} from '../src/modules/customise';

const policy = (body: unknown) => ApprovalPolicyBody.parse(body);
const stage = { approvers: { permission: 'promotions:manage' }, slaHours: 24 };
const at = new Date('2026-10-20T10:00:00.000Z');

const recorded = (
  id: string,
  amountPaise: bigint | null,
  extra: Partial<ReplayedApproval> = {},
): ReplayedApproval => ({
  id,
  requestedAt: at,
  amountPaise,
  city: 'Bengaluru',
  status: 'done',
  ruleLabel: 'Large budgets',
  stages: 1,
  ...extra,
});

const BANDS = policy({
  rules: [
    { label: 'Small', when: { amountBelowPaise: 1_000_000 }, stages: [] },
    { label: 'Hyderabad', when: { cities: ['Hyderabad'] }, stages: [stage, stage] },
    { label: 'Large', when: { amountAtLeastPaise: 1_000_000 }, stages: [stage] },
  ],
});

describe('replayOne', () => {
  it('decides by the first rule that holds over amount and city', () => {
    expect(replayOne(BANDS, recorded('a', 500_000n))).toEqual({
      outcome: 'auto',
      rule: 0,
      stages: 0,
    });
    expect(replayOne(BANDS, recorded('b', 2_000_000n, { city: ' hyderabad ' }))).toEqual({
      outcome: 'asked',
      rule: 1,
      stages: 2,
    });
    expect(replayOne(BANDS, recorded('c', 2_000_000n))).toEqual({
      outcome: 'asked',
      rule: 2,
      stages: 1,
    });
  });

  it('lets a request through when no rule holds, and reads no amount as failing a band', () => {
    const only = policy({ rules: [{ when: { amountAtLeastPaise: 100 }, stages: [stage] }] });
    expect(replayOne(only, recorded('a', null))).toEqual({
      outcome: 'auto',
      rule: null,
      stages: 0,
    });
    expect(replayOne(policy({ rules: [] }), recorded('b', 1n)).outcome).toBe('auto');
  });

  it('cannot tell a rule that reads a service, trades or custom fields', () => {
    const body = policy({
      rules: [
        { when: { amountAtLeastPaise: 5_000_000, serviceCodes: ['tiling'] }, stages: [stage] },
        { when: { trades: ['civil'] }, stages: [stage, stage] },
        { stages: [stage] },
      ],
    });
    // The first rule's amount fails, so it is passed over; the second cannot be told.
    expect(replayOne(body, recorded('a', 1_000n))).toEqual({
      outcome: 'unknown',
      rule: 1,
      stages: 2,
    });
    expect(replayOne(body, recorded('b', 9_000_000n))).toMatchObject({
      outcome: 'unknown',
      rule: 0,
    });
  });
});

describe('replayPolicy', () => {
  it('counts each outcome, each rule’s share and what the draft changes', () => {
    const result = replayPolicy(BANDS, [
      recorded('a', 500_000n),
      recorded('b', 2_000_000n, { city: 'Hyderabad' }),
      recorded('c', 2_000_000n),
    ]);
    expect(result).toMatchObject({
      total: 3,
      autoApproved: 1,
      asked: 2,
      undetermined: 0,
      // a goes through now; b asks two stages where one was asked; c is as it was.
      changed: 2,
    });
    expect(result.rules.map((r) => [r.label, r.requests])).toEqual([
      ['Small', 1],
      ['Hyderabad', 1],
      ['Large', 1],
    ]);
    expect(result.samples.map((s) => [s.approvalId, s.changed])).toEqual([
      ['a', true],
      ['b', true],
      ['c', false],
    ]);
    expect(result.samples[2]!.then).toEqual({ ruleLabel: 'Large budgets', stages: 1 });
  });

  it('shows at most twenty samples, the changed ones first', () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      recorded(`r${i}`, i % 2 === 0 ? 2_000_000n : 500_000n),
    );
    const result = replayPolicy(BANDS, many);
    expect(result.total).toBe(30);
    expect(result.samples).toHaveLength(REPLAY_SAMPLES);
    expect(result.samples.slice(0, 15).every((s) => s.changed)).toBe(true);
    expect(result.samples.slice(15).every((s) => !s.changed)).toBe(true);
  });

  it('replays nothing when nothing was recorded', () => {
    expect(replayPolicy(BANDS, [])).toMatchObject({ total: 0, changed: 0, samples: [] });
  });

  it('shows staff scoped to cities only their cities’ samples, and counts every one', () => {
    const hyderabad = (a: ReplayedApproval) => approvalInCities(['hyderabad'], a.city);
    const result = replayPolicy(
      BANDS,
      [
        recorded('a', 500_000n),
        recorded('b', 2_000_000n, { city: 'Hyderabad' }),
        recorded('c', 2_000_000n, { city: null }),
      ],
      hyderabad,
    );
    expect(result).toMatchObject({ total: 3, autoApproved: 1, asked: 2, changed: 2 });
    expect(result.samples.map((s) => s.approvalId)).toEqual(['b', 'c']);
  });
});

describe('approvalInCities', () => {
  it('reads every city unscoped, an approval with no city always, and else the scope', () => {
    expect(approvalInCities(null, 'Pune')).toBe(true);
    expect(approvalInCities(undefined, 'Pune')).toBe(true);
    expect(approvalInCities(['bengaluru'], null)).toBe(true);
    expect(approvalInCities(['bengaluru'], ' Bengaluru ')).toBe(true);
    expect(approvalInCities(['bengaluru'], 'Hyderabad')).toBe(false);
    expect(approvalInCities([], 'Hyderabad')).toBe(false);
  });
});
