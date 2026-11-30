'use server';
// Saving the referral programme (growth.md §2, G6): a new version of what referrals and trade
// points give, made from the version the page showed. Checks growth:manage and the form here;
// core-api checks both again, refuses a version someone saved since (STALE) and audits the change.
import { redirect } from 'next/navigation';
import { parseProgramme, programmeError, programmeVersionOf } from '../../../../../lib/growth';
import { errorCode, withQuery, type NoticeCode } from '../../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../../lib/server';

const back = (params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery('/admin/referrals/programme', params));

export async function saveProgramme(form: FormData) {
  const staff = await requireStaff();
  if (!can(staff, 'growth:manage')) back({ error: 'growth_forbidden' });
  const version = programmeVersionOf(form);
  if (version === null) return back({ error: 'form' });
  const parsed = parseProgramme(form);
  if (!parsed.ok) return back({ error: parsed.error });
  const { error } = await coreApi(staff.token).PUT('/admin/growth/settings', {
    body: { ...parsed.value, version },
  });
  if (error) return back({ error: programmeError(errorCode(error)) });
  back({ notice: 'programme_saved' });
}
