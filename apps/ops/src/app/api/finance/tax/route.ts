// A tax return input as CSV (ops-finance.md §3, invoices-and-tax.md §4): Ops' server reads the
// report from Payments as the staff member and converts it (lib/tax.ts); the session token never
// reaches the browser.
import { NextResponse, type NextRequest } from 'next/server';
import { isFinancialYear, isMonth, isQuarter } from '../../../../lib/finance';
import { errorCode } from '../../../../lib/messages';
import { can, payments, staffOrNull } from '../../../../lib/server';
import {
  gstr1Csv,
  gstr1FileName,
  gstr8Csv,
  gstr8FileName,
  isGstin,
  isGstr1Table,
  isStateCode,
  tdsCsv,
  tdsFileName,
} from '../../../../lib/tax';

const NO_STORE = { 'cache-control': 'no-store' };

const back = (request: NextRequest, error: string) =>
  NextResponse.redirect(new URL(`/finance/tax?error=${error}`, request.url));

const csv = (body: string, fileName: string) =>
  new NextResponse(body, {
    headers: {
      ...NO_STORE,
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${fileName}"`,
    },
  });

export async function GET(request: NextRequest) {
  const staff = await staffOrNull();
  if (!staff) return NextResponse.redirect(new URL('/login', request.url));
  if (!can(staff, 'payments:tax:read')) {
    return new NextResponse('Your role cannot read tax reports.', {
      status: 403,
      headers: NO_STORE,
    });
  }
  const params = request.nextUrl.searchParams;
  const api = payments(staff.token);
  if (params.get('report') === 'gstr8') {
    const month = params.get('month') ?? '';
    if (!isMonth(month)) return back(request, 'month');
    // One state's return when asked (cities.md C6).
    const state = params.get('state');
    const res = await api.GET('/v1/tax/gstr8', {
      params: { query: { month, ...(isStateCode(state) ? { state } : {}) } },
    });
    if (!res.data) return back(request, errorCode(res.error));
    return csv(gstr8Csv(res.data), gstr8FileName(month, isStateCode(state) ? state : null));
  }
  // FG-05 (gst-documents.md §5): one table of the platform's GSTR-1 input, one registration or all.
  if (params.get('report') === 'gstr1') {
    const month = params.get('month') ?? '';
    const table = params.get('table');
    if (!isMonth(month)) return back(request, 'month');
    if (!isGstr1Table(table)) return back(request, 'form');
    const gstin = params.get('gstin');
    const res = await api.GET('/v1/tax/gstr1', {
      params: { query: { month, ...(isGstin(gstin) ? { gstin } : {}) } },
    });
    if (!res.data) return back(request, errorCode(res.error));
    return csv(
      gstr1Csv(res.data, table),
      gstr1FileName(month, table, isGstin(gstin) ? gstin : null),
    );
  }
  if (params.get('report') === 'tds') {
    const fy = params.get('fy') ?? '';
    const quarter = params.get('quarter') ?? '';
    if (!isFinancialYear(fy) || !isQuarter(quarter)) return back(request, 'quarter');
    const res = await api.GET('/v1/tax/tds-194o', {
      params: { query: { fy, quarter: Number(quarter) } },
    });
    if (!res.data) return back(request, errorCode(res.error));
    return csv(tdsCsv(res.data), tdsFileName(fy, Number(quarter)));
  }
  return back(request, 'form');
}
