// Approval policies in the owning modules' tests (docs/design/adaptability.md §6.2, R3-26): a
// policy that puts one named second approver after the coded one, the approval a refused
// transition opened, and that approver's yes, which carries the transition out.
import { expect } from 'vitest';
import { PRINCIPALS, type Harness } from './harness';
import { previewDrafts } from './preview-helpers';

/** The policy's approver: named by staff id, holding none of the processes' permissions. */
export const SECOND_APPROVER = 'staff-finance-approver';

const principal = (token: string) =>
  PRINCIPALS[token] as unknown as { userId: string; permissions: string[] };
const actorOf = (token: string) => ({
  id: principal(token).userId,
  permissions: principal(token).permissions as never,
});

/** Activates (two-person, CD-7) a policy for `process`: one stage, SECOND_APPROVER decides. */
export async function requireSecondApprover(h: Harness, process: string): Promise<void> {
  const draft = await h.deps.customise.create(
    {
      kind: 'approval_policy',
      key: process,
      body: {
        rules: [
          { stages: [{ approvers: { staff: [principal(SECOND_APPROVER).userId] }, slaHours: 24 }] },
        ],
      },
    },
    actorOf('staff-customise'),
  );
  // A6: an approval change is activated after its preview, the 30-day replay (R3-37).
  await previewDrafts(h, { items: [draft.id] });
  await h.deps.customise.activate(draft.id, actorOf('staff-customise-second'));
}

/** The approval a refused transition opened, from its error body (409 `APPROVAL_OPENED`). */
export function openedApproval(body: unknown): string {
  const error = (body as { error?: { code?: string; details?: { approvalId?: string } } }).error;
  expect(error?.code, JSON.stringify(body)).toBe('APPROVAL_OPENED');
  return error!.details!.approvalId!;
}

/** SECOND_APPROVER approves the approval's first step; answers the approval as it then is. */
export async function approveAsSecond(
  h: Harness,
  approvalId: string,
): Promise<{ status: string; closedReason: string | null }> {
  const headers = { authorization: `Bearer ${SECOND_APPROVER}` };
  const url = `/admin/approvals/${approvalId}`;
  const view = await h.app.inject({ method: 'GET', url, headers });
  expect(view.statusCode, view.body).toBe(200);
  const stepId = (view.json() as { steps: { id: string }[] }).steps[0]!.id;
  const decided = await h.app.inject({
    method: 'POST',
    url: `/admin/approvals/steps/${stepId}/decide`,
    headers,
    payload: { decision: 'approve' },
  });
  expect(decided.statusCode, decided.body).toBe(200);
  return decided.json() as { status: string; closedReason: string | null };
}
