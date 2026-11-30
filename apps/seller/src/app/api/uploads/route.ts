// One photo of the signed-in seller's organisation (media.md §4, as web's R1-52 APP-16): a proof
// photo, or with `?kind=product` a photo of a product it proposes (operations-gaps.md §3). The
// browser posts the photo itself here, one at a time; Seller Hub's server asks core-api for a
// presigned PUT as the seller's active organisation, sends the bytes and completes the upload:
// Seller Hub's CSP keeps the browser on its own origin (connect-src 'self'), so no bucket origin
// is opened to it. Returns the media id the form then submits, so server actions never carry
// photos. Media checks the uploader (`org:orders:manage` for proof, `org:offers:manage` for a
// product photo, in the active organisation).
import { NextResponse } from 'next/server';
import { maxBytesOf, PHOTO_TYPES, purposeOf, typesOf } from '../../../lib/photo-upload';
import { mediaType, photoRefusal, refuse } from '../../../lib/photo-origin';
import { apiSeller, coreApi } from '../../../lib/session';
import { readExactly, UploadFailed, uploadSellerPhoto } from '../../../lib/uploads';

export async function POST(request: Request) {
  const purpose = purposeOf(new URL(request.url).searchParams.get('kind'));
  // A brochure (`?kind=brochure`, listing-extraction.md §2) is a PDF; everything else a photo.
  const refused = photoRefusal(request, purpose ? typesOf(purpose) : PHOTO_TYPES);
  if (refused) return refused;
  if (!purpose) return refuse('kind', 400);
  // The stated size bounds what is read: nothing over Media's cap, nothing without a size.
  const declared = request.headers.get('content-length');
  const size = Number(declared);
  if (declared === null || !Number.isSafeInteger(size)) return refuse('LENGTH_REQUIRED', 411);
  if (size < 1 || size > maxBytesOf(purpose)) return refuse('MEDIA_TOO_LARGE', 413);
  const who = await apiSeller();
  if ('response' in who) return who.response;
  const { seller } = who;
  try {
    const id = await uploadSellerPhoto(coreApi(seller.token), seller.org.id, {
      purpose,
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
