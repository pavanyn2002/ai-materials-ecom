// One section of the seller's GST month as CSV (owners only): supplies, the HSN summary or TCS.
import { NextResponse, type NextRequest } from 'next/server';
import { monthOf } from '../../../../lib/csv';
import { apiSeller, coreApi } from '../../../../lib/session';
import { GST_SECTIONS, gstCsv, type GstSection } from '../../../../lib/statement';

export async function GET(request: NextRequest) {
  const who = await apiSeller();
  if ('response' in who) return who.response;
  const { seller } = who;
  if (!seller.isOwner) return new NextResponse('Sign in as the owner.', { status: 403 });
  const params = request.nextUrl.searchParams;
  const month = monthOf(params.get('month'));
  const section = params.get('section') as GstSection | null;
  if (!month || !section || !GST_SECTIONS.includes(section)) {
    return new NextResponse('Ask for a month (YYYY-MM) and a section.', { status: 400 });
  }
  const { data } = await coreApi(seller.token).GET('/v1/orgs/{orgId}/network/gst-report', {
    params: { path: { orgId: seller.org.id }, query: { month } },
  });
  if (!data) return new NextResponse('GST reports are unavailable just now.', { status: 503 });
  return new NextResponse(gstCsv(data, section), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="gst-${section}-${month}.csv"`,
      'cache-control': 'no-store',
    },
  });
}
