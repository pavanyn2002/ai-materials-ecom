'use server';
// Steps on a takedown order (intermediary-takedowns.md §4): remove one piece of content, add more,
// record the reply. core-api checks the permission and the state again and audits each step.
import { redirect } from 'next/navigation';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { parseTargets, TAKEDOWN_ID, TARGET_ID } from '../../../../lib/takedowns';

const back = (id: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(`/takedowns/${id}`, params));

async function manager(id: string) {
  if (!TAKEDOWN_ID.test(id)) redirect('/takedowns');
  const staff = await requireStaff();
  if (!can(staff, 'takedowns:manage')) back(id, { error: 'forbidden' });
  return coreApi(staff.token);
}

export async function removeTarget(form: FormData) {
  const id = String(form.get('orderId') ?? '').trim();
  const targetId = String(form.get('targetId') ?? '').trim();
  const api = await manager(id);
  if (!TARGET_ID.test(targetId)) back(id, { error: 'NOT_FOUND' });
  const { error } = await api.POST('/admin/takedowns/{id}/targets/{targetId}/remove', {
    params: { path: { id, targetId } },
  });
  if (error) back(id, { error: errorCode(error) });
  back(id, { notice: 'takedown_target_removed' });
}

export async function addTargets(form: FormData) {
  const id = String(form.get('orderId') ?? '').trim();
  const api = await manager(id);
  const targets = parseTargets(String(form.get('targets') ?? ''));
  if (!targets.ok) return back(id, { error: targets.error });
  const { error } = await api.POST('/admin/takedowns/{id}/targets', {
    params: { path: { id } },
    body: { targets: targets.value },
  });
  if (error) back(id, { error: errorCode(error) });
  back(id, { notice: 'takedown_targets_added' });
}

export async function replyToTakedown(form: FormData) {
  const id = String(form.get('orderId') ?? '').trim();
  const api = await manager(id);
  const outcome = String(form.get('outcome') ?? '');
  const reply = String(form.get('reply') ?? '').trim();
  if (outcome !== 'complied' && outcome !== 'declined')
    return back(id, { error: 'takedown_reply' });
  if (reply.length < 10 || reply.length > 4000) back(id, { error: 'takedown_reply' });
  const { error } = await api.POST('/admin/takedowns/{id}/reply', {
    params: { path: { id } },
    body: { outcome, reply },
  });
  if (error) back(id, { error: errorCode(error) });
  back(id, { notice: 'takedown_replied' });
}
