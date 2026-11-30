// The Tally import file for a period (docs/design/seller-api.md §6.1): owners only, served as a
// download of the XML core-api builds.
import { NextResponse, type NextRequest } from 'next/server';
import { EXPORT_PARTS } from '../../../../../lib/integrations';
import { apiSeller, coreApi } from '../../../../../lib/session';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(request: NextRequest) {
  const who = await apiSeller();
  if ('response' in who) return who.response;
  const { seller } = who;
  if (!seller.isOwner) return new NextResponse('Sign in as the owner.', { status: 403 });
  const params = request.nextUrl.searchParams;
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const include = params
    .getAll('include')
    .filter((p) => (EXPORT_PARTS as readonly string[]).includes(p));
  if (!DAY.test(from) || !DAY.test(to) || include.length === 0) {
    return new NextResponse('Ask for a period (from and to) and at least one part.', {
      status: 400,
    });
  }
  const res = await coreApi(seller.token).GET('/v1/orgs/{orgId}/tally/export', {
    params: { path: { orgId: seller.org.id }, query: { from, to, include: include.join(',') } },
  });
  if (!res.data) {
    const message = (res.error as { error?: { message?: string } } | undefined)?.error?.message;
    const status = res.response.status >= 400 && res.response.status < 500 ? 422 : 503;
    return new NextResponse(message ?? 'The Tally export is unavailable just now.', { status });
  }
  return new NextResponse(res.data.xml, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'content-disposition': `attachment; filename="${res.data.fileName.replace(/[^\w.-]/g, '')}"`,
      'cache-control': 'no-store',
    },
  });
}
