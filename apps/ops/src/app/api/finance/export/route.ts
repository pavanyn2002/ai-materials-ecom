// The accounting export (ops-finance.md §3, F3): India days in, Payments' ledger CSV out as a
// download. Ops' server calls Payments with the staff session and streams the file back, so the
// session token never reaches the browser.
import { NextResponse, type NextRequest } from 'next/server';
import { exportPeriod } from '../../../../lib/finance';
import { errorCode } from '../../../../lib/messages';
import { can, payments, staffOrNull } from '../../../../lib/server';

const NO_STORE = { 'cache-control': 'no-store' };

const back = (request: NextRequest, error: string) =>
  NextResponse.redirect(new URL(`/finance/export?error=${error}`, request.url));

export async function GET(request: NextRequest) {
  const staff = await staffOrNull();
  if (!staff) return NextResponse.redirect(new URL('/login', request.url));
  if (!can(staff, 'ledger:export')) {
    return new NextResponse('Your role cannot export the ledger.', {
      status: 403,
      headers: NO_STORE,
    });
  }
  const from = request.nextUrl.searchParams.get('from') ?? '';
  const to = request.nextUrl.searchParams.get('to') ?? '';
  const period = exportPeriod(from, to);
  if (!period) return back(request, 'period');
  const res = await payments(staff.token).GET('/v1/ledger/export', {
    params: { query: period },
    parseAs: 'stream',
  });
  if (!res.response.ok || !res.data) return back(request, errorCode(res.error));
  return new NextResponse(res.data, {
    headers: {
      ...NO_STORE,
      'content-type': 'text/csv; charset=utf-8',
      // Both days were checked as YYYY-MM-DD above, so the name is safe in the header.
      'content-disposition': `attachment; filename="ledger-${from}-to-${to}.csv"`,
    },
  });
}
