'use server';
// The seller's sponsored campaigns (sponsored-placement.md §3, §7): owners write a draft on their
// own offers with keyword and category bids, send it for review, pause, resume and end it.
// core-api checks the terms, that every offer is the seller's and the version; its refusals come
// back as codes in the URL.
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { campaignTermsFrom, draftCampaignBody, runningCampaignBody } from '../../../lib/marketing';
import { errorCode, type NoticeCode } from '../../../lib/messages';
import { CAMPAIGN_ID, OFFER_ID, withQuery } from '../../../lib/paths';
import { coreApi, requireOwner } from '../../../lib/session';

const PAGE = '/ads';
const back = (params: { notice?: NoticeCode; error?: string }, anchor = '', page = PAGE): never =>
  redirect(withQuery(page, params) + anchor);

const Form = z.object({
  name: z.string().trim().min(3).max(80),
  keywords: z.string().trim().max(1_000).optional(),
  keywordBid: z.string().trim().optional(),
  categoryId: z.string().optional(),
  categoryBid: z.string().trim().optional(),
  budget: z.string().trim().min(1),
  starts: z.iso.date(),
  ends: z.union([z.iso.date(), z.literal('')]).optional(),
});

export async function createCampaign(form: FormData) {
  const seller = await requireOwner(PAGE);
  const parsed = Form.safeParse(Object.fromEntries(form));
  if (!parsed.success) return back({ error: 'form' }, '#new');
  const offerIds = form.getAll('offerIds').map(String);
  if (offerIds.length === 0 || offerIds.some((id) => !OFFER_ID.test(id))) {
    return back({ error: 'AD_CAMPAIGN_INVALID' }, '#new');
  }
  const body = campaignTermsFrom(parsed.data, offerIds);
  if (!body) return back({ error: 'AD_CAMPAIGN_INVALID' }, '#new');
  const { error } = await coreApi(seller.token).POST('/v1/orgs/{orgId}/ads/campaigns', {
    params: { path: { orgId: seller.org.id } },
    body,
  });
  if (error) return back({ error: errorCode(error) }, '#new');
  back({ notice: 'campaign_created' });
}

const Move = z.object({
  id: z.string().regex(CAMPAIGN_ID),
  move: z.enum(['submit', 'pause', 'resume', 'end']),
  version: z.coerce.number().int().min(1),
});

export async function moveCampaign(form: FormData) {
  const seller = await requireOwner(PAGE);
  const parsed = Move.safeParse(Object.fromEntries(form));
  if (!parsed.success) return back({ error: 'form' });
  const { id, move, version } = parsed.data;
  const { error } = await coreApi(seller.token).POST('/v1/orgs/{orgId}/ads/campaigns/{id}/status', {
    params: { path: { orgId: seller.org.id, id } },
    body: { move, version },
  });
  if (error) return back({ error: errorCode(error) });
  back({ notice: `campaign_${move}` });
}

const Running = z.object({
  name: z.string().trim().min(3).max(80),
  keywordBid: z.string().trim().optional(),
  categoryBid: z.string().trim().optional(),
  budget: z.string().trim().min(1),
  starts: z.iso.date(),
  ends: z.union([z.iso.date(), z.literal('')]).optional(),
});

/**
 * An owner's change to a campaign (sponsored-placement.md §3): a draft's whole form; once sent
 * for review its offers, words and categories stay and its name, budget, bids and end change (its
 * start only while in review). The version the page read goes with it (`STALE` when changed).
 */
export async function updateCampaign(form: FormData) {
  const id = String(form.get('id') ?? '');
  if (!CAMPAIGN_ID.test(id)) redirect(PAGE);
  const page = `${PAGE}/${id}`;
  const seller = await requireOwner(page);
  const version = Number(form.get('version'));
  if (!Number.isInteger(version) || version < 1) return back({ error: 'form' }, '', page);
  const api = coreApi(seller.token);
  const path = { orgId: seller.org.id, id };
  const current = await api.GET('/v1/orgs/{orgId}/ads/campaigns/{id}', { params: { path } });
  if (!current.data) return back({ error: errorCode(current.error) });
  let body;
  if (current.data.status === 'draft') {
    const parsed = Form.safeParse(Object.fromEntries(form));
    if (!parsed.success) return back({ error: 'form' }, '', page);
    const offerIds = form.getAll('offerIds').map(String);
    if (offerIds.length === 0 || offerIds.some((o) => !OFFER_ID.test(o))) {
      return back({ error: 'AD_CAMPAIGN_INVALID' }, '', page);
    }
    body = draftCampaignBody(current.data, parsed.data, offerIds);
  } else {
    const parsed = Running.safeParse(Object.fromEntries(form));
    if (!parsed.success) return back({ error: 'form' }, '', page);
    body = runningCampaignBody(current.data, parsed.data);
  }
  if (!body) return back({ error: 'AD_CAMPAIGN_INVALID' }, '', page);
  const { error } = await api.PUT('/v1/orgs/{orgId}/ads/campaigns/{id}', {
    params: { path },
    body: { ...body, version },
  });
  if (error) return back({ error: errorCode(error) }, '', page);
  back({ notice: 'campaign_saved' }, '', page);
}
