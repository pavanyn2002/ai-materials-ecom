// The customer's photos to Media (media.md §4) from web's server, behind the upload route
// (app/api/uploads; R1-52 APP-16): the site's CSP keeps the browser on its own origin, so the
// browser posts each photo to the route and the server asks core-api for a presigned PUT as the
// customer, sends the bytes and completes the upload. The PUT is signed before a byte is read, so
// Media's type, size and daily-allowance checks come first. Used for damage claims and reviews,
// for the documents kept on a warranty (warranties.md §4) and for a BOQ's file (boq.md B6).
import 'server-only';
import type { createCoreApiClient } from '@platform/contracts/clients/core-api';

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

/** A photo as the route has it: its type and size as stated, its bytes read on demand. */
export interface SitePhoto {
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

/** One `site_photo` of the signed-in customer; its media id once Media has checked it. */
export const uploadSitePhoto = (api: CoreApi, photo: SitePhoto, put: typeof fetch = fetch) =>
  uploadAs('site_photo', api, photo, put);

/** The signed-in customer's own room photo for the visualiser (own-photo-visualiser.md R1). */
export const uploadRoomPhoto = (api: CoreApi, photo: SitePhoto, put: typeof fetch = fetch) =>
  uploadAs('room_photo', api, photo, put);

/** One document (`attachment`) of the signed-in customer: a warranty card or a bill. */
export const uploadAttachment = (api: CoreApi, file: SitePhoto, put: typeof fetch = fetch) =>
  uploadAs('attachment', api, file, put);

/** The signed-in customer's BOQ file, kept with the BOQ for them alone (boq.md B6; TD-02). */
export const uploadBoqSource = (api: CoreApi, file: SitePhoto, put: typeof fetch = fetch) =>
  uploadAs('boq_source', api, file, put);

/**
 * A supplier's invoice, credit note or quotation a business was handed (invoice-matching.md M6,
 * M9; FS-02): the business's own `supplier_invoice` upload, for its active organisation.
 */
export const uploadSupplierDocument = (
  api: CoreApi,
  orgId: string,
  file: SitePhoto,
  put: typeof fetch = fetch,
) => uploadAs('supplier_invoice', api, file, put, orgId);

async function uploadAs(
  purpose: 'site_photo' | 'room_photo' | 'attachment' | 'boq_source' | 'supplier_invoice',
  api: CoreApi,
  photo: SitePhoto,
  put: typeof fetch,
  orgId?: string,
): Promise<string> {
  const signed = await api.POST('/v1/media/uploads', {
    body: { purpose, contentType: photo.type, sizeBytes: photo.size, ...(orgId ? { orgId } : {}) },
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
