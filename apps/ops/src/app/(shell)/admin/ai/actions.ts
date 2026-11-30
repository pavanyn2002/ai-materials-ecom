'use server';
// Switching an AI purpose on or off and setting its daily quota (docs/design/ai-gateway.md §4).
// Checked here first; core-api checks ai:manage again, refuses a stale version and audits.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { errorCode, withQuery } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';

const PAGE = '/admin/ai';
const PURPOSE = /^[a-z][a-z0-9_]{2,47}$/;
const QUOTA = /^\d{1,6}$/;

export async function updatePurpose(form: FormData) {
  const staff = await requireStaff();
  const purpose = String(form.get('purpose') ?? '');
  const anchor = `#${purpose}`;
  if (!can(staff, 'ai:manage')) redirect(`${withQuery(PAGE, { error: 'ai_forbidden' })}${anchor}`);
  const quota = String(form.get('dailyQuota') ?? '').trim();
  const version = String(form.get('version') ?? '');
  if (!PURPOSE.test(purpose) || !QUOTA.test(quota) || Number(quota) > 100_000) {
    redirect(`${withQuery(PAGE, { error: 'ai_quota' })}${anchor}`);
  }
  const { error } = await coreApi(staff.token).PUT('/admin/ai/purposes/{purpose}', {
    params: { path: { purpose } },
    body: {
      enabled: form.get('enabled') === 'on',
      dailyQuota: Number(quota),
      ...(/^\d+$/.test(version) ? { version: Number(version) } : {}),
    },
  });
  if (error) redirect(`${withQuery(PAGE, { error: errorCode(error) })}${anchor}`);
  revalidatePath(PAGE);
  redirect(`${withQuery(PAGE, { notice: 'ai_updated' })}${anchor}`);
}
