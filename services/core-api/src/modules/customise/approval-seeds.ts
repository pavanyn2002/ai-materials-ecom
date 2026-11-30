// The approval policy seeds (docs/design/adaptability.md §6.2, C10; R3-26): one draft per
// process, equal to the shipped policy (the coded approver alone), so Ops see today's flow in the
// console and change it there. Policies are two-person: an admin activates the seeds after reading
// them; until then the shipped policy, the same, applies. A key that ever had a revision is left
// alone: admins' changes and retirements stand.
import { SHIPPED_POLICY } from './approval-policy';
import type { ApprovalProcess } from './approval-process';
import type { ItemKind } from './kinds';
import type { Customise } from './service';

/** The seeds' author: the system, with the kind's permission. */
const SEEDER = { id: 'system', permissions: ['approvals:policies:manage'] as const };

/** Drafts the seeds no revision was ever made of; answers how many. */
export async function seedApprovalPolicies(
  customise: Pick<Customise, 'history' | 'create'>,
  kind: ItemKind,
  processes: readonly ApprovalProcess[],
): Promise<number> {
  let created = 0;
  for (const process of processes) {
    if ((await customise.history(kind.kind, process.process)).length > 0) continue;
    await customise.create(
      {
        kind: kind.kind,
        key: process.process,
        body: SHIPPED_POLICY,
        note: `Seed: today’s flow, ${process.codedApprover} decides alone.`,
      },
      SEEDER,
    );
    created += 1;
  }
  return created;
}
