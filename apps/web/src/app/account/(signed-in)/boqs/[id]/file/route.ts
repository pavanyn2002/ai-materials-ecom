// The file a BOQ was uploaded from, for its buyer (docs/design/boq.md B6; TD-02 review M4): read
// through core-api as the customer (another person's BOQ is 404, and Media lets only the owner read
// a `boq_source`), fetched by web's server from the short-lived link, and sent as a download with
// `nosniff`, so a browser never renders it as a page.
import { NextResponse } from 'next/server';
import { BOQ_ID } from '../../../../../../lib/account/boqs';
import { coreApi, sessionToken } from '../../../../../../lib/account/session';

const EXTENSION: Record<string, string> = {
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'text/csv': 'csv',
  'application/pdf': 'pdf',
};

const refused = (status: number) =>
  new NextResponse(null, { status, headers: { 'cache-control': 'no-store' } });

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!BOQ_ID.test(id)) return refused(404);
  const token = await sessionToken();
  if (!token) return refused(401);
  const api = coreApi(token);
  const boq = await api.GET('/v1/boqs/{id}', { params: { path: { id } } });
  const mediaId = boq.data?.sourceMediaId;
  if (!mediaId) return refused(404);
  const media = await api.GET('/v1/media/{mediaId}', { params: { path: { mediaId } } });
  const url = media.data?.url;
  if (!url) return refused(404);
  const file = await fetch(url, { cache: 'no-store' }).catch(() => undefined);
  if (!file?.ok || !file.body) return refused(502);
  const type = media.data!.contentType;
  return new NextResponse(file.body, {
    status: 200,
    headers: {
      'content-type': type,
      'content-disposition': `attachment; filename="boq-${id}.${EXTENSION[type] ?? 'bin'}"`,
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, no-store',
    },
  });
}
