'use server';
// Sponsored campaigns as Ops run them (sponsored-placement.md §3, §7): approve or reject one
// waiting for review, suspend a running one at once with a reason, reinstate it, or end it. Each
// checks ads:manage, calls core-api as the staff member (which checks the move and the version,
// and audits it) and comes back with a notice or the refusal as a code.
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';

const PAGE = '/admin/ads';
const CAMPAIGN_ID = /^adc_[0-9A-HJKMNP-TV-Z]{26}$/;

const back = (params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(PAGE, params));

const Move = z.object({
  id: z.string().regex(CAMPAIGN_ID),
  move: z.enum(['approve', 'reject', 'suspend', 'reinstate', 'end']),
  note: z.string().trim().max(500).optional(),
  version: z.coerce.number().int().min(1),
});

export async function moveCampaign(form: FormData) {
  const staff = await requireStaff();
  if (!can(staff, 'ads:manage')) return back({ error: 'ads_forbidden' });
  const parsed = Move.safeParse(Object.fromEntries(form));
  if (!parsed.success) return back({ error: 'form' });
  const { id, move, version } = parsed.data;
  const note = parsed.data.note || null;
  const api = coreApi(staff.token);
  const { error } =
    move === 'approve' || move === 'reject'
      ? await api.POST('/admin/ads/campaigns/{id}/review', {
          params: { path: { id } },
          body: { decision: move, note, version },
        })
      : await api.POST('/admin/ads/campaigns/{id}/status', {
          params: { path: { id } },
          body: { move, reason: note, version },
        });
  if (error) return back({ error: errorCode(error) });
  back({ notice: `ad_campaign_${move}` });
}

const VoidDay = z.object({
  id: z.string().regex(CAMPAIGN_ID),
  day: z.iso.date(),
  reason: z.string().trim().min(3).max(500),
});

/**
 * A disputed day's clicks voided (sponsored-placement.md §7): its counted clicks no longer charged
 * and off the month's invoice. Needs ads:manage; core-api audits it with the reason.
 */
export async function voidCampaignDay(form: FormData) {
  const staff = await requireStaff();
  if (!can(staff, 'ads:manage')) return back({ error: 'ads_forbidden' });
  const parsed = VoidDay.safeParse(Object.fromEntries(form));
  if (!parsed.success) return back({ error: 'ad_void_form' });
  const { id, day, reason } = parsed.data;
  const { error } = await coreApi(staff.token).POST('/admin/ads/campaigns/{id}/days/{day}/void', {
    params: { path: { id, day } },
    body: { reason },
  });
  if (error) return back({ error: errorCode(error) });
  back({ notice: 'ad_day_voided' });
}

/**
 * The month's ad invoices issued now rather than by the monthly job (sponsored-placement.md §7):
 * the same work, so a repeat issues nothing twice. Needs ads:invoices:issue (Finance).
 */
export async function issueAdStatements() {
  const staff = await requireStaff();
  if (!can(staff, 'ads:invoices:issue')) return back({ error: 'ads_invoices_forbidden' });
  const { data, error } = await coreApi(staff.token).POST('/admin/ads/statements/issue');
  if (error || !data) return back({ error: errorCode(error) });
  back({ notice: data.pending > 0 ? 'ad_statements_pending' : 'ad_statements_issued' });
}
