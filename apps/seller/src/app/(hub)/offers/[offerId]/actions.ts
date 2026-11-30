'use server';
// One offer saved whole (offers.md §4, PUT …/offers): the owner's price, MRP, unit, stock, limits
// and status for a variant at one of its pickup addresses (Q4).
import { redirect } from 'next/navigation';
import { hubSettings, offers } from '../../../../lib/api';
import { errorCode } from '../../../../lib/messages';
import { offerBody } from '../../../../lib/offers';
import { sampleBody } from '../../../../lib/samples';
import { OFFER_ID, withQuery } from '../../../../lib/paths';
import { coreApi, requireOwner } from '../../../../lib/session';

const FIELDS = [
  'price',
  'mrp',
  'unit',
  'stock',
  'leadDays',
  'minQuantity',
  'maxQuantity',
  'lowStockAt',
  'status',
  // offers.md §3.1: what the form showed (an echoed count is not a count).
  'stockShown',
  'shownAt',
] as const;

/** samples.md S1: the offer's samples, their price, stock and promise (PUT …/offers/:id/sample). */
export async function saveSample(form: FormData) {
  const offerId = String(form.get('offerId') ?? '');
  if (!OFFER_ID.test(offerId)) redirect('/offers');
  const page = `/offers/${offerId}`;
  const seller = await requireOwner(page);
  const fields = Object.fromEntries(
    ['samplePrice', 'sampleStock', 'sampleNextDay', 'sampleActive'].map((name) => [
      name,
      String(form.get(name) ?? ''),
    ]),
  );
  const read = sampleBody(fields, (await hubSettings()).sampleMaxPaise);
  if ('error' in read) redirect(withQuery(page, { error: read.error }) + '#samples');
  const { data, error } = await coreApi(seller.token).PUT(
    '/v1/orgs/{orgId}/offers/{offerId}/sample',
    { params: { path: { orgId: seller.org.id, offerId } }, body: read.body },
  );
  if (!data) redirect(withQuery(page, { error: errorCode(error) }) + '#samples');
  redirect(withQuery(page, { notice: 'sample_saved' }) + '#samples');
}

export async function saveOffer(form: FormData) {
  const offerId = String(form.get('offerId') ?? '');
  if (!OFFER_ID.test(offerId)) redirect('/offers');
  const page = `/offers/${offerId}`;
  const seller = await requireOwner(page);
  // The seller's own offer, at one of its locations (city-wide rows are Ops' price lists).
  const offer = (await offers(seller)).find((o) => o.id === offerId);
  if (!offer?.locationId) redirect(withQuery(page, { error: 'NOT_FOUND' }));
  const fields = Object.fromEntries(FIELDS.map((name) => [name, String(form.get(name) ?? '')]));
  const read = offerBody({ variantId: offer.variantId, locationId: offer.locationId }, fields);
  if ('error' in read) redirect(withQuery(page, { error: read.error }) + '#edit');
  const { data, error } = await coreApi(seller.token).PUT('/v1/orgs/{orgId}/offers', {
    params: { path: { orgId: seller.org.id } },
    body: read.body,
  });
  if (!data) redirect(withQuery(page, { error: errorCode(error) }) + '#edit');
  // offers.md §3.1: a count typed before a later sale or count was kept out.
  if (data.stale.length > 0) redirect(withQuery(page, { notice: 'offer_stock_stale' }));
  redirect(
    withQuery(page, { notice: data.outcome === 'unchanged' ? 'offer_unchanged' : 'offer_saved' }),
  );
}
