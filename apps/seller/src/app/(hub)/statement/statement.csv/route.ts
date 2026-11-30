// The month's account statement as CSV for the supplier's accountant (owners only;
// supplier-statements.md S3).
import { NextResponse, type NextRequest } from 'next/server';
import { accountStatementCsv } from '../../../../lib/account-statement';
import { monthOf } from '../../../../lib/csv';
import { apiSeller, coreApi } from '../../../../lib/session';

export async function GET(request: NextRequest) {
  const who = await apiSeller();
  if ('response' in who) return who.response;
  const { seller } = who;
  if (!seller.isOwner) return new NextResponse('Sign in as the owner.', { status: 403 });
  const month = monthOf(request.nextUrl.searchParams.get('month'));
  if (!month) return new NextResponse('A month is YYYY-MM.', { status: 400 });
  const { data } = await coreApi(seller.token).GET('/v1/orgs/{orgId}/supplier-account/statement', {
    params: { path: { orgId: seller.org.id }, query: { month } },
  });
  if (!data) return new NextResponse('Statements are unavailable just now.', { status: 503 });
  return new NextResponse(accountStatementCsv(data), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="statement-${month}.csv"`,
      'cache-control': 'no-store',
    },
  });
}
