'use server';
// The seller's own promotions (seller-promotions.md §6): owners write a draft discount or coupon
// on their own offers, start it, pause it and end it. core-api checks the terms and that every
// offer named is the seller's; its refusals come back as codes in the URL.
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { promotionTermsFrom, runningPromotionBody } from '../../../lib/marketing';
import { errorCode, type NoticeCode } from '../../../lib/messages';
import { OFFER_ID, PROMOTION_ID, withQuery } from '../../../lib/paths';
import { coreApi, requireOwner } from '../../../lib/session';

const PAGE = '/promotions';
const back = (params: { notice?: NoticeCode; error?: string }, anchor = '', page = PAGE): never =>
  redirect(withQuery(page, params) + anchor);

const Form = z.object({
  name: z.string().trim().min(3).max(80),
  kind: z.enum(['automatic', 'coupon']),
  code: z.string().trim().toUpperCase().optional(),
  benefitKind: z.enum(['percent', 'amount']),
  percent: z.string().trim().optional(),
  cap: z.string().trim().optional(),
  amount: z.string().trim().optional(),
  minimum: z.string().trim().optional(),
  starts: z.iso.date(),
  ends: z.iso.date(),
  budget: z.string().trim().min(1),
  perCustomer: z.coerce.number().int().min(1).max(100),
  totalUses: z.string().trim().optional(),
  codePrefix: z.string().regex(/^[2-9][A-Z0-9]{3}$/),
});

export async function createPromotion(form: FormData) {
  const seller = await requireOwner(PAGE);
  const parsed = Form.safeParse(Object.fromEntries(form));
  if (!parsed.success) return back({ error: 'form' }, '#new');
  const offerIds = form.getAll('offerIds').map(String);
  if (offerIds.some((id) => !OFFER_ID.test(id))) return back({ error: 'form' }, '#new');
  const body = promotionTermsFrom(parsed.data, offerIds);
  if (!body) return back({ error: 'PROMOTION_INVALID' }, '#new');
  const { error } = await coreApi(seller.token).POST('/v1/orgs/{orgId}/promotions', {
    params: { path: { orgId: seller.org.id } },
    body,
  });
  if (error) return back({ error: errorCode(error) }, '#new');
  back({ notice: 'promotion_created' });
}

const Move = z.object({
  id: z.string().regex(PROMOTION_ID),
  move: z.enum(['activate', 'pause', 'resume', 'end']),
  version: z.coerce.number().int().min(1),
});

export async function movePromotion(form: FormData) {
  const seller = await requireOwner(PAGE);
  const parsed = Move.safeParse(Object.fromEntries(form));
  if (!parsed.success) return back({ error: 'form' });
  const { id, move, version } = parsed.data;
  const { error } = await coreApi(seller.token).POST('/v1/orgs/{orgId}/promotions/{id}/status', {
    params: { path: { orgId: seller.org.id, id } },
    body: { move, version },
  });
  if (error) return back({ error: errorCode(error) });
  back({ notice: `promotion_${move}` });
}

const Running = z.object({
  name: z.string().trim().min(3).max(80),
  ends: z.iso.date(),
  budget: z.string().trim().min(1),
});

/**
 * An owner's change to a promotion (seller-promotions.md §6, P7): a draft's whole form; a running
 * or paused one's name, last day and budget, the rest sent back as core-api has it. The version
 * the page read goes with it, so a change since is refused (`STALE`).
 */
export async function updatePromotion(form: FormData) {
  const id = String(form.get('id') ?? '');
  if (!PROMOTION_ID.test(id)) redirect(PAGE);
  const page = `${PAGE}/${id}`;
  const seller = await requireOwner(page);
  const version = Number(form.get('version'));
  if (!Number.isInteger(version) || version < 1) return back({ error: 'form' }, '', page);
  const api = coreApi(seller.token);
  const path = { orgId: seller.org.id, id };
  const current = await api.GET('/v1/orgs/{orgId}/promotions/{id}', { params: { path } });
  if (!current.data) return back({ error: errorCode(current.error) }, '', PAGE);
  let body;
  if (current.data.status === 'draft') {
    const parsed = Form.safeParse(Object.fromEntries(form));
    if (!parsed.success) return back({ error: 'form' }, '', page);
    const offerIds = form.getAll('offerIds').map(String);
    if (offerIds.some((o) => !OFFER_ID.test(o))) return back({ error: 'form' }, '', page);
    body = promotionTermsFrom(parsed.data, offerIds);
  } else {
    const parsed = Running.safeParse(Object.fromEntries(form));
    if (!parsed.success) return back({ error: 'form' }, '', page);
    body = runningPromotionBody(current.data, parsed.data);
  }
  if (!body) return back({ error: 'PROMOTION_INVALID' }, '', page);
  const { error } = await api.PUT('/v1/orgs/{orgId}/promotions/{id}', {
    params: { path },
    body: { ...body, version },
  });
  if (error) return back({ error: errorCode(error) }, '', page);
  back({ notice: 'promotion_saved' }, '', page);
}
