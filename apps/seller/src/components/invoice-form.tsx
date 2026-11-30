'use client';
// The seller records its own invoice or credit note for a business's order
// (docs/design/invoice-matching.md M6, M9; plan TD-15): upload the document, have it read
// (each value drafted with the page and the words it was read from, marked as read by AI), check
// and correct every figure, save, and confirm only once checked. The form works by hand whatever
// the reading answers. Sits inside a `data-ds` root (the page's surface).
import { useActionState, useState, type ReactNode } from 'react';
import { readInvoice, recordInvoice, type ReadState } from '../app/(hub)/invoice-actions';
import { evidenceText, rupeesOf, type DraftValue, type InvoiceDraft } from '../lib/invoices';
import { errorText } from '../lib/messages';
import { PhotoRefused, uploadPhoto } from '../lib/photo-upload';
import {
  CHECK,
  CHECK_BOX,
  FIELD,
  FIELD_ROW,
  FORM,
  HINT,
  HUB_CONTROL,
  HUB_FILE_CONTROL,
  SUB_TITLE,
  cn,
  hubCta,
} from './ds';

const START: ReadState = { fileId: null, extractionId: null, draft: null, message: null };

/** One field with what the reading said of it beneath. */
function Drafted({
  label,
  evidence,
  children,
}: {
  label: string;
  evidence: DraftValue | null | undefined;
  children: ReactNode;
}) {
  const said = evidence ? evidenceText(evidence) : null;
  return (
    <label className={FIELD}>
      <span>{label}</span>
      {children}
      {said ? <span className={HINT}>{said}</span> : null}
    </label>
  );
}

export function InvoiceForm({
  orderId,
  lines,
  invoices,
}: {
  orderId: string;
  lines: readonly { lineNo: number; description: string; ordered: number; unit: string }[];
  /** Confirmed invoices of the order a credit note may credit. */
  invoices: readonly { id: string; number: string }[];
}) {
  const [fileId, setFileId] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [kind, setKind] = useState<'invoice' | 'credit_note'>('invoice');
  const [read, readAction, reading] = useActionState(readInvoice, START);
  const draft: InvoiceDraft | null = read.fileId === fileId ? read.draft : null;
  const lineDraft = (lineNo: number) => draft?.lines.find((l) => l.lineNo === lineNo);
  const value = (v: DraftValue | null | undefined) => v?.value ?? '';
  const paise = (v: DraftValue | null | undefined) => rupeesOf(v?.value);
  const rate = (v: DraftValue | null | undefined) =>
    v?.value ? String(Number(v.value) / 100) : '';

  async function onFile(file: File | undefined) {
    setFileId(null);
    setUploadError(null);
    if (!file) return;
    try {
      setFileId(await uploadPhoto(file, fetch, 'invoice'));
    } catch (error) {
      setUploadError(
        errorText(error instanceof PhotoRefused ? error.code : 'upload_failed') ?? null,
      );
    }
  }

  return (
    <div className={FORM}>
      <h3 className={SUB_TITLE}>Record your invoice or credit note</h3>
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>Document</span>
          <select
            className={HUB_CONTROL}
            value={kind}
            onChange={(e) => setKind(e.target.value === 'credit_note' ? 'credit_note' : 'invoice')}
          >
            <option value="invoice">Tax invoice</option>
            <option value="credit_note" disabled={invoices.length === 0}>
              Credit note
            </option>
          </select>
        </label>
        <label className={FIELD}>
          <span>The document (PDF or photo, up to 10 MB)</span>
          <input
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            className={HUB_FILE_CONTROL}
            onChange={(e) => void onFile(e.target.files?.[0])}
          />
        </label>
      </div>
      {uploadError ? <p className={HINT}>{uploadError}</p> : null}
      {fileId ? (
        <form action={readAction} className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="orderId" value={orderId} />
          <input type="hidden" name="fileId" value={fileId} />
          <input type="hidden" name="kind" value={kind} />
          <button type="submit" className={hubCta('outline')} disabled={reading}>
            {reading ? 'Reading…' : 'Read it for me'}
          </button>
          <span className={HINT}>
            Optional: we draft each figure from the document for you to check. Nothing is saved
            until you save.
          </span>
        </form>
      ) : null}
      {read.message && read.fileId === fileId ? <p className={HINT}>{read.message}</p> : null}
      {draft ? (
        <p className={HINT}>
          Drafted by AI from your document: check every figure against it before you save.
        </p>
      ) : null}
      {fileId ? (
        <form action={recordInvoice} className={FORM} key={read.extractionId ?? fileId}>
          <input type="hidden" name="orderId" value={orderId} />
          <input type="hidden" name="fileId" value={fileId} />
          <input type="hidden" name="kind" value={kind} />
          {draft && read.extractionId ? (
            <input type="hidden" name="extractionId" value={read.extractionId} />
          ) : null}
          {kind === 'credit_note' ? (
            <label className={FIELD}>
              <span>The invoice it credits</span>
              <select name="againstId" className={HUB_CONTROL} required>
                {invoices.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.number}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className={FIELD_ROW}>
            <Drafted label="Number" evidence={draft?.number}>
              <input
                name="number"
                required
                maxLength={40}
                defaultValue={value(draft?.number)}
                className={HUB_CONTROL}
              />
            </Drafted>
            <Drafted label="Date" evidence={draft?.issuedOn}>
              <input
                name="issuedOn"
                type="date"
                required
                defaultValue={value(draft?.issuedOn)}
                className={HUB_CONTROL}
              />
            </Drafted>
            <Drafted label="Your GSTIN" evidence={draft?.supplierGstin}>
              <input
                name="supplierGstin"
                maxLength={15}
                defaultValue={value(draft?.supplierGstin)}
                className={HUB_CONTROL}
              />
            </Drafted>
          </div>
          {lines.map((l) => {
            const d = lineDraft(l.lineNo);
            return (
              <fieldset key={l.lineNo} className="flex flex-col gap-2">
                <legend className="text-sm font-medium">
                  Line {l.lineNo}: {l.description} (ordered {l.ordered} {l.unit})
                </legend>
                {d?.source ? <span className={HINT}>Read from: “{d.source}”</span> : null}
                <div className={FIELD_ROW}>
                  <Drafted label="Quantity billed (leave empty if none)" evidence={d?.quantity}>
                    <input
                      name={`quantity-${l.lineNo}`}
                      inputMode="numeric"
                      pattern="[0-9]*"
                      defaultValue={value(d?.quantity)}
                      className={HUB_CONTROL}
                    />
                  </Drafted>
                  <Drafted label="Value before GST (₹)" evidence={d?.taxablePaise}>
                    <input
                      name={`taxable-${l.lineNo}`}
                      inputMode="decimal"
                      defaultValue={paise(d?.taxablePaise)}
                      className={HUB_CONTROL}
                    />
                  </Drafted>
                  <Drafted label="GST rate (%)" evidence={d?.gstRateBps}>
                    <input
                      name={`rate-${l.lineNo}`}
                      inputMode="decimal"
                      defaultValue={rate(d?.gstRateBps)}
                      className={HUB_CONTROL}
                    />
                  </Drafted>
                  <Drafted label="GST (₹)" evidence={d?.gstPaise}>
                    <input
                      name={`gst-${l.lineNo}`}
                      inputMode="decimal"
                      defaultValue={paise(d?.gstPaise)}
                      className={HUB_CONTROL}
                    />
                  </Drafted>
                </div>
              </fieldset>
            );
          })}
          <div className={FIELD_ROW}>
            <Drafted label="Freight (₹, if billed)" evidence={draft?.freightPaise}>
              <input
                name="freight"
                inputMode="decimal"
                defaultValue={paise(draft?.freightPaise)}
                className={HUB_CONTROL}
              />
            </Drafted>
            <Drafted label="GST on freight (₹)" evidence={draft?.freightGstPaise}>
              <input
                name="freightGst"
                inputMode="decimal"
                defaultValue={paise(draft?.freightGstPaise)}
                className={HUB_CONTROL}
              />
            </Drafted>
            <Drafted label="Round-off (₹)" evidence={draft?.roundOffPaise}>
              <input
                name="roundOff"
                inputMode="decimal"
                defaultValue={paise(draft?.roundOffPaise)}
                className={HUB_CONTROL}
              />
            </Drafted>
            <Drafted label="Total (₹)" evidence={draft?.totalPaise}>
              <input
                name="total"
                inputMode="decimal"
                required
                defaultValue={paise(draft?.totalPaise)}
                className={HUB_CONTROL}
              />
            </Drafted>
          </div>
          <label className={cn(CHECK, 'text-sm')}>
            <input type="checkbox" name="checked" className={CHECK_BOX} />
            <span>
              I checked every figure against the document: confirm it now. Unticked, it is saved as
              a draft that counts for nothing until confirmed.
            </span>
          </label>
          <button type="submit" className={hubCta('brand')}>
            Save
          </button>
        </form>
      ) : null}
    </div>
  );
}
