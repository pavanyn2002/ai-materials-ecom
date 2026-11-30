// One photo of the signed-in customer, for a damage claim or a review (media.md §4; R1-52
// APP-16). The browser posts the photo itself here, one at a time; web's server asks core-api for
// a presigned PUT as the customer, sends the bytes and completes the upload, as Ops' route does:
// web's CSP keeps the browser on its own origin (connect-src 'self'), so no bucket origin is
// opened to it. Returns the media id the form then submits, so server actions never carry photos.
// `?purpose=room_photo` uploads the customer's own room photo for the visualiser instead
// (own-photo-visualiser.md R1): private to them, deleted after 30 days unless saved.
import { NextResponse } from 'next/server';
import { MAX_PHOTO_BYTES } from '../../../lib/account/photo-upload';
import { crossSiteRefusal, mediaType, refuse } from '../../../lib/account/same-origin';
import { coreApi, sessionToken } from '../../../lib/account/session';
import {
  readExactly,
  uploadRoomPhoto,
  UploadFailed,
  uploadSitePhoto,
} from '../../../lib/account/uploads';

export async function POST(request: Request) {
  const refused = crossSiteRefusal(request);
  if (refused) return refused;
  const purpose = new URL(request.url).searchParams.get('purpose');
  if (purpose !== null && purpose !== 'room_photo') return refuse('VALIDATION_FAILED', 400);
  const upload = purpose === 'room_photo' ? uploadRoomPhoto : uploadSitePhoto;
  // The stated size bounds what is read: nothing over Media's cap, nothing without a size.
  const declared = request.headers.get('content-length');
  const size = Number(declared);
  if (declared === null || !Number.isSafeInteger(size)) return refuse('LENGTH_REQUIRED', 411);
  if (size < 1 || size > MAX_PHOTO_BYTES) return refuse('MEDIA_TOO_LARGE', 413);
  const token = await sessionToken();
  if (!token) return refuse('UNAUTHENTICATED', 401);
  try {
    const id = await upload(coreApi(token), {
      type: mediaType(request.headers.get('content-type')),
      size,
      bytes: () => readExactly(request.body, size),
    });
    return NextResponse.json({ id }, { status: 201, headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    if (error instanceof UploadFailed) return refuse(error.code, error.status);
    throw error;
  }
}
