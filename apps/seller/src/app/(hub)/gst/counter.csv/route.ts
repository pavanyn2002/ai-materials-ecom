// One section of the counter's GST month as CSV (owners only; seller-pos.md §4.3).
import { NextResponse, type NextRequest } from 'next/server';
import { monthOf } from '../../../../lib/csv';
import { POS_GST_SECTIONS, posGstCsv, type PosGstSection } from '../../../../lib/pos-report';
import { apiSeller, coreApi } from '../../../../lib/session';

export async function GET(request: NextRequest) {
  const who = await apiSeller();
  if ('response' in who) return who.response;
  const { seller } = who;
  if (!seller.isOwner) return new NextResponse('Sign in as the owner.', { status: 403 });
  const params = request.nextUrl.searchParams;
  const month = monthOf(params.get('month'));
  const section = params.get('section') as PosGstSection | null;
  if (!month || !section || !POS_GST_SECTIONS.includes(section)) {
    return new NextResponse('Ask for a month (YYYY-MM) and a section.', { status: 400 });
  }
  const { data } = await coreApi(seller.token).GET('/v1/orgs/{orgId}/pos/gst-report', {
    params: { path: { orgId: seller.org.id }, query: { month } },
  });
  if (!data) return new NextResponse('GST reports are unavailable just now.', { status: 503 });
  return new NextResponse(posGstCsv(data, section), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="counter-gst-${section}-${month}.csv"`,
      'cache-control': 'no-store',
    },
  });
}
