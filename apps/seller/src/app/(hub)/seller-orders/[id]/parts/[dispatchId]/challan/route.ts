// A part's delivery challan, to print and send with the goods (docs/design/own-delivery.md C4,
// FG-14): issued on its first print with the shop's next number, the same after. The page is the
// document kind's own (its values escaped by the template), served with a policy that runs no
// script and loads nothing.
import { NextResponse } from 'next/server';
import { DISPATCH_ID } from '../../../../../../../lib/receiving';
import { SELLER_ORDER_ID } from '../../../../../../../lib/orders';
import { apiSeller, coreApi } from '../../../../../../../lib/session';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; dispatchId: string }> },
) {
  const { id, dispatchId } = await params;
  if (!SELLER_ORDER_ID.test(id) || !DISPATCH_ID.test(dispatchId)) {
    return new NextResponse('No such part.', { status: 404 });
  }
  const who = await apiSeller();
  if ('response' in who) return who.response;
  const { seller } = who;
  const { data, response } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/seller-orders/{id}/parts/{dispatchId}/challan',
    { params: { path: { orgId: seller.org.id, id, dispatchId } } },
  );
  if (!data) {
    const status = [403, 404, 409].includes(response.status) ? response.status : 503;
    return new NextResponse(
      status === 503 ? 'The challan is unavailable just now.' : 'This part has no challan for you.',
      { status },
    );
  }
  return new NextResponse(data.html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    },
  });
}
