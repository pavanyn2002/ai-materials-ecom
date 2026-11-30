// The customer's documents on a project request or a revision request (projects.md §15, TP-11):
// PDFs (a drawing, a BOQ, a reference), uploaded through web's document route as the customer's
// own; pictures go as site photos, which vendors see without their location. core-api checks each
// id is the customer's own and the setting's ceiling. Browser-safe.
import { PhotoRefused } from './photo-upload';

/** What a request takes as a document: PDFs only (core-api refuses an image uploaded as one). */
export const REQUEST_DOCUMENT_TYPES: readonly string[] = ['application/pdf'];
/** Media takes documents up to 10 MB (media.md §2.1). */
export const MAX_REQUEST_DOCUMENT_BYTES = 10 * 1024 * 1024;
/** The documents a request takes at most here; the setting in force may allow fewer. */
export const MAX_REQUEST_DOCUMENTS = 10;

const MEDIA_ID = /^med_[0-9A-HJKMNP-TV-Z]{26}$/;

/** Why this file is not a request document, as an error code; else undefined. */
export const requestDocumentProblem = (file: Blob): string | undefined =>
  !REQUEST_DOCUMENT_TYPES.includes(file.type) ||
  file.size < 1 ||
  file.size > MAX_REQUEST_DOCUMENT_BYTES
    ? 'request_document_type'
    : undefined;

/** Uploads one document; returns its media id once Media has it. */
export async function uploadRequestDocument(
  file: Blob,
  send: typeof fetch = fetch,
): Promise<string> {
  const problem = requestDocumentProblem(file);
  if (problem) throw new PhotoRefused(problem);
  const res = await send('/api/uploads/document', {
    method: 'POST',
    headers: { 'content-type': file.type },
    body: file,
  }).catch(() => undefined);
  if (!res) throw new PhotoRefused('upload_failed');
  const body = (await res.json().catch(() => ({}))) as { id?: unknown; error?: unknown };
  if (res.ok && typeof body.id === 'string') return body.id;
  throw new PhotoRefused(typeof body.error === 'string' ? body.error : 'upload_failed');
}

/**
 * The document ids a form's picker submitted (`attachmentIds`): media ids, each once, at most the
 * cap; undefined when the form holds anything else.
 */
export function requestDocumentIds(form: FormData): string[] | undefined {
  const ids = [...new Set(form.getAll('attachmentIds').map(String))];
  return ids.length <= MAX_REQUEST_DOCUMENTS && ids.every((id) => MEDIA_ID.test(id))
    ? ids
    : undefined;
}
