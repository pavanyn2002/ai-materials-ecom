// One document of the signed-in customer for their warranty wallet (warranties.md §4): a warranty
// card or a bill, as a PDF or a photo. As the photo route does (R1-52 APP-16): the browser posts the
// file here, web's server asks core-api for a presigned PUT as the customer, sends the bytes and
// completes the upload, and the form then submits only the media id.
import { NextResponse } from 'next/server';
import { crossSiteRefusal, refuse } from '../../../../lib/account/same-origin';
import { coreApi, sessionToken } from '../../../../lib/account/session';
import { readExactly, UploadFailed, uploadAttachment } from '../../../../lib/account/uploads';
import { DOCUMENT_TYPES, MAX_DOCUMENT_BYTES } from '../../../../lib/account/warranties';

export async function POST(request: Request) {
  const refused = crossSiteRefusal(request, DOCUMENT_TYPES);
  if (refused) return refused;
  const declared = request.headers.get('content-length');
  const size = Number(declared);
  if (declared === null || !Number.isSafeInteger(size)) return refuse('LENGTH_REQUIRED', 411);
  if (size < 1 || size > MAX_DOCUMENT_BYTES) return refuse('MEDIA_TOO_LARGE', 413);
  const type = (request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (!DOCUMENT_TYPES.includes(type)) return refuse('MEDIA_TYPE_NOT_ALLOWED', 415);
  const token = await sessionToken();
  if (!token) return refuse('UNAUTHENTICATED', 401);
  try {
    const id = await uploadAttachment(coreApi(token), {
      type,
      size,
      bytes: () => readExactly(request.body, size),
    });
    return NextResponse.json({ id }, { status: 201, headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    if (error instanceof UploadFailed) return refuse(error.code, error.status);
    throw error;
  }
}
