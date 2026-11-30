// A customer's photo from the browser to web's own upload route (media.md §4; R1-52 APP-16): one
// request per photo, its body the photo itself under its own media type, which no cross-site form
// can send. The route passes it on to Media, so the claim and review forms carry only media ids
// and no server action takes more than Next's 1 MB. Browser-safe.

/** What Media takes as a site photo (media.md §2.1). */
export const PHOTO_TYPES: readonly string[] = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
];
/** Media takes site photos up to 15 MB (media.md §2.1). */
export const MAX_PHOTO_BYTES = 15 * 1024 * 1024;

/** A photo that did not upload, with the code the page turns into words (messages.ts). */
export class PhotoRefused extends Error {
  constructor(readonly code: string) {
    super(code);
    // i18n-ignore: the error's class name, for code
    this.name = 'PhotoRefused';
  }
}

/** Why Media would refuse this photo, as an error code; else undefined. */
export const photoProblem = (file: Blob): string | undefined =>
  !PHOTO_TYPES.includes(file.type) || file.size < 1 || file.size > MAX_PHOTO_BYTES
    ? 'claim_photo_type'
    : undefined;

/**
 * Uploads one photo; returns its media id once Media has it. `room` makes it the customer's own
 * room photo for the visualiser (own-photo-visualiser.md R1) rather than a site photo.
 */
export async function uploadPhoto(
  file: Blob,
  send: typeof fetch = fetch,
  purpose: 'site_photo' | 'room_photo' = 'site_photo',
): Promise<string> {
  const problem = photoProblem(file);
  if (problem) throw new PhotoRefused(problem);
  const path = purpose === 'room_photo' ? '/api/uploads?purpose=room_photo' : '/api/uploads';
  const res = await send(path, {
    method: 'POST',
    headers: { 'content-type': file.type },
    body: file,
  }).catch(() => undefined);
  if (!res) throw new PhotoRefused('upload_failed');
  const body = (await res.json().catch(() => ({}))) as { id?: unknown; error?: unknown };
  if (res.ok && typeof body.id === 'string') return body.id;
  throw new PhotoRefused(typeof body.error === 'string' ? body.error : 'upload_failed');
}
