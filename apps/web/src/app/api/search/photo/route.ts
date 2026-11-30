// Search by photo (docs/design/visual-search.md §4, V1): the page posts the visitor's photo here,
// its own type as the body, the filters in the URL. Web's CSP keeps the browser on its own origin,
// so web's server reads exactly the stated bytes, passes them to Search and zeroes them: nothing
// is written anywhere. No sign-in; Search limits each visitor (30 a minute) by their address.
import { NextResponse } from 'next/server';
import { crossSiteRefusal, mediaType, refuse } from '../../../../lib/account/same-origin';
import { readExactly, UploadFailed } from '../../../../lib/account/uploads';
import { env } from '../../../../lib/config';
import { forwardedFor } from '../../../../lib/forwarded';
import {
  MAX_PHOTO_SEARCH_BYTES,
  PHOTO_SEARCH_TYPES,
  photoRequest,
  searchOf,
} from '../../../../lib/storefront/photo-search';
import { forwardPhoto } from '../../../../lib/storefront/photo-search-server';

export async function POST(request: Request) {
  // Another site's page (403), or a body that is not a photo (415), before anything is read.
  const refused = crossSiteRefusal(request);
  if (refused) return refused;
  const type = mediaType(request.headers.get('content-type'));
  if (!PHOTO_SEARCH_TYPES.includes(type)) return refuse('UNSUPPORTED_MEDIA_TYPE', 415);
  const declared = request.headers.get('content-length');
  const size = Number(declared);
  if (declared === null || !Number.isSafeInteger(size)) return refuse('LENGTH_REQUIRED', 411);
  if (size < 1 || size > MAX_PHOTO_SEARCH_BYTES) return refuse('PHOTO_TOO_LARGE', 413);

  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = await readExactly(request.body, size);
  } catch (error) {
    if (error instanceof UploadFailed) return refuse(error.code, error.status);
    throw error;
  }
  try {
    const filters = photoRequest(searchOf(new URL(request.url).searchParams));
    const answer = await forwardPhoto(env().SEARCH_URL, { bytes, type }, filters, {
      forwardedFor: await forwardedFor(),
    });
    return NextResponse.json(answer.body, {
      status: answer.status,
      headers: { 'cache-control': 'no-store' },
    });
  } finally {
    // V1: the photo's bytes do not outlive the request.
    bytes.fill(0);
  }
}
