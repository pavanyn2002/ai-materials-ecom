'use server';
// Bids on RFQs (rfqs.md R3, R4): the owner bids with its own offers, line by line, or replaces its
// bid, and may withdraw it while the RFQ takes bids. Bids set prices, so owners only (Q4).
import { redirect } from 'next/navigation';
import { errorCode, type NoticeCode } from '../../../lib/messages';
import { RFQ_ID, withQuery } from '../../../lib/paths';
import { bidBody, bidRefusal, type BidRefusal } from '../../../lib/rfqs';
import { coreApi, requireOwner } from '../../../lib/session';

const back = (page: string, params: { notice?: NoticeCode } | BidRefusal): never =>
  redirect(withQuery(page, { ...params }));

/** The RFQ's page, from the form's hidden id; a forged id goes back to the inbox. */
function pageOf(form: FormData): { id: string; page: string } {
  const id = String(form.get('rfqId') ?? '');
  if (!RFQ_ID.test(id)) back('/rfqs', { error: 'form' });
  return { id, page: `/rfqs/${id}` };
}

export async function submitBid(form: FormData) {
  const { id, page } = pageOf(form);
  const seller = await requireOwner(page);
  const fields = Object.fromEntries(
    [...form.entries()].filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
  const read = bidBody(fields, new Date());
  if (!('body' in read)) return back(page, read);
  const { error } = await coreApi(seller.token).PUT('/v1/orgs/{orgId}/rfqs/{id}/bid', {
    params: { path: { orgId: seller.org.id, id } },
    body: read.body,
  });
  if (error) back(page, bidRefusal(error));
  back(page, { notice: 'bid_sent' });
}

export async function withdrawBid(form: FormData) {
  const { id, page } = pageOf(form);
  const seller = await requireOwner(page);
  const { error } = await coreApi(seller.token).POST('/v1/orgs/{orgId}/rfqs/{id}/bid/withdraw', {
    params: { path: { orgId: seller.org.id, id } },
  });
  if (error) {
    const code = errorCode(error);
    back(page, { error: code === 'NOT_FOUND' ? 'rfq_gone' : code });
  }
  back(page, { notice: 'bid_withdrawn' });
}
