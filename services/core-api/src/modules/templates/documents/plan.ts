// Project plan templates (docs/design/templates.md §2, T4): milestones with their share of the
// contract value and their durations, rendered into amounts that add up to the value exactly and
// into dates.
import { z } from 'zod';
import { IsoDate, PaiseString, ServiceCode, TemplateKey, Title, type DocumentType } from './shared';

const FULL_BPS = 10_000;

export const PlanContent = z
  .object({
    serviceCode: ServiceCode,
    milestones: z
      .array(
        z.object({
          title: Title,
          description: z.string().trim().max(2000).optional(),
          /** Share of the contract value in basis points; all of them make 10,000. */
          percentBps: z.number().int().min(1).max(FULL_BPS),
          durationDays: z.number().int().min(0).max(365),
          /** The QC checklist for this milestone (R2), by template key. */
          checklistKey: TemplateKey.optional(),
        }),
      )
      .min(1)
      // Projects' PLAN_MILESTONES_CAP, the plan CHECKs' ceiling; the count in force is
      // `projects.plans.max_milestones`, checked when a plan is used.
      .max(50),
  })
  .refine((plan) => plan.milestones.reduce((sum, m) => sum + m.percentBps, 0) === FULL_BPS, {
    message: 'The milestones must add up to 100%.',
    path: ['milestones'],
  });
export type PlanContent = z.infer<typeof PlanContent>;

export const PlanVariables = z.object({
  contractValuePaise: PaiseString,
  startDate: IsoDate,
});
export type PlanVariables = z.infer<typeof PlanVariables>;

/** `days` after a YYYY-MM-DD date, as YYYY-MM-DD (calendar days; India has no DST). */
function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * T4: each milestone gets its share rounded down; the last one takes what is left, so the amounts
 * add up to the contract value to the paisa.
 */
export function allocate(totalPaise: bigint, shares: readonly number[]): bigint[] {
  const amounts = shares.map((bps) => (totalPaise * BigInt(bps)) / BigInt(FULL_BPS));
  const allocated = amounts.slice(0, -1).reduce((sum, a) => sum + a, 0n);
  return [...amounts.slice(0, -1), totalPaise - allocated];
}

export function renderPlan(content: PlanContent, variables: PlanVariables) {
  const amounts = allocate(
    BigInt(variables.contractValuePaise),
    content.milestones.map((m) => m.percentBps),
  );
  let day = 0;
  const milestones = content.milestones.map((milestone, index) => {
    const startsOn = addDays(variables.startDate, day);
    day += milestone.durationDays;
    return {
      position: index + 1,
      title: milestone.title,
      description: milestone.description ?? null,
      percentBps: milestone.percentBps,
      amountPaise: String(amounts[index]),
      startsOn,
      dueOn: addDays(variables.startDate, day),
      checklistKey: milestone.checklistKey ?? null,
    };
  });
  return {
    serviceCode: content.serviceCode,
    contractValuePaise: variables.contractValuePaise,
    startDate: variables.startDate,
    completesOn: addDays(variables.startDate, day),
    milestones,
  };
}

export const PLAN: DocumentType<PlanContent, PlanVariables, ReturnType<typeof renderPlan>> = {
  content: PlanContent,
  variables: PlanVariables,
  render: renderPlan,
};
