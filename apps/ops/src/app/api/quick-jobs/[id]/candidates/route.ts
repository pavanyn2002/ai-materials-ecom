// The vendors free for a quick job (quick-jobs.md §5), for the dispatch board's preview: the
// board lists many jobs, so a job's candidates load only when it is opened. Ops' server asks
// core-api as the staff member; the browser only ever talks to Ops.
import { NextResponse, type NextRequest } from 'next/server';
import { errorCode } from '../../../../../lib/messages';
import { can, coreApi, staffOrNull } from '../../../../../lib/server';

const JOB_ID = /^qjb_[0-9A-HJKMNP-TV-Z]{26}$/;
const NO_STORE = { 'cache-control': 'no-store' };

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const staff = await staffOrNull();
  if (!staff) return NextResponse.json({ error: 'UNAUTHENTICATED' }, { status: 401, headers: NO_STORE }); // prettier-ignore
  if (!can(staff, 'projects:read')) return NextResponse.json({ error: 'forbidden' }, { status: 403, headers: NO_STORE }); // prettier-ignore
  const { id } = await params;
  if (!JOB_ID.test(id)) return NextResponse.json({ error: 'form' }, { status: 404, headers: NO_STORE }); // prettier-ignore
  const res = await coreApi(staff.token).GET('/admin/quick-jobs/{id}/candidates', {
    params: { path: { id } },
  });
  if (!res.data) {
    return NextResponse.json(
      { error: errorCode(res.error) },
      { status: res.response.status, headers: NO_STORE },
    );
  }
  return NextResponse.json(res.data, { headers: NO_STORE });
}
