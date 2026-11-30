'use server';
// Ops' decision on a seller's brand letter (buyer-extras.md DL9; FG-13): verify or reject a
// pending letter, or revoke a verified one, with a note the seller sees. Checks the staff member
// may manage the network and calls core-api as them, which checks the state and audits it.
import { redirect } from 'next/navigation';
import { letterDecisionFrom } from '../../../../../lib/buyer-extras';
import { errorCode, withQuery } from '../../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../../lib/server';

const QUEUE = '/queues/network/brand-letters';

const back = (params: { notice?: string; error?: string; status?: string }): never =>
  redirect(withQuery(QUEUE, params));

export async function decideLetter(form: FormData) {
  const status = String(form.get('status') ?? '') || undefined;
  const read = letterDecisionFrom(form);
  if (!read.ok) return back({ error: read.error, status });
  const staff = await requireStaff();
  if (!can(staff, 'network:manage')) return back({ error: 'network_forbidden', status });
  const { error } = await coreApi(staff.token).POST(
    '/admin/network/brand-letters/{letterId}/decision',
    {
      params: { path: { letterId: read.letterId } },
      body: { decision: read.decision, note: read.note },
    },
  );
  if (error) back({ error: errorCode(error), status });
  back({ notice: `letter_${read.decision}`, status });
}
