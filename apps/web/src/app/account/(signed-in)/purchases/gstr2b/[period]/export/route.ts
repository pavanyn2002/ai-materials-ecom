// A period's GSTR-2B result as CSV (docs/design/gstr2b-reconciliation.md G-E1; FG-29): read through
// core-api as the customer acting for the business (its filters applied; another business's period
// is 404) and sent as a download with `nosniff`, so a browser never renders it as a page.
import { NextResponse } from 'next/server';
import { ORG_ID } from '../../../../../../../lib/account/boq-owners';
import { filtersOf, PERIOD } from '../../../../../../../lib/account/gstr2b';
import { coreApi, sessionToken } from '../../../../../../../lib/account/session';
import { boqOrgsOf } from '../../../../boqs/org';

const refused = (status: number) =>
  new NextResponse(null, { status, headers: { 'cache-control': 'no-store' } });

export async function GET(request: Request, { params }: { params: Promise<{ period: string }> }) {
  const { period } = await params;
  const search = Object.fromEntries(new URL(request.url).searchParams);
  const orgId = search['for'] ?? '';
  if (!PERIOD.test(period) || !ORG_ID.test(orgId)) return refused(404);
  const token = await sessionToken();
  if (!token) return refused(401);
  const { acting } = await boqOrgsOf(token, orgId);
  if (!acting) return refused(404);
  const filters = filtersOf(search);
  const { data, response } = await coreApi(token).GET('/v1/orgs/{orgId}/gstr2b/{period}/export', {
    params: {
      path: { orgId, period },
      query: {
        ...(filters.outcome ? { outcome: filters.outcome } : {}),
        ...(filters.supplierGstin ? { supplierGstin: filters.supplierGstin } : {}),
        ...(filters.followUp ? { followUp: filters.followUp } : {}),
      },
    },
  });
  if (!data) return refused(response.status === 403 ? 404 : response.status);
  return new NextResponse(data.csv, {
    status: 200,
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${data.filename.replace(/[^A-Za-z0-9._-]/g, '')}"`,
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, no-store',
    },
  });
}
