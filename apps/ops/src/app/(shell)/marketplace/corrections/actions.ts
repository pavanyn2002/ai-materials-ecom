'use server';
// Ops decide a supplier's performance correction (docs/design/supplier-statements.md S10;
// plan TD-18): accepted, the order is left out of that figure; rejected, it still counts.
// Checks the staff member's permission, calls core-api as them (which decides once and audits it)
// and comes back to the list with a notice or the refusal as a code.
import { redirect } from 'next/navigation';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { readDecision } from '../../../../lib/supplier-performance';

const PAGE = '/marketplace/corrections';

const back = (params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(PAGE, params));

export async function decideCorrection(form: FormData) {
  const input = readDecision(form);
  if (!input) return back({ error: 'form' });
  const staff = await requireStaff();
  if (!can(staff, 'commerce:manage')) return back({ error: 'forbidden' });
  const { error } = await coreApi(staff.token).POST(
    '/admin/performance-corrections/{id}/decision',
    { params: { path: { id: input.id } }, body: { decision: input.decision, note: input.note } },
  );
  if (error) return back({ error: errorCode(error) });
  return back({ notice: 'correction_decided' });
}
