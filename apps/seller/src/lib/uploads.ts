// A seller's photos to Media (media.md §4) from Seller Hub's server, behind the upload route
// (app/api/uploads; as web's R1-52 APP-16): Seller Hub's CSP keeps the browser on its own origin
// (connect-src 'self'), so the browser posts each photo to the route and the server asks core-api
// for a presigned PUT as the seller's organisation, sends the bytes and completes the upload. The
// PUT is signed before a byte is read, so Media's type, size, uploader and daily-allowance checks
// come first (a `proof_photo` needs `org:orders:manage` in the active organisation, a
// `product_photo` `org:offers:manage`; operations-gaps.md §2).
import 'server-only';
import type { createCoreApiClient } from '@platform/contracts/clients/core-api';
import type { PhotoPurpose } from './photo-upload';

type CoreApi = ReturnType<typeof createCoreApiClient>;

/** An upload that failed, with the code and status the route answers with. */
export class UploadFailed extends Error {
  constructor(
    readonly code: string,
    readonly status = 502,
  ) {
    super(code);
  }
}

/** A photo as the route has it: what it is for, its type and size as stated, its bytes on demand. */
export interface SellerPhoto {
  /** Media's purpose; a proof photo when not given. */
  purpose?: PhotoPurpose;
  type: string;
  size: number;
  bytes(): Promise<Uint8Array<ArrayBuffer>>;
}

const codeOf = (error: unknown) => {
  const code = (error as { error?: { code?: unknown } } | undefined)?.error?.code;
  return typeof code === 'string' ? code : 'upload_failed';
};

/**
 * A request body of exactly `size` bytes: one byte more is refused as too large (413) before the
 * rest is read, fewer as a broken upload (400).
 */
export async function readExactly(
  body: ReadableStream<Uint8Array> | null,
  size: number,
): Promise<Uint8Array<ArrayBuffer>> {
  if (!body) throw new UploadFailed('upload_failed', 400);
  const out = new Uint8Array(size);
  const reader = body.getReader();
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > size) {
      await reader.cancel().catch(() => undefined);
      throw new UploadFailed('MEDIA_TOO_LARGE', 413);
    }
    out.set(value, at);
    at += value.length;
  }
  if (at !== size) throw new UploadFailed('upload_failed', 400);
  return out;
}

/** One photo of the seller's organisation `orgId`; its media id once Media has it. */
export async function uploadSellerPhoto(
  api: CoreApi,
  orgId: string,
  photo: SellerPhoto,
  put: typeof fetch = fetch,
): Promise<string> {
  const purpose = photo.purpose ?? 'proof_photo';
  // An `attachment` (a rental's proof) is the person's own: Media keeps it without the business.
  const signed = await api.POST('/v1/media/uploads', {
    body:
      purpose === 'attachment'
        ? { purpose, contentType: photo.type, sizeBytes: photo.size }
        : { purpose, contentType: photo.type, sizeBytes: photo.size, orgId },
  });
  if (!signed.data) throw new UploadFailed(codeOf(signed.error), signed.response?.status ?? 502);
  const body = await photo.bytes();
  const { id, upload } = signed.data;
  const sent = await put(upload.url, { method: 'PUT', headers: upload.headers, body }).catch(
    () => undefined,
  );
  if (!sent?.ok) throw new UploadFailed('upload_failed', 502);
  const done = await api.POST('/v1/media/{mediaId}/complete', {
    params: { path: { mediaId: id } },
  });
  if (!done.data) throw new UploadFailed(codeOf(done.error), done.response?.status ?? 502);
  return id;
}
