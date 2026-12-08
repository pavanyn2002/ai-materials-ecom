// A file through Media's short-lived link (media.md §4): proof of delivery and a claim's photos
// on a materials order. Media checks the staff member may read it (media:read).
import { NextResponse, type NextRequest } from 'next/server';
import { coreApi, staffOrNull } from '../../../lib/server';
import { ownUrl } from '../../../lib/own-url';

const MEDIA_ID = /^med_[0-9A-HJKMNP-TV-Z]{26}$/;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ mediaId: string }> },
) {
  const { mediaId } = await params;
  if (!MEDIA_ID.test(mediaId)) return new NextResponse(null, { status: 404 });
  const staff = await staffOrNull();
  if (!staff) return NextResponse.redirect(ownUrl('/login'));
  const { data } = await coreApi(staff.token).GET('/v1/media/{mediaId}', {
    params: { path: { mediaId } },
  });
  if (!data?.url) {
    return new NextResponse('This file is not available to you, or is not ready yet.', {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    });
  }
  return NextResponse.redirect(data.url);
}
