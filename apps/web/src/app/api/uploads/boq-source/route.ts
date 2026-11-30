// The signed-in customer's BOQ file, kept with the BOQ for them alone (docs/design/boq.md B6;
// TD-02): the workbook or CSV its rows were read from in the browser, or the PDF the AI reads (B9).
// As the photo and document routes do (R1-52 APP-16): the browser posts the file here, web's server
// asks core-api for a presigned PUT as the customer, sends the bytes and completes the upload, and
// the uploader then sends only the media id. No web server opens the file (Q1); Media checks its
// first bytes; a PDF (up to Media's 10 MB) is read by the AI only when the buyer asks.
import { NextResponse } from 'next/server';
import { BOQ_SOURCE_TYPES, maxSourceBytes } from '../../../../lib/account/boq-file';
import { crossSiteRefusal, refuse } from '../../../../lib/account/same-origin';
import { coreApi, sessionToken } from '../../../../lib/account/session';
import { readExactly, UploadFailed, uploadBoqSource } from '../../../../lib/account/uploads';

export async function POST(request: Request) {
  const refused = crossSiteRefusal(request, BOQ_SOURCE_TYPES);
  if (refused) return refused;
  const declared = request.headers.get('content-length');
  const size = Number(declared);
  if (declared === null || !Number.isSafeInteger(size)) return refuse('LENGTH_REQUIRED', 411);
  const type = (request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (!BOQ_SOURCE_TYPES.includes(type)) return refuse('MEDIA_TYPE_NOT_ALLOWED', 415);
  if (size < 1 || size > maxSourceBytes(type)) return refuse('MEDIA_TOO_LARGE', 413);
  const token = await sessionToken();
  if (!token) return refuse('UNAUTHENTICATED', 401);
  try {
    const id = await uploadBoqSource(coreApi(token), {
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
