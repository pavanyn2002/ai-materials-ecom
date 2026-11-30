'use server';
// Ops' decision on a brand claim (supply-chain.md S1): verify or reject a pending claim, or revoke
// a verified brand. Checks the staff member may manage the network and calls core-api as them,
// which checks the state, records who acted and audits it.
import { redirect } from 'next/navigation';
import { errorCode, withQuery } from '../../../../../lib/messages';
import { noteOf } from '../../../../../lib/network';
import { can, coreApi, requireStaff } from '../../../../../lib/server';

const BRAND_ID = /^brn_[0-9A-HJKMNP-TV-Z]{26}$/;
const DECISIONS = ['approve', 'reject', 'revoke'] as const;
const QUEUE = '/queues/network/brands';

const back = (params: { notice?: string; error?: string }): never =>
  redirect(withQuery(QUEUE, params));

export async function decideBrand(form: FormData) {
  const brandId = String(form.get('brandId') ?? '');
  const decision = String(form.get('decision') ?? '') as (typeof DECISIONS)[number];
  if (!BRAND_ID.test(brandId) || !DECISIONS.includes(decision)) return back({ error: 'form' });
  const staff = await requireStaff();
  if (!can(staff, 'network:manage')) return back({ error: 'network_forbidden' });
  const note = noteOf(String(form.get('note') ?? ''), 1000);
  if (!note) return back({ error: 'decision_note' });
  const { error } = await coreApi(staff.token).POST('/admin/network/brands/{brandId}/decision', {
    params: { path: { brandId } },
    body: { decision, note },
  });
  if (error) back({ error: errorCode(error) });
  back({ notice: `brand_${decision}` });
}
