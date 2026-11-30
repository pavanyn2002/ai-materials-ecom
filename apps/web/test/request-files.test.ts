// The customer's documents on a request (projects.md §15, TP-11): PDFs only, under 10 MB, each id
// once and at most the cap, uploaded through web's document route.
import { describe, expect, it } from 'vitest';
import { PhotoRefused } from '../src/lib/account/photo-upload';
import {
  MAX_REQUEST_DOCUMENTS,
  requestDocumentIds,
  requestDocumentProblem,
  uploadRequestDocument,
} from '../src/lib/account/request-files';

const ID = 'med_01M4T00000000000000000000A';
const pdf = (size = 10) => new Blob([new Uint8Array(size)], { type: 'application/pdf' });

describe('request documents (TP-11)', () => {
  it('takes PDFs under 10 MB only; pictures go as photos', () => {
    expect(requestDocumentProblem(pdf())).toBeUndefined();
    expect(requestDocumentProblem(new Blob(['x'], { type: 'image/jpeg' }))).toBe(
      'request_document_type',
    );
    expect(requestDocumentProblem(pdf(0))).toBe('request_document_type');
  });

  it('reads the ids a form submitted, each once, at most the cap', () => {
    const form = new FormData();
    form.append('attachmentIds', ID);
    form.append('attachmentIds', ID);
    expect(requestDocumentIds(form)).toEqual([ID]);
    form.append('attachmentIds', 'nope');
    expect(requestDocumentIds(form)).toBeUndefined();
    const many = new FormData();
    for (let i = 0; i <= MAX_REQUEST_DOCUMENTS; i += 1) {
      many.append('attachmentIds', `med_01M4T0000000000000000000${String(i).padStart(2, '0')}`);
    }
    expect(requestDocumentIds(many)).toBeUndefined();
  });

  it('uploads through the document route and says why it did not', async () => {
    const ok = async () => new Response(JSON.stringify({ id: ID }), { status: 201 });
    await expect(uploadRequestDocument(pdf(), ok)).resolves.toBe(ID);
    const refused = async () =>
      new Response(JSON.stringify({ error: 'MEDIA_TOO_LARGE' }), { status: 413 });
    await expect(uploadRequestDocument(pdf(), refused)).rejects.toEqual(
      new PhotoRefused('MEDIA_TOO_LARGE'),
    );
    await expect(
      uploadRequestDocument(new Blob(['x'], { type: 'image/png' }), ok),
    ).rejects.toBeInstanceOf(PhotoRefused);
  });
});
