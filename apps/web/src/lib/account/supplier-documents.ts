// A supplier's invoice, credit note or quotation a business records (docs/design/
// invoice-matching.md M6, M9; procurement-screens.md, FS-02): the AI reading's types and where
// each value was read, the capture form read into core-api's body (rupees typed, paise sent; a
// GST rate in per cent, basis points sent), the file's upload, and core-api's refusals as the
// page's message keys. core-api checks everything again, the total adding up included. Pure and
// browser-safe: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { percentToBps, rupeesToPaise } from './purchase-approvals';

export type ExtractAnswer =
  CoreApiPaths['/v1/orgs/{orgId}/quotations/extract']['post']['responses'][200]['content']['application/json'];
/** The AI's reading of a document: each value with its page, the words read and how sure. */
export type DocumentDraft = NonNullable<ExtractAnswer['draft']>['draft'];
export type DraftValue = DocumentDraft['number'];
export type NoDraftReason = Extract<ExtractAnswer, { draft: null }>['reason'];
export type SupplierDocumentView =
  CoreApiPaths['/v1/orgs/{orgId}/quotations']['get']['responses'][200]['content']['application/json']['quotations'][number];

export const DOCUMENT_ID = /^sdc_[0-9A-HJKMNP-TV-Z]{26}$/;
export const EXTRACTION_ID = /^dex_[0-9A-HJKMNP-TV-Z]{26}$/;
export const MEDIA_ID = /^med_[0-9A-HJKMNP-TV-Z]{26}$/;

/** What Media takes as a supplier's document (media `supplier_invoice`): a PDF or a photo. */
export const SUPPLIER_DOCUMENT_TYPES: readonly string[] = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
];
export const MAX_SUPPLIER_DOCUMENT_BYTES = 10 * 1024 * 1024;
/** Free rows of a quotation's form; a longer quotation is recorded in two. */
export const QUOTATION_ROWS = 10;
export const MAX_REASON = 500;

export const quotationsHref = (orgId: string) =>
  `/account/purchases/quotations?${new URLSearchParams({ for: orgId }).toString()}`;

/** What the capture form records against: an order's purchase order lines, or a quotation. */
export type DocumentPlace =
  | { kind: 'order'; lines: readonly { lineNo: number; description: string }[] }
  | { kind: 'quotation' };

export interface DocumentLineBody {
  lineNo: number | null;
  description: string;
  quantity: string;
  unit: string | null;
  taxablePaise: string;
  gstRateBps: number;
  gstPaise: string;
}

export interface DocumentBody {
  kind: 'invoice' | 'credit_note' | 'quotation';
  number: string;
  issuedOn: string;
  validUntil: string | null;
  supplierGstin: string | null;
  supplierName: string | null;
  againstId: string | null;
  lines: DocumentLineBody[];
  freightPaise: string | null;
  freightGstPaise: string | null;
  roundOffPaise: string | null;
  totalPaise: string;
  fileId: string;
  extractionId: string | null;
}

/** The field the form gets wrong, for the page's words. */
export type DocumentProblem =
  'number' | 'issuedOn' | 'validUntil' | 'file' | 'againstId' | 'lines' | 'charges' | 'total';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ORDER_QUANTITY = /^[1-9]\d{0,6}$/;
const QUOTE_QUANTITY = /^\d{1,7}(\.\d{1,3})?$/;

/** A signed round-off of at most a rupee either way, as typed in rupees. */
function roundOffOf(typed: string): string | null | false {
  if (!typed) return null;
  const negative = typed.startsWith('-');
  const paise = rupeesToPaise(negative ? typed.slice(1) : typed);
  if (paise === null) return false;
  return negative && paise !== '0' ? `-${paise}` : paise;
}

/**
 * The capture form read into core-api's body. An order's document bills its purchase order's lines
 * (`quantity-<lineNo>` whole units, `taxable-`, `rate-`, `gst-`; a line left without a quantity is
 * not billed); a quotation has free rows 1 to 10 (`description-<n>`, `quantity-<n>` up to three
 * decimals, `unit-<n>`, and the same money; a row left empty is skipped). An optional field left
 * empty is sent as null, which core-api reads as none.
 */
export function readDocumentForm(
  form: FormData,
  place: DocumentPlace,
): { ok: true; body: DocumentBody } | { ok: false; problem: DocumentProblem } {
  const text = (name: string) => String(form.get(name) ?? '').trim();
  const quotation = place.kind === 'quotation';
  const kind = quotation ? 'quotation' : text('kind') === 'credit_note' ? 'credit_note' : 'invoice';
  const number = text('number');
  if (!number || number.length > 40) return { ok: false, problem: 'number' };
  const issuedOn = text('issuedOn');
  if (!DATE.test(issuedOn)) return { ok: false, problem: 'issuedOn' };
  const validUntil = quotation ? text('validUntil') : '';
  if (validUntil && (!DATE.test(validUntil) || validUntil < issuedOn)) {
    return { ok: false, problem: 'validUntil' };
  }
  const fileId = text('fileId');
  if (!MEDIA_ID.test(fileId)) return { ok: false, problem: 'file' };
  const againstId = kind === 'credit_note' ? text('againstId') : '';
  if (kind === 'credit_note' && !DOCUMENT_ID.test(againstId)) {
    return { ok: false, problem: 'againstId' };
  }
  const rows: { key: string; lineNo: number | null; description: string }[] =
    place.kind === 'order'
      ? place.lines.map((l) => ({
          key: String(l.lineNo),
          lineNo: l.lineNo,
          description: l.description,
        }))
      : Array.from({ length: QUOTATION_ROWS }, (_, i) => ({
          key: String(i + 1),
          lineNo: null,
          description: text(`description-${i + 1}`),
        }));
  const lines: DocumentLineBody[] = [];
  for (const row of rows) {
    const quantity = text(`quantity-${row.key}`);
    if (!quantity || quantity === '0') {
      if (quotation && row.description) return { ok: false, problem: 'lines' };
      continue;
    }
    if (!(quotation ? QUOTE_QUANTITY : ORDER_QUANTITY).test(quantity)) {
      return { ok: false, problem: 'lines' };
    }
    const description = row.description.slice(0, 300);
    const taxable = rupeesToPaise(text(`taxable-${row.key}`));
    const gst = rupeesToPaise(text(`gst-${row.key}`));
    const rate = percentToBps(text(`rate-${row.key}`));
    if (!description || taxable === null || gst === null || rate === null) {
      return { ok: false, problem: 'lines' };
    }
    const unit = quotation ? text(`unit-${row.key}`).slice(0, 20) : '';
    lines.push({
      lineNo: row.lineNo,
      description,
      quantity,
      unit: unit || null,
      taxablePaise: taxable,
      gstRateBps: rate,
      gstPaise: gst,
    });
  }
  if (lines.length === 0) return { ok: false, problem: 'lines' };
  const money = (name: string): string | null | false => {
    const typed = text(name);
    if (!typed) return null;
    return rupeesToPaise(typed) ?? false;
  };
  const freight = money('freight');
  const freightGst = money('freightGst');
  const roundOff = roundOffOf(text('roundOff'));
  if (freight === false || freightGst === false || roundOff === false) {
    return { ok: false, problem: 'charges' };
  }
  const total = rupeesToPaise(text('total'));
  if (total === null) return { ok: false, problem: 'total' };
  const gstin = text('supplierGstin').toUpperCase().slice(0, 15);
  const supplierName = text('supplierName').slice(0, 200);
  return {
    ok: true,
    body: {
      kind,
      number,
      issuedOn,
      validUntil: validUntil || null,
      supplierGstin: gstin || null,
      supplierName: supplierName || null,
      againstId: againstId || null,
      lines,
      freightPaise: freight,
      freightGstPaise: freightGst,
      roundOffPaise: roundOff,
      totalPaise: total,
      fileId,
      extractionId: EXTRACTION_ID.test(text('extractionId')) ? text('extractionId') : null,
    },
  };
}

/** What a drafted value's line says, as a message key and its values; null says nothing. */
export function evidenceOf(v: DraftValue | null | undefined): {
  key: 'evidenceUnread' | 'evidenceRead' | 'evidenceUnsure';
  values: Record<string, string>;
} | null {
  if (!v) return null;
  if (v.problem && v.problem !== 'missing') {
    return { key: 'evidenceUnread', values: { printed: v.printed ?? '' } };
  }
  if (v.value === null) return null;
  const values = {
    page: v.page ? String(v.page) : '',
    words: v.source ?? '',
    confidence: String(v.confidence),
  };
  return { key: v.confidence < 80 ? 'evidenceUnsure' : 'evidenceRead', values };
}

/** Why there is no reading (G6), as a message key: the form always works by hand. */
export const NO_DRAFT_KEYS = {
  disabled: 'noDraftDisabled',
  quota: 'noDraftQuota',
  refused: 'noDraftRefused',
  invalid_output: 'noDraftInvalid',
  failed: 'noDraftFailed',
} as const satisfies Record<NoDraftReason, string>;

/** What the reading form says when there is no reading, as a message key. */
export type ReadMessage =
  'uploadFirst' | 'readWaiting' | 'readFailed' | (typeof NO_DRAFT_KEYS)[NoDraftReason];

/** Paise as the form shows them again in rupees (`1234.50`); empty for none. */
export function rupeesOf(paise: string | null | undefined): string {
  if (!paise || !/^-?\d+$/.test(paise)) return '';
  const n = BigInt(paise);
  const abs = n < 0n ? -n : n;
  return `${n < 0n ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

/** Basis points as the form shows a GST rate in per cent; empty for none. */
export const percentOf = (bps: string | null | undefined): string =>
  bps && /^\d+$/.test(bps) ? String(Number(bps) / 100) : '';

/** The refusals the documents have their own words for; the rest have the general words. */
export const DOCUMENT_ERRORS = [
  'DOCUMENT_EXISTS',
  'DOCUMENT_INVALID',
  'DOCUMENT_TOTAL',
  'DOCUMENT_CHANGED',
  'DOCUMENT_NOT_DRAFT',
  'DOCUMENT_WITHDRAWN',
  'DOCUMENT_CREDITED',
  'SELF_CONFIRM',
  'FILE_INVALID',
  'EXTRACTION_UNKNOWN',
  'document_form',
  'document_check',
  'document_reason',
] as const;
export type DocumentError = (typeof DOCUMENT_ERRORS)[number];
export const documentError = (code: string | undefined): DocumentError | null =>
  (DOCUMENT_ERRORS as readonly string[]).includes(code ?? '') ? (code as DocumentError) : null;

/** What the page just did with a document, from its address. */
export const DOCUMENT_NOTICES = ['recorded', 'confirmed', 'withdrawn'] as const;
export type DocumentNotice = (typeof DOCUMENT_NOTICES)[number];
export const documentNotice = (value: string | undefined): DocumentNotice | null =>
  (DOCUMENT_NOTICES as readonly string[]).includes(value ?? '') ? (value as DocumentNotice) : null;

/** Why a file did not upload, with the code the form turns into words. */
export class DocumentRefused extends Error {
  constructor(readonly code: string) {
    super(code);
    // i18n-ignore: the error's class name, for code
    this.name = 'DocumentRefused';
  }
}

/** Why Media would refuse this file, as a code; else undefined. */
export const fileProblem = (file: Pick<Blob, 'type' | 'size'>): string | undefined =>
  !SUPPLIER_DOCUMENT_TYPES.includes(file.type) ||
  file.size < 1 ||
  file.size > MAX_SUPPLIER_DOCUMENT_BYTES
    ? 'document_file'
    : undefined;

/** Uploads the document for the business; its media id once Media has it. */
export async function uploadDocumentFile(
  file: Blob,
  orgId: string,
  send: typeof fetch = fetch,
): Promise<string> {
  const problem = fileProblem(file);
  if (problem) throw new DocumentRefused(problem);
  const res = await send(`/api/uploads/supplier-document?${new URLSearchParams({ for: orgId })}`, {
    method: 'POST',
    headers: { 'content-type': file.type },
    body: file,
  }).catch(() => undefined);
  if (!res) throw new DocumentRefused('upload_failed');
  const body = (await res.json().catch(() => ({}))) as { id?: unknown; error?: unknown };
  if (res.ok && typeof body.id === 'string') return body.id;
  throw new DocumentRefused(typeof body.error === 'string' ? body.error : 'upload_failed');
}
