'use server';
// Promotions (promotions.md §3, §6, P7): save a draft's terms or a running promotion's open ones
// (its name, a later end, a higher budget), and move one through its states. Each checks
// promotions:manage, calls core-api as the staff member (which checks the terms and the version,
// and audits the change) and comes back with a notice or the refusal as a code.
import { redirect } from 'next/navigation';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import {
  isMove,
  isRunning,
  MOVE_NOTICE,
  parsePromotion,
  parseRunningChange,
  PROMOTION_ID,
  promotionError,
  versionOf,
} from '../../../../lib/promotions';
import { can, coreApi, requireStaff } from '../../../../lib/server';

const page = (id: string | null) => (id ? `/admin/promotions/${id}` : '/admin/promotions/new');

const back = (
  id: string | null,
  params: { notice?: NoticeCode; error?: string },
  anchor = '',
): never => redirect(`${withQuery(page(id), params)}${anchor}`);

const refused = (id: string | null, error: unknown, anchor = '') =>
  back(id, { error: promotionError(errorCode(error)) }, anchor);

/** The promotion from the form (none for a new one), and a client for a staff member who may. */
async function context(form: FormData) {
  const raw = String(form.get('promotionId') ?? '');
  if (raw && !PROMOTION_ID.test(raw)) redirect('/admin/promotions');
  const id = raw || null;
  const staff = await requireStaff();
  if (!can(staff, 'promotions:manage')) back(id, { error: 'promotions_forbidden' });
  return { id, api: coreApi(staff.token) };
}

export async function savePromotion(form: FormData) {
  const { id, api } = await context(form);
  if (!id) {
    const parsed = parsePromotion(form);
    if (!parsed.ok) return back(null, { error: parsed.error });
    const { data, error } = await api.POST('/admin/pricing/promotions', { body: parsed.value });
    if (!data) return refused(null, error);
    return back(data.id, { notice: 'promotion_created' });
  }
  const version = versionOf(form);
  if (version === null) return back(id, { error: 'form' }, '#change');
  // What may change depends on the promotion as it is now (P7), not as the page showed it; the
  // version the page showed still guards against a change made meanwhile (STALE).
  const current = await api.GET('/admin/pricing/promotions/{id}', { params: { path: { id } } });
  if (!current.data) return refused(id, current.error, '#change');
  const parsed = isRunning(current.data.status)
    ? parseRunningChange(form, current.data)
    : parsePromotion(form);
  if (!parsed.ok) return back(id, { error: parsed.error }, '#change');
  const { error } = await api.PUT('/admin/pricing/promotions/{id}', {
    params: { path: { id } },
    body: { ...parsed.value, version },
  });
  if (error) return refused(id, error, '#change');
  back(id, { notice: 'promotion_saved' });
}

export async function movePromotion(form: FormData) {
  const { id, api } = await context(form);
  const move = String(form.get('move') ?? '');
  const version = versionOf(form);
  if (!id || !isMove(move) || version === null) return back(id, { error: 'form' });
  const { error } = await api.POST('/admin/pricing/promotions/{id}/status', {
    params: { path: { id } },
    body: { move, version },
  });
  if (error) return refused(id, error);
  back(id, { notice: MOVE_NOTICE[move] });
}

/**
 * A seller's own promotion ended by Ops (seller-promotions.md S8): by its id, with a reason the
 * audit keeps. Ops cannot list, read or change a seller's promotion; ending is all they may do,
 * and an id that is not a seller's is refused as absent.
 */
export async function endSellerPromotion(form: FormData) {
  const LIST = '/admin/promotions';
  const to = (params: { notice?: NoticeCode; error?: string }): never =>
    redirect(`${withQuery(LIST, params)}#seller-promotion`);
  const staff = await requireStaff();
  if (!can(staff, 'promotions:manage')) to({ error: 'promotions_forbidden' });
  const id = String(form.get('sellerPromotionId') ?? '').trim();
  const reason = String(form.get('reason') ?? '').trim();
  if (!PROMOTION_ID.test(id) || reason.length < 3 || reason.length > 500) {
    to({ error: 'seller_promotion_form' });
  }
  const { error } = await coreApi(staff.token).POST('/admin/pricing/seller-promotions/{id}/end', {
    params: { path: { id } },
    body: { reason },
  });
  if (error) to({ error: errorCode(error) });
  to({ notice: 'seller_promotion_ended' });
}
