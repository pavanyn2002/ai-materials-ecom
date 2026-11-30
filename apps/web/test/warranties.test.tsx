// The warranty wallet in the customer area (docs/design/warranties.md §4): the cover in words over
// its dates, where a warranty came from, which files may be kept, the upload through web's own
// route, and the documents' forms as they render.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { WarrantyDocuments } from '../src/components/account/warranty-documents';
import {
  coverLine,
  documentForm,
  documentProblem,
  inForce,
  monthsText,
  parseDocumentIds,
  sourceLink,
  uploadDocument,
  WARRANTY_ID,
  type Warranty,
} from '../src/lib/account/warranties';

const ID = 'wty_01M4T000000000000000000001';
const MED = 'med_01M4T000000000000000000001';
const warranty = (over: Partial<Warranty> = {}): Warranty => ({
  id: ID,
  kind: 'product',
  sourceKind: 'order_line',
  sourceId: 'mto_01M4T000000000000000000001',
  lineNo: 1,
  productId: 'prd_01M4T000000000000000000001',
  addressId: 'adr_01M4T000000000000000000001',
  serviceCode: null,
  title: 'Grey floor tile',
  months: 12,
  terms: 'Cracks and warping.',
  startsOn: '2026-10-16',
  endsOn: '2027-10-15',
  status: 'active',
  voidReason: null,
  covered: true,
  documentCount: 0,
  version: 1,
  createdAt: '2026-10-15T20:00:00.000Z',
  ...over,
});

describe('the cover in words', () => {
  it('says until when, how soon it ends, and why it no longer applies', () => {
    expect(coverLine(warranty(), '2026-11-01', 'en')).toBe('Covered until 15 Oct 2027.');
    expect(coverLine(warranty(), '2027-10-05', 'en')).toBe(
      'Covered until 15 Oct 2027 — 10 days left.',
    );
    expect(coverLine(warranty(), '2027-10-14', 'en')).toBe(
      'Covered until 15 Oct 2027 — 1 day left.',
    );
    // How soon counts as soon is the reminder's lead time in force.
    expect(coverLine(warranty(), '2027-09-05', 'en', 45)).toBe(
      'Covered until 15 Oct 2027 — 40 days left.',
    );
    expect(coverLine(warranty(), '2027-10-05', 'en', 7)).toBe('Covered until 15 Oct 2027.');
    expect(coverLine(warranty(), '2027-10-15', 'en')).toBe('Covered until today, 15 Oct 2027.');
    expect(coverLine(warranty(), '2027-10-16', 'en')).toBe('Ended on 15 Oct 2027.');
    expect(coverLine(warranty({ status: 'expired' }), '2027-10-16', 'en')).toBe(
      'Ended on 15 Oct 2027.',
    );
    expect(coverLine(warranty(), '2026-10-15', 'en')).toBe('Starts on 16 Oct 2026.');
    expect(
      coverLine(warranty({ status: 'void', voidReason: 'returned' }), '2026-11-01', 'en'),
    ).toMatch(/returned/);
  });

  it('names months and years, and counts those in force', () => {
    expect(monthsText(12, 'en')).toBe('1 year');
    expect(monthsText(24, 'en')).toBe('2 years');
    expect(monthsText(1, 'en')).toBe('1 month');
    expect(monthsText(18, 'en')).toBe('18 months');
    expect(inForce([warranty(), warranty({ covered: false, status: 'expired' })])).toBe(1);
  });

  it('links to the order, project or job it came from', () => {
    expect(sourceLink(warranty(), null, 'en').href).toBe(
      '/account/materials-orders/mto_01M4T000000000000000000001',
    );
    expect(sourceLink(warranty(), 'chk_1', 'en').href).toBe('/account/orders/chk_1');
    expect(
      sourceLink(warranty({ sourceKind: 'project', sourceId: 'prj_1' }), null, 'en').href,
    ).toBe('/account/projects/prj_1');
    expect(
      sourceLink(warranty({ sourceKind: 'quick_job', sourceId: 'qjb_1' }), null, 'en').href,
    ).toBe('/account/jobs/qjb_1');
  });
});

describe('documents', () => {
  it('takes PDFs and photos up to 10 MB, and media ids only', () => {
    expect(documentProblem({ type: 'application/pdf', size: 1000 })).toBeUndefined();
    expect(documentProblem({ type: 'image/webp', size: 1000 })).toBe('warranty_document_type');
    expect(documentProblem({ type: 'image/png', size: 11 * 1024 * 1024 })).toBe(
      'warranty_document_type',
    );
    expect(parseDocumentIds([MED, MED])).toEqual([MED]);
    expect(parseDocumentIds(['../etc'])).toBeUndefined();
    expect(WARRANTY_ID.test(ID)).toBe(true);
    expect(WARRANTY_ID.test('wty_1')).toBe(false);
  });

  it('saves from the page’s own list: upload A, remove A, upload B keeps only B', () => {
    const A = MED;
    const B = 'med_01M4T000000000000000000002';
    const ids = (form: FormData) => form.getAll('documentId');
    // Upload A onto an empty list; the page then shows [A] at version 2.
    expect(ids(documentForm(ID, 1, [A]))).toEqual([A]);
    // Remove A from the page showing [A]; the page then shows [] at version 3.
    expect(ids(documentForm(ID, 2, []))).toEqual([]);
    // Upload B onto the page showing []: A does not come back.
    const form = documentForm(ID, 3, [B]);
    expect(ids(form)).toEqual([B]);
    expect(form.get('version')).toBe('3');
    expect(form.get('warrantyId')).toBe(ID);
    expect(ids(documentForm(ID, 3, [B, B]))).toEqual([B]);
  });

  it('uploads through web’s own route and answers the id or the code', async () => {
    const file = new Blob(['%PDF'], { type: 'application/pdf' });
    const ok = vi.fn(async () => new Response(JSON.stringify({ id: MED }), { status: 201 }));
    expect(await uploadDocument(file, ok)).toEqual({ id: MED });
    expect(ok).toHaveBeenCalledWith(
      '/api/uploads/document',
      expect.objectContaining({ method: 'POST', headers: { 'content-type': 'application/pdf' } }),
    );
    const refused = vi.fn(
      async () => new Response(JSON.stringify({ error: 'MEDIA_TOO_LARGE' }), { status: 413 }),
    );
    expect(await uploadDocument(file, refused)).toEqual({ error: 'MEDIA_TOO_LARGE' });
    expect(await uploadDocument(new Blob(['x'], { type: 'text/plain' }), ok)).toEqual({
      error: 'warranty_document_type',
    });
  });

  it('renders each document with a remove form, and the add field while there is room', () => {
    const save = async () => undefined;
    const docs = [{ id: MED, status: 'ready', url: 'https://files.example/a.pdf' }];
    const html = renderToStaticMarkup(
      <WarrantyDocuments
        warrantyId={ID}
        version={1}
        documents={docs}
        max={5}
        editable
        save={save}
      />,
    );
    expect(html).toContain('Document 1');
    expect(html).toContain('Remove');
    expect(html).toContain('type="file"');
    const full = renderToStaticMarkup(
      <WarrantyDocuments
        warrantyId={ID}
        version={1}
        documents={docs}
        max={1}
        editable
        save={save}
      />,
    );
    expect(full).not.toContain('type="file"');
    const locked = renderToStaticMarkup(
      <WarrantyDocuments
        warrantyId={ID}
        version={1}
        documents={docs}
        max={5}
        editable={false}
        save={save}
      />,
    );
    expect(locked).not.toContain('Remove');
  });
});
