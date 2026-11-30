// Seller Hub's photo upload route answers Seller Hub's own pages only (S7, as web's R1-52 APP-16).
// The JSON routes use same-origin.ts; a photo's body is the photo itself, so this variant asks for
// Seller Hub's own Origin (browsers send it on every POST) and a photo's own media type, which a
// cross-site form cannot send (text/plain, form encodings) and a cross-origin script can only
// after a preflight Seller Hub never grants. Server only.
import { NextResponse } from 'next/server';
import { env } from './config';
import { PHOTO_TYPES } from './photo-upload';

export const refuse = (error: string, status: number) =>
  NextResponse.json({ error }, { status, headers: { 'cache-control': 'no-store' } });

/** The media type alone, in lower case: `image/jpeg; x=1` is `image/jpeg`. */
export const mediaType = (header: string | null): string =>
  (header ?? '').split(';', 1)[0]!.trim().toLowerCase();

/**
 * The answer to send instead of handling an upload: 403 from elsewhere, 415 not a photo (or not of
 * the `types` the upload's purpose takes: a brochure's PDF, listing-extraction.md §2).
 */
export function photoRefusal(
  request: Request,
  types: readonly string[] = PHOTO_TYPES,
): NextResponse | null {
  if (request.headers.get('origin') !== new URL(env().SELLER_URL).origin) {
    return refuse('forbidden', 403);
  }
  if (!types.includes(mediaType(request.headers.get('content-type')))) {
    return refuse('UNSUPPORTED_MEDIA_TYPE', 415);
  }
  return null;
}
