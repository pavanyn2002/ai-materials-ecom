'use server';
// A supplier asks that one order be left out of one performance figure
// (docs/design/supplier-statements.md S10; plan TD-18). Owners ask; core-api checks the order
// is the supplier's own and in the window, keeps one standing request per order and figure, and
// our team decides. The records themselves are never edited here.
import { redirect } from 'next/navigation';
import { errorCode, type NoticeCode } from '../../../lib/messages';
import { SELLER_ORDER_ID } from '../../../lib/orders';
import { withQuery } from '../../../lib/paths';
import { correctionReason, isMetric } from '../../../lib/performance';
import { coreApi, requireOwner } from '../../../lib/session';

export async function askCorrection(form: FormData): Promise<void> {
  const metric = form.get('metric');
  const orderId = String(form.get('orderId') ?? '');
  if (!isMetric(metric) || !SELLER_ORDER_ID.test(orderId)) redirect('/performance');
  const page = withQuery('/performance', { metric });
  const seller = await requireOwner(page);
  const back = (params: { notice?: NoticeCode; error?: string }): never =>
    redirect(`${withQuery('/performance', { metric, ...params })}#orders`);
  const reason = correctionReason(form.get('reason'));
  if (!reason) return back({ error: 'correction_reason' });
  const res = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/supplier-performance/corrections',
    { params: { path: { orgId: seller.org.id } }, body: { orderId, metric, reason } },
  );
  return res.data ? back({ notice: 'correction_asked' }) : back({ error: errorCode(res.error) });
}
