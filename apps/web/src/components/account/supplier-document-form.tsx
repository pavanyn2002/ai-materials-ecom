'use client';
// A business records a supplier's invoice, credit note or quotation it was handed (docs/design/
// invoice-matching.md M6, M9; procurement-screens.md, FS-02): upload the document, have it read if
// wanted (each value drafted with where it was read, marked as read by AI), check and correct
// every figure, and save it as a draft or, ticked, confirmed. The form works by hand whatever the
// reading answers. For an order it bills the purchase order's lines; for a quotation, free rows.
import { cn } from '@brand/site-ui';
import { useActionState, useState, type ReactNode } from 'react';
import {
  readSupplierDocument,
  recordSupplierDocument,
  type ReadState,
} from '../../app/account/(signed-in)/purchases/documents/actions';
import { useT } from '../../i18n/client';
import { accountSupplierDocuments } from '../../i18n/messages/account-supplier-documents';
import {
  DocumentRefused,
  evidenceOf,
  percentOf,
  QUOTATION_ROWS,
  rupeesOf,
  SUPPLIER_DOCUMENT_TYPES,
  uploadDocumentFile,
  type DocumentDraft,
  type DraftValue,
} from '../../lib/account/supplier-documents';
import { CHECK, CHECK_BOX, CONTROL, cta, FIELD, FILE_CONTROL, HINT } from '../ds/styles';

const START: ReadState = { fileId: null, extractionId: null, draft: null, message: null };
const FORM = 'flex min-w-0 flex-col gap-5';
const ROW = 'grid grid-cols-1 gap-4 sm:grid-cols-2';
const LEGEND = 'text-sm font-semibold text-ink';

type UploadKey = 'uploadFile' | 'uploadForbidden' | 'uploadFailed';
type Upload = { state: 'none' } | { state: 'uploading' } | { state: 'failed'; key: UploadKey };

/** The words an upload's refusal shows. */
const uploadKey = (code: string): UploadKey =>
  code === 'document_file' || code === 'MEDIA_TOO_LARGE' || code === 'MEDIA_TYPE_NOT_ALLOWED'
    ? 'uploadFile'
    : code === 'FORBIDDEN' || code === 'forbidden'
      ? 'uploadForbidden'
      : 'uploadFailed';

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
  const t = useT(accountSupplierDocuments);
  const said = evidenceOf(evidence);
  const where = evidence?.page ? t('wherePage', { page: evidence.page }) : t('whereDocument');
  return (
    <label className={FIELD}>
      <span>{label}</span>
      {children}
      {said ? <span className={HINT}>{t(said.key, { ...said.values, where })}</span> : null}
    </label>
  );
}

export interface OrderLine {
  lineNo: number;
  description: string;
  ordered: number;
  unit: string;
}

export function SupplierDocumentForm({
  orgId,
  orderId = null,
  outsidePoId = null,
  lines = [],
  invoices = [],
  attempt,
}: {
  orgId: string;
  /** The order the document bills; none for a quotation. */
  orderId?: string | null;
  /** FG-23 (off-platform-purchases.md O-I1): an outside order the invoice bills instead. */
  outsidePoId?: string | null;
  /** The purchase order's lines an invoice bills. */
  lines?: readonly OrderLine[];
  /** The order's confirmed invoices a credit note may credit. */
  invoices?: readonly { id: string; number: string }[];
  /** The save's idempotency key, made when the page was shown. */
  attempt: string;
}) {
  const t = useT(accountSupplierDocuments);
  const quotation = orderId === null && outsidePoId === null;
  const [fileId, setFileId] = useState<string | null>(null);
  const [upload, setUpload] = useState<Upload>({ state: 'none' });
  const [kind, setKind] = useState<'invoice' | 'credit_note'>('invoice');
  const [read, readAction, reading] = useActionState(readSupplierDocument, START);
  const draft: DocumentDraft | null = read.fileId === fileId ? read.draft : null;
  const value = (v: DraftValue | null | undefined) => v?.value ?? '';
  const paise = (v: DraftValue | null | undefined) => rupeesOf(v?.value);
  const rate = (v: DraftValue | null | undefined) => percentOf(v?.value);

  async function onFile(file: File | undefined) {
    setFileId(null);
    setUpload({ state: 'none' });
    if (!file) return;
    setUpload({ state: 'uploading' });
    try {
      setFileId(await uploadDocumentFile(file, orgId));
      setUpload({ state: 'none' });
    } catch (error) {
      setUpload({
        state: 'failed',
        key: uploadKey(error instanceof DocumentRefused ? error.code : 'upload_failed'),
      });
    }
  }

  const place = (
    <>
      <input type="hidden" name="orgId" value={orgId} />
      {orderId ? <input type="hidden" name="orderId" value={orderId} /> : null}
      {outsidePoId ? <input type="hidden" name="outsidePoId" value={outsidePoId} /> : null}
    </>
  );
  const money = (
    name: string,
    label: string,
    v: DraftValue | null | undefined,
    required = false,
  ) => (
    <Drafted label={label} evidence={v}>
      <input
        className={CONTROL}
        name={name}
        inputMode="decimal"
        required={required}
        defaultValue={paise(v)}
      />
    </Drafted>
  );
  const docKind = quotation ? 'quotation' : kind;

  return (
    <div className={FORM}>
      <div className={ROW}>
        {quotation ? null : (
          <label className={FIELD}>
            <span>{t('kindLabel')}</span>
            <select
              className={CONTROL}
              value={kind}
              onChange={(e) =>
                setKind(e.target.value === 'credit_note' ? 'credit_note' : 'invoice')
              }
            >
              <option value="invoice">{t('kindInvoice')}</option>
              <option value="credit_note" disabled={invoices.length === 0}>
                {t('kindCredit')}
              </option>
            </select>
          </label>
        )}
        <label className={FIELD}>
          <span>{t('fileLabel')}</span>
          <input
            type="file"
            accept={SUPPLIER_DOCUMENT_TYPES.join(',')}
            className={FILE_CONTROL}
            onChange={(e) => void onFile(e.target.files?.[0])}
          />
        </label>
      </div>
      {upload.state === 'uploading' ? (
        <p role="status" className={HINT}>
          {t('uploading')}
        </p>
      ) : null}
      {upload.state === 'failed' ? (
        <p role="alert" className={HINT}>
          {t(upload.key)}
        </p>
      ) : null}
      {fileId ? (
        <form action={readAction} className="flex flex-wrap items-center gap-3">
          {place}
          <input type="hidden" name="fileId" value={fileId} />
          <input type="hidden" name="kind" value={docKind} />
          <button type="submit" className={cta('outline', 'md')} disabled={reading}>
            {reading ? t('reading') : t('readIt')}
          </button>
          <span className={HINT}>{t('readHint')}</span>
        </form>
      ) : null}
      {read.message && read.fileId === fileId ? (
        <p role="status" className={HINT}>
          {t(read.message)}
        </p>
      ) : null}
      {draft ? <p className={HINT}>{t('drafted')}</p> : null}
      {fileId ? (
        <form action={recordSupplierDocument} className={FORM} key={read.extractionId ?? fileId}>
          {place}
          <input type="hidden" name="attempt" value={attempt} />
          <input type="hidden" name="fileId" value={fileId} />
          <input type="hidden" name="kind" value={docKind} />
          {draft && read.extractionId ? (
            <input type="hidden" name="extractionId" value={read.extractionId} />
          ) : null}
          {kind === 'credit_note' && !quotation ? (
            <label className={FIELD}>
              <span>{t('againstLabel')}</span>
              <select name="againstId" className={CONTROL} required>
                {invoices.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.number}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className={ROW}>
            <Drafted label={t('numberLabel')} evidence={draft?.number}>
              <input
                className={CONTROL}
                name="number"
                required
                maxLength={40}
                defaultValue={value(draft?.number)}
              />
            </Drafted>
            <Drafted label={t('dateLabel')} evidence={draft?.issuedOn}>
              <input
                className={CONTROL}
                name="issuedOn"
                type="date"
                required
                defaultValue={value(draft?.issuedOn)}
              />
            </Drafted>
            {quotation ? (
              <Drafted label={t('validUntilLabel')} evidence={draft?.validUntil}>
                <input
                  className={CONTROL}
                  name="validUntil"
                  type="date"
                  defaultValue={value(draft?.validUntil)}
                />
              </Drafted>
            ) : null}
            <Drafted label={t('supplierNameLabel')} evidence={draft?.supplierName}>
              <input
                className={CONTROL}
                name="supplierName"
                maxLength={200}
                defaultValue={value(draft?.supplierName)}
              />
            </Drafted>
            <Drafted label={t('gstinLabel')} evidence={draft?.supplierGstin}>
              <input
                className={CONTROL}
                name="supplierGstin"
                maxLength={15}
                defaultValue={value(draft?.supplierGstin)}
              />
            </Drafted>
          </div>
          {quotation
            ? Array.from({ length: QUOTATION_ROWS }, (_, i) => {
                const n = i + 1;
                const d = draft?.lines[i];
                return (
                  <fieldset key={n} className="flex min-w-0 flex-col gap-2">
                    <legend className={LEGEND}>{t('rowLegend', { n })}</legend>
                    <div className={ROW}>
                      <Drafted label={t('descriptionLabel')} evidence={d?.description}>
                        <input
                          className={CONTROL}
                          name={`description-${n}`}
                          maxLength={300}
                          required={n === 1}
                          defaultValue={value(d?.description)}
                        />
                      </Drafted>
                      <Drafted label={t('quantityLabel')} evidence={d?.quantity}>
                        <input
                          className={CONTROL}
                          name={`quantity-${n}`}
                          inputMode="decimal"
                          required={n === 1}
                          defaultValue={value(d?.quantity)}
                        />
                      </Drafted>
                      <Drafted label={t('unitLabel')} evidence={d?.unit}>
                        <input
                          className={CONTROL}
                          name={`unit-${n}`}
                          maxLength={20}
                          defaultValue={value(d?.unit)}
                        />
                      </Drafted>
                      {money(`taxable-${n}`, t('taxableLabel'), d?.taxablePaise, n === 1)}
                      <Drafted label={t('rateLabel')} evidence={d?.gstRateBps}>
                        <input
                          className={CONTROL}
                          name={`rate-${n}`}
                          inputMode="decimal"
                          required={n === 1}
                          defaultValue={rate(d?.gstRateBps)}
                        />
                      </Drafted>
                      {money(`gst-${n}`, t('gstLabel'), d?.gstPaise, n === 1)}
                    </div>
                  </fieldset>
                );
              })
            : lines.map((l) => {
                const d = draft?.lines.find((x) => x.lineNo === l.lineNo);
                return (
                  <fieldset key={l.lineNo} className="flex min-w-0 flex-col gap-2">
                    <legend className={LEGEND}>
                      {t('lineLegend', {
                        n: l.lineNo,
                        item: l.description,
                        ordered: l.ordered,
                        unit: l.unit,
                      })}
                    </legend>
                    {d?.source ? (
                      <span className={HINT}>{t('readFrom', { words: d.source })}</span>
                    ) : null}
                    <div className={ROW}>
                      <Drafted label={t('quantityBilled')} evidence={d?.quantity}>
                        <input
                          className={CONTROL}
                          name={`quantity-${l.lineNo}`}
                          inputMode="numeric"
                          pattern="[0-9]*"
                          defaultValue={value(d?.quantity)}
                        />
                      </Drafted>
                      {money(`taxable-${l.lineNo}`, t('taxableLabel'), d?.taxablePaise)}
                      <Drafted label={t('rateLabel')} evidence={d?.gstRateBps}>
                        <input
                          className={CONTROL}
                          name={`rate-${l.lineNo}`}
                          inputMode="decimal"
                          defaultValue={rate(d?.gstRateBps)}
                        />
                      </Drafted>
                      {money(`gst-${l.lineNo}`, t('gstLabel'), d?.gstPaise)}
                    </div>
                  </fieldset>
                );
              })}
          <div className={ROW}>
            {money('freight', t('freightLabel'), draft?.freightPaise)}
            {money('freightGst', t('freightGstLabel'), draft?.freightGstPaise)}
            {money('roundOff', t('roundOffLabel'), draft?.roundOffPaise)}
            {money('total', t('totalLabel'), draft?.totalPaise, true)}
          </div>
          <label className={cn(CHECK, 'text-sm')}>
            <input type="checkbox" name="checked" className={CHECK_BOX} />
            <span>{t('checkedLabel')}</span>
          </label>
          <button type="submit" className={cn(cta('brand', 'md'), 'self-start')}>
            {t('save')}
          </button>
        </form>
      ) : null}
    </div>
  );
}
