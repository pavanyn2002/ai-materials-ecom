// A supplier's invoice, credit note or quotation a business was handed (docs/design/
// invoice-matching.md M6, M9; procurement-screens.md, FS-02), as a PDF or a photo. As the other
// upload routes do (R1-52 APP-16): the browser posts the file here with the business in the
// address (`for`), web's server asks core-api for a presigned PUT as the customer for that
// business (Media checks it is the session's active one and the member may record documents),
// sends the bytes and completes the upload; the form then sends only the media id.
import { NextResponse } from 'next/server';
import { ORG_ID } from '../../../../lib/account/boq-owners';
import { crossSiteRefusal, refuse } from '../../../../lib/account/same-origin';
import { coreApi, sessionToken } from '../../../../lib/account/session';
import {
  MAX_SUPPLIER_DOCUMENT_BYTES,
  SUPPLIER_DOCUMENT_TYPES,
} from '../../../../lib/account/supplier-documents';
import { readExactly, UploadFailed, uploadSupplierDocument } from '../../../../lib/account/uploads';

export async function POST(request: Request) {
  const refused = crossSiteRefusal(request, SUPPLIER_DOCUMENT_TYPES);
  if (refused) return refused;
  const orgId = new URL(request.url).searchParams.get('for') ?? '';
  if (!ORG_ID.test(orgId)) return refuse('FORBIDDEN', 403);
  const declared = request.headers.get('content-length');
  const size = Number(declared);
  if (declared === null || !Number.isSafeInteger(size)) return refuse('LENGTH_REQUIRED', 411);
  if (size < 1 || size > MAX_SUPPLIER_DOCUMENT_BYTES) return refuse('MEDIA_TOO_LARGE', 413);
  const type = (request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  const token = await sessionToken();
  if (!token) return refuse('UNAUTHENTICATED', 401);
  try {
    const id = await uploadSupplierDocument(coreApi(token), orgId, {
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
