'use server';
// A seller's price ladder (docs/design/price-levels.md L1, §6; TD-28): set whole with the
// version it was read at, or deleted. Owners only (they manage offers); core-api refuses a product or
// brand the seller has no offer of, and a change made meanwhile (PRICE_LEVEL_CHANGED).
import { redirect } from 'next/navigation';
import { errorCode, type NoticeCode } from '../../../lib/messages';
import { withQuery } from '../../../lib/paths';
import { slabsFrom, targetFrom, versionFrom } from '../../../lib/price-levels';
import { coreApi, requireOwner } from '../../../lib/session';

const PAGE = '/price-levels';
const LADDER_ID = /^plv_[0-9A-HJKMNP-TV-Z]{26}$/;

const back = (params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(PAGE, params));

export async function saveLadder(form: FormData) {
  const seller = await requireOwner(PAGE);
  const target = targetFrom(form.get('target'));
  const version = versionFrom(form.get('version'));
  if (!target || version === null) return back({ error: 'form' });
  const slabs = slabsFrom(form.get('slabs'));
  if (!slabs) return back({ error: 'slabs_invalid' });
  const res = await coreApi(seller.token).PUT('/v1/orgs/{orgId}/price-levels', {
    params: { path: { orgId: seller.org.id } },
    body: { ...target, slabs, version },
  });
  if (res.error) back({ error: errorCode(res.error) });
  back({ notice: 'price_level_saved' });
}

export async function deleteLadder(form: FormData) {
  const seller = await requireOwner(PAGE);
  const ladderId = String(form.get('ladderId') ?? '');
  const version = versionFrom(form.get('version'));
  if (!LADDER_ID.test(ladderId) || !version) return back({ error: 'form' });
  const res = await coreApi(seller.token).DELETE('/v1/orgs/{orgId}/price-levels/{ladderId}', {
    params: { path: { orgId: seller.org.id, ladderId }, query: { version } },
  });
  if (res.error) back({ error: errorCode(res.error) });
  back({ notice: 'price_level_deleted' });
}
