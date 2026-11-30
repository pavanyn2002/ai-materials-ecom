// Approvals' reads in Ops (adaptability.md §6.2, R3-27): the viewer's open steps, their own
// requests and delegations, the processes (Customise readers), and staff names for admins, who
// may read the staff list; everyone else sees ids. Reads never throw: an outage comes back as an
// error code the page puts in words.
import 'server-only';
import { cache } from 'react';
import type { ApprovalOut, DelegationOut, ProcessOut } from '../../../../lib/approvals';
import { can, coreApi, type Staff } from '../../../../lib/server';
import { attempt } from '../data';

const unavailable = (error: string | undefined) =>
  error === 'settings_unavailable' ? 'approvals_unavailable' : error;

/** The open steps the viewer may decide now, themselves or for someone. */
export const myQueue = cache(async (token: string) => {
  const r = await attempt(() => coreApi(token).GET('/admin/approvals/steps/mine'));
  return { approvals: (r.data?.approvals ?? []) as ApprovalOut[], error: unavailable(r.error) };
});

/** The viewer's own requests: open, and closed in the last 30 days. */
export const myRequests = cache(async (token: string) => {
  const r = await attempt(() => coreApi(token).GET('/admin/approvals/requests/mine'));
  return { approvals: (r.data?.approvals ?? []) as ApprovalOut[], error: unavailable(r.error) };
});

/** The viewer's delegations, given and received, not ended. */
export const myDelegations = cache(async (token: string) => {
  const r = await attempt(() => coreApi(token).GET('/admin/approvals/delegations'));
  return {
    delegations: (r.data?.delegations ?? []) as DelegationOut[],
    error: unavailable(r.error),
  };
});

/** The approval processes and the policy in force for each; empty without customise:read. */
export const approvalProcesses = cache(async (staff: Staff): Promise<ProcessOut[]> => {
  if (!can(staff, 'customise:read')) return [];
  const r = await attempt(() => coreApi(staff.token).GET('/admin/approvals/processes'));
  return (r.data?.processes ?? []) as ProcessOut[];
});

/** Staff names by user id (admins); kept in lib so the audit log names people too. */
export { staffNames } from '../../../../lib/staff-names';
