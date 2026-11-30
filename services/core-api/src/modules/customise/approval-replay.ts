// The 30-day replay (docs/design/adaptability.md §6.2, §10.2; R3-27): a draft policy re-decides
// the approvals the engine recorded for its process, read only. An approval keeps the facts the
// policy read of its request that a later policy may read again, its amount and place; its
// service, trades and custom field values are not kept, so a rule that reads them cannot be told
// now (`unknown`). Requests that went straight through (no rule matched, or a band with no stage)
// opened no approval and are not recorded, so the replay cannot count them. Pure.
import type { ApprovalPolicyBody, ApprovalRule } from './approval-policy';
import type { InstanceStatus } from './approval-rules';
import { citySlug } from './approval-rules';

/** How far back the replay looks. */
export const REPLAY_DAYS = 30;
/** Approvals one replay reads at most (newest first); more are left out and said so. */
export const REPLAY_LIMIT = 2_000;
/** Approvals a replay shows one by one, those the draft would change first. */
export const REPLAY_SAMPLES = 20;

/** An approval as the replay reads it. */
export interface ReplayedApproval {
  id: string;
  requestedAt: Date;
  amountPaise: bigint | null;
  city: string | null;
  status: InstanceStatus;
  ruleLabel: string | null;
  stages: number;
}

/**
 * What the draft decides for one request: `auto` (no rule holds, or the rule's band has no stage:
 * the coded approver alone), `asked` (the rule's stages), or `unknown` (the first rule that may
 * hold reads a fact the approval did not keep, so which rule decides cannot be told).
 */
export type ReplayOutcome =
  | { outcome: 'auto'; rule: number | null; stages: 0 }
  | { outcome: 'asked'; rule: number; stages: number }
  | { outcome: 'unknown'; rule: number; stages: number };

type Holds = 'yes' | 'no' | 'unknown';

/** A rule's conditions over the kept facts, as approval-rules.ts `holds` reads them. */
function holdsKept(when: ApprovalRule['when'], facts: ReplayedApproval): Holds {
  const amount = facts.amountPaise;
  if (when.amountAtLeastPaise !== undefined) {
    if (amount === null || amount < BigInt(when.amountAtLeastPaise)) return 'no';
  }
  if (when.amountBelowPaise !== undefined) {
    if (amount === null || amount >= BigInt(when.amountBelowPaise)) return 'no';
  }
  if (when.cities) {
    const city = facts.city === null ? null : citySlug(facts.city);
    if (city === null || !when.cities.some((c) => citySlug(c) === city)) return 'no';
  }
  return when.serviceCodes || when.trades || when.custom ? 'unknown' : 'yes';
}

/** The draft's decision for one recorded request: its first rule that holds, as the gate's. */
export function replayOne(body: ApprovalPolicyBody, facts: ReplayedApproval): ReplayOutcome {
  for (const [index, rule] of body.rules.entries()) {
    const holds = holdsKept(rule.when, facts);
    if (holds === 'no') continue;
    if (holds === 'unknown') return { outcome: 'unknown', rule: index, stages: rule.stages.length };
    return rule.stages.length === 0
      ? { outcome: 'auto', rule: index, stages: 0 }
      : { outcome: 'asked', rule: index, stages: rule.stages.length };
  }
  return { outcome: 'auto', rule: null, stages: 0 };
}

export interface ReplaySample {
  approvalId: string;
  requestedAt: Date;
  amountPaise: bigint | null;
  city: string | null;
  status: InstanceStatus;
  /** What the revision in force then asked. */
  then: { ruleLabel: string | null; stages: number };
  now: ReplayOutcome;
  /** The draft lets it through, or asks for another number of stages. */
  changed: boolean;
}

export interface ReplayResult {
  total: number;
  autoApproved: number;
  asked: number;
  undetermined: number;
  changed: number;
  /** Each of the draft's rules with the recorded requests it would decide. */
  rules: { index: number; label: string | null; stages: number; requests: number }[];
  samples: ReplaySample[];
}

/**
 * The draft over recorded approvals: counts, each rule's share, and samples (changed first). The
 * samples name an approval, its amount and city, so they come only from those `shown` (the
 * viewer's cities, cities.md C7); the counts are over every one.
 */
export function replayPolicy(
  body: ApprovalPolicyBody,
  approvals: readonly ReplayedApproval[],
  shown: (approval: ReplayedApproval) => boolean = () => true,
): ReplayResult {
  const rules = body.rules.map((rule, index) => ({
    index,
    label: rule.label ?? null,
    stages: rule.stages.length,
    requests: 0,
  }));
  const replayed: ReplaySample[] = approvals.map((a) => {
    const now = replayOne(body, a);
    // Each one recorded was asked; the draft changes it when it would not ask, or ask otherwise.
    const changed = now.outcome === 'auto' || (now.outcome === 'asked' && now.stages !== a.stages);
    return {
      approvalId: a.id,
      requestedAt: a.requestedAt,
      amountPaise: a.amountPaise,
      city: a.city,
      status: a.status,
      then: { ruleLabel: a.ruleLabel, stages: a.stages },
      now,
      changed,
    };
  });
  for (const r of replayed) {
    if (r.now.rule !== null) rules[r.now.rule]!.requests += 1;
  }
  const count = (outcome: ReplayOutcome['outcome']) =>
    replayed.filter((r) => r.now.outcome === outcome).length;
  const visible = replayed.filter((_, i) => shown(approvals[i]!));
  return {
    total: replayed.length,
    autoApproved: count('auto'),
    asked: count('asked'),
    undetermined: count('unknown'),
    changed: replayed.filter((r) => r.changed).length,
    rules,
    samples: [...visible.filter((r) => r.changed), ...visible.filter((r) => !r.changed)].slice(
      0,
      REPLAY_SAMPLES,
    ),
  };
}
