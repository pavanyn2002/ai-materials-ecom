// The approval policy editor with the processes to choose from and the permissions an approver may
// name (adaptability.md §6.2; R3-27): the processes from core-api, the permissions from the kind's
// published schema. A process with a policy in force is offered too: saving drafts its next
// revision, as its history page does.
import 'server-only';
import { permissionsFromSchema } from '../../../../../lib/approval-policy';
import type { ItemKind } from '../../../../../lib/customise';
import type { Staff } from '../../../../../lib/server';
import { approvalProcesses } from '../../approvals/data';
import { ApprovalPolicyForm } from './form';

export async function ApprovalPolicyDraft({
  kind,
  staff,
  itemKey,
  body,
}: {
  kind: ItemKind;
  staff: Staff;
  itemKey?: string | undefined;
  body?: unknown;
}) {
  const processes = await approvalProcesses(staff);
  return (
    <ApprovalPolicyForm
      kind={kind}
      itemKey={itemKey}
      body={body}
      processes={processes.map((p) => ({
        process: p.process,
        label:
          itemKey || p.policyRevision === null
            ? p.label
            : `${p.label} (revision ${p.policyRevision} in force)`,
        help: p.help,
        transition: p.transition,
        codedApprover: p.codedApprover,
        floors: p.floors,
        facts: p.facts,
      }))}
      permissions={permissionsFromSchema(kind.schema)}
    />
  );
}
