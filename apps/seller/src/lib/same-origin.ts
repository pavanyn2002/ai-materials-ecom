// Seller Hub's route handlers answer Seller Hub's own pages only (S7, as Pro's R1-52 APP-8). The
// session cookie is SameSite=Lax, but a sibling subdomain counts as the same site, so a write must
// also carry Seller Hub's own Origin (browsers send it on every POST) and say its body is JSON,
// which a cross-site form cannot (text/plain, form encodings) and a cross-origin script can only
// after a preflight Seller Hub never grants. Server only.
import { NextResponse } from 'next/server';
import { env } from './config';

const refuse = (error: string, status: number) =>
  NextResponse.json({ error }, { status, headers: { 'cache-control': 'no-store' } });

/** The media type alone: `application/json; charset=utf-8` is JSON. */
const mediaType = (header: string | null) => header?.split(';', 1)[0]!.trim().toLowerCase();

/** The answer to send instead of handling a write: 403 from elsewhere, 415 not JSON; else null. */
export function crossSiteRefusal(request: Request): NextResponse | null {
  if (request.headers.get('origin') !== new URL(env().SELLER_URL).origin) {
    return refuse('forbidden', 403);
  }
  if (mediaType(request.headers.get('content-type')) !== 'application/json') {
    return refuse('UNSUPPORTED_MEDIA_TYPE', 415);
  }
  return null;
}
