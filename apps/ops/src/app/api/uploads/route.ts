// A photo uploaded by staff (media.md §4): a seller's proof of delivery (`proof_photo`,
// materials-orders.md Q3), a field inspection's photo or signature (`site_photo`, field-mode.md
// §4), a public catalogue image for a service group or page (`catalogue_image`,
// services-and-pages.md §6), or a product's texture (`product_texture`, room-visualiser.md V3).
// Ops' server asks core-api for a presigned PUT as the staff member, puts the bytes itself and
// completes the upload, so the browser only ever talks to Ops (CSP connect-src 'self'). Returns the
// media id the form or the field queue submits.
import { NextResponse, type NextRequest } from 'next/server';
import { ownerConflict } from '../../../lib/field-outbox';
import { errorCode } from '../../../lib/messages';
import { fromOps } from '../../../lib/same-origin';
import { can, coreApi, staffOrNull } from '../../../lib/server';

const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic']);
/** Who may upload each purpose; proof photos when none is named. */
const PURPOSES = {
  proof_photo: 'commerce:manage',
  site_photo: 'projects:manage',
  catalogue_image: 'catalogue:manage',
  // A product's tileable texture for the room visualiser (room-visualiser.md V3).
  product_texture: 'catalogue:manage',
} as const;
type Purpose = keyof typeof PURPOSES;
const isPurpose = (value: unknown): value is Purpose =>
  typeof value === 'string' && Object.hasOwn(PURPOSES, value);
/** Ops' middleware passes request bodies up to 10 MB. */
const MAX_BYTES = 10 * 1024 * 1024;

const refuse = (error: string, status: number) =>
  NextResponse.json({ error }, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(request: NextRequest) {
  if (!fromOps(request)) return refuse('forbidden', 403);
  const staff = await staffOrNull();
  if (!staff) return refuse('UNAUTHENTICATED', 401);
  if (!Object.values(PURPOSES).some((permission) => can(staff, permission))) {
    return refuse('forbidden', 403);
  }
  const form = await request.formData().catch(() => null);
  const purpose = form?.get('purpose') ?? 'proof_photo';
  if (!isPurpose(purpose)) return refuse('form', 422);
  if (!can(staff, PURPOSES[purpose])) return refuse('forbidden', 403);
  // A field-queue photo names the staff member who took it (R1-52 APP-4); a proof photo does not.
  const owner = form?.get('userId');
  const conflict = ownerConflict(typeof owner === 'string' ? owner : undefined, staff.userId);
  if (conflict) return refuse(conflict, 409);
  const file = form?.get('file');
  if (!(file instanceof File)) return refuse('form', 422);
  if (!TYPES.has(file.type)) return refuse('MEDIA_TYPE_NOT_ALLOWED', 422);
  if (file.size < 1 || file.size > MAX_BYTES) return refuse('MEDIA_TOO_LARGE', 422);

  const api = coreApi(staff.token);
  const signed = await api.POST('/v1/media/uploads', {
    body: { purpose, contentType: file.type, sizeBytes: file.size },
  });
  if (!signed.data) return refuse(errorCode(signed.error), signed.response.status);
  const { id, upload } = signed.data;
  const put = await fetch(upload.url, {
    method: upload.method,
    headers: upload.headers,
    body: Buffer.from(await file.arrayBuffer()),
  }).catch(() => null);
  if (!put?.ok) return refuse('UPLOAD_FAILED', 502);
  const done = await api.POST('/v1/media/{mediaId}/complete', {
    params: { path: { mediaId: id } },
  });
  if (!done.data) return refuse(errorCode(done.error), done.response.status);
  return NextResponse.json({ id }, { status: 201, headers: { 'cache-control': 'no-store' } });
}
