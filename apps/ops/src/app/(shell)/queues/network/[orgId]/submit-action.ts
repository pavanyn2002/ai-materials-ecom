'use server';
// Ops submit a draft party for review on its behalf (network.md §3, §4; ops-projects-catalogue.md,
// FS-05): an anchor seller Ops onboard, or a business on the phone. `network:manage` is checked
// first; core-api checks the details are complete and verified, moves it to `in_review` and audits
// who submitted (that person may not approve it, R1-52).
import { redirect } from 'next/navigation';
import { errorCode, withQuery, type NoticeCode } from '../../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../../lib/server';

const ORG_ID = /^org_[0-9A-HJKMNP-TV-Z]{26}$/;

export async function submitParty(form: FormData) {
  const orgId = String(form.get('orgId') ?? '');
  if (!ORG_ID.test(orgId)) redirect('/queues/network');
  const go = (params: { notice?: NoticeCode; error?: string }): never =>
    redirect(`${withQuery(`/queues/network/${orgId}`, params)}#submit`);
  const staff = await requireStaff();
  if (!can(staff, 'network:manage')) return go({ error: 'network_forbidden' });
  const { error } = await coreApi(staff.token).POST('/admin/network/parties/{orgId}/submit', {
    params: { path: { orgId } },
  });
  if (error) return go({ error: errorCode(error) });
  go({ notice: 'party_submitted' });
}
