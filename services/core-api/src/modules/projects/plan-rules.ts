// Milestone plans (docs/design/milestone-plans.md L1, L4, L5): a plan Ops set for a project, or a
// service's default, checked against the plan settings an admin keeps (each with its default).
import { AppError } from '@platform/kernel';
import { z } from 'zod';

const FULL_BPS = 10_000;
/**
 * The most milestones any setting may allow: the database's safety ceiling on a project's and a
 * quote's plan (adaptability.md §7, D-ADAPT-13); Templates' plan content holds as many. The count
 * a plan may have is `projects.plans.max_milestones` (shipped 12).
 */
export const PLAN_MILESTONES_CAP = 50;

/** The plan settings (§1), as an admin sets them. */
export interface PlanRules {
  minMilestoneBps: number;
  handoverMinBps: number;
  minMilestones: number;
  maxMilestones: number;
}

/**
 * The defaults the settings show until an admin changes them: D18's 10% handover, after at least
 * one milestone of work.
 */
export const DEFAULT_PLAN_RULES: PlanRules = {
  minMilestoneBps: 500,
  handoverMinBps: 1000,
  minMilestones: 2,
  maxMilestones: 12,
};

export const PlanRulesInput = z.object({
  minMilestoneBps: z.number().int().min(0).max(5000),
  handoverMinBps: z.number().int().min(0).max(FULL_BPS),
  minMilestones: z.number().int().min(1).max(PLAN_MILESTONES_CAP),
  maxMilestones: z.number().int().min(1).max(PLAN_MILESTONES_CAP),
});

/** L5: what is inconsistent in a set of rules; empty when they may be saved. */
export function rulesProblems(rules: PlanRules): string[] {
  const problems: string[] = [];
  if (rules.minMilestones > rules.maxMilestones) {
    problems.push('The fewest milestones cannot be more than the most.');
  }
  const least = (rules.minMilestones - 1) * rules.minMilestoneBps + rules.handoverMinBps;
  if (least > FULL_BPS) {
    problems.push(
      'The fewest milestones at their minimum shares, with the handover, come to more than 100%.',
    );
  }
  return problems;
}

/** The shape only; every limit is `planProblems`', so a save names them all (`PLAN_INVALID`). */
export const PlanMilestone = z.object({
  title: z.string().trim().max(160),
  description: z.string().trim().max(2000).optional(),
  percentBps: z.number().int().min(0).max(FULL_BPS),
  durationDays: z.number().int().min(0).max(365),
  checklistKey: z.string().max(120).optional(),
});
export type PlanMilestone = z.infer<typeof PlanMilestone>;

/** A plan as Ops save it: the platform plan template it started from, and its milestones. */
export const PlanInput = z.object({
  templateId: z.string().regex(/^tpl_[0-9A-HJKMNP-TV-Z]{26}$/),
  milestones: z.array(PlanMilestone).min(1).max(PLAN_MILESTONES_CAP),
});
export type PlanInput = z.infer<typeof PlanInput>;

/**
 * The plan the customer saw (§3), as `GET /v1/projects/{id}/plan` answers it: accepting with it
 * refuses with `PLAN_CHANGED` when the plan or its rules changed since.
 */
export const PlanKey = z.string().regex(/^[0-9a-f]{32}$/);

/** A plan in force: a project's own (`projects.plan`) or its service's default. */
export interface ProjectPlan {
  templateId: string;
  templateVersion: number;
  milestones: PlanMilestone[];
}

/** A platform plan template as Templates answers it. */
export interface PlanTemplate {
  templateId: string;
  version: number;
  content: {
    serviceCode: string;
    milestones: PlanMilestone[];
  };
}

export interface PlanProblem {
  code: string;
  message: string;
  /** The milestone's place in the plan (1-based), when it is one milestone's problem. */
  position?: number;
}

const pct = (bps: number) => `${bps / 100}%`;

/** L1, L4: what is wrong with a plan under `rules`; empty when it may be saved or contracted. */
export function planProblems(
  milestones: readonly PlanMilestone[],
  rules: PlanRules,
  template?: PlanTemplate,
): PlanProblem[] {
  const problems: PlanProblem[] = [];
  if (milestones.length < rules.minMilestones || milestones.length > rules.maxMilestones) {
    problems.push({
      code: 'plan_length',
      message:
        rules.minMilestones === rules.maxMilestones
          ? `A plan has ${rules.maxMilestones} milestones.`
          : `A plan has ${rules.minMilestones} to ${rules.maxMilestones} milestones.`,
    });
  }
  const sum = milestones.reduce((a, m) => a + m.percentBps, 0);
  if (sum !== FULL_BPS) {
    problems.push({
      code: 'plan_total',
      message: `The milestones add up to ${pct(sum)}, not 100%.`,
    });
  }
  const checklists = new Set(
    (template?.content.milestones ?? []).flatMap((m) => (m.checklistKey ? [m.checklistKey] : [])),
  );
  milestones.forEach((m, i) => {
    const position = i + 1;
    const last = i === milestones.length - 1;
    if (m.title.trim().length < 2) {
      problems.push({ code: 'title_missing', message: `Name milestone ${position}.`, position });
    }
    // Whatever the settings allow, every milestone holds some money (its own hold, T4).
    if (m.percentBps < 1) {
      problems.push({
        code: 'share_zero',
        message: `Milestone ${position} has no share.`,
        position,
      });
    }
    if (!last && m.percentBps < rules.minMilestoneBps) {
      problems.push({
        code: 'milestone_too_small',
        message: `Milestone ${position} is under ${pct(rules.minMilestoneBps)}.`,
        position,
      });
    }
    if (last && m.percentBps < rules.handoverMinBps) {
      problems.push({
        code: 'handover_too_small',
        message: `The handover, the last milestone, must be at least ${pct(rules.handoverMinBps)}.`,
        position,
      });
    }
    if (template && m.checklistKey !== undefined && !checklists.has(m.checklistKey)) {
      problems.push({
        code: 'checklist_unknown',
        message: `Milestone ${position} names a checklist its template does not.`,
        position,
      });
    }
  });
  return problems;
}

export const planInvalid = (problems: PlanProblem[], code = 'PLAN_INVALID') =>
  new AppError(code, 422, problems[0]?.message ?? 'This plan cannot be used.', { problems });

const DAY_MS = 86_400_000;
const daysBetween = (from: string, to: string) =>
  Math.max(
    0,
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS),
  );

/** A contract's rendered plan annexure (Templates' `renderPlan`), as far as a plan needs it. */
export interface PlanAnnexure {
  startDate?: string;
  milestones?: {
    title: string;
    description?: string | null;
    percentBps: number;
    startsOn?: string;
    dueOn: string;
    checklistKey?: string | null;
  }[];
}

/**
 * The milestones a contract's plan annexure was drawn up from: each one's days run from its start
 * (or the one before's due date) to its due date. For contracts from before plans were kept on
 * the project (migration 0075).
 */
export function annexureMilestones(plan: PlanAnnexure): PlanMilestone[] {
  const milestones = plan.milestones ?? [];
  return milestones.map((m, i) => {
    const from = m.startsOn ?? (i === 0 ? plan.startDate : milestones[i - 1]!.dueOn);
    return {
      title: m.title,
      ...(m.description ? { description: m.description } : {}),
      percentBps: m.percentBps,
      durationDays: from ? daysBetween(from, m.dueOn) : 0,
      ...(m.checklistKey ? { checklistKey: m.checklistKey } : {}),
    };
  });
}

/** The milestones as kept: trimmed, optional fields only when present. */
export const cleanMilestones = (milestones: readonly PlanMilestone[]): PlanMilestone[] =>
  milestones.map((m) => ({
    title: m.title.trim(),
    ...(m.description ? { description: m.description } : {}),
    percentBps: m.percentBps,
    durationDays: m.durationDays,
    ...(m.checklistKey !== undefined ? { checklistKey: m.checklistKey } : {}),
  }));

/**
 * Which unpaid milestones take a change's difference (TF-10; `projects.changes.absorb`):
 * `proportional` re-splits the new remainder over every open milestone by its weight (as shipped);
 * `next_unpaid` and `last_unpaid` add the whole difference to the first or the last open milestone
 * and leave the others as they are, which needs the open milestones' own amounts as weights.
 */
export const ABSORB_POLICIES = ['proportional', 'next_unpaid', 'last_unpaid'] as const;
export type AbsorbPolicy = (typeof ABSORB_POLICIES)[number];
