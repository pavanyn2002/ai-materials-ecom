// Web's upload route answers web's own pages only (R1-52 APP-16, as Pro's APP-8). The session
// cookie is SameSite=Lax, but a sibling subdomain counts as the same site, so a write must also
// carry web's own Origin (browsers send it on every POST) and a photo's own media type, which a
// cross-site form cannot send (text/plain, form encodings) and a cross-origin script can only
// after a preflight web never grants. Server only.
import 'server-only';
import { NextResponse } from 'next/server';
import { env } from '../config';
import { PHOTO_TYPES } from './photo-upload';

export const refuse = (error: string, status: number) =>
  NextResponse.json({ error }, { status, headers: { 'cache-control': 'no-store' } });

/** The media type alone, in lower case: `image/jpeg; x=1` is `image/jpeg`. */
export const mediaType = (header: string | null): string =>
  (header ?? '').split(';', 1)[0]!.trim().toLowerCase();

/**
 * The answer to send instead of handling an upload: 403 from elsewhere, 415 not one of `types`
 * (a photo's, unless the route takes documents too).
 */
export function crossSiteRefusal(
  request: Request,
  types: readonly string[] = PHOTO_TYPES,
): NextResponse | null {
  if (request.headers.get('origin') !== new URL(env().WEB_URL).origin) {
    return refuse('forbidden', 403);
  }
  if (!types.includes(mediaType(request.headers.get('content-type')))) {
    return refuse('UNSUPPORTED_MEDIA_TYPE', 415);
  }
  return null;
}

/** For web's JSON routes (web push, docs/design/pwa.md §4): 403 from elsewhere, 415 not JSON. */
export function jsonRefusal(request: Request): NextResponse | null {
  if (request.headers.get('origin') !== new URL(env().WEB_URL).origin) {
    return refuse('forbidden', 403);
  }
  if (mediaType(request.headers.get('content-type')) !== 'application/json') {
    return refuse('UNSUPPORTED_MEDIA_TYPE', 415);
  }
  return null;
}
