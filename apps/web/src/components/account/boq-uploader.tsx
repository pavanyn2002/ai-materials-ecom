'use client';
// Uploading a BOQ (docs/design/boq.md §7, Q1, B6, B7; TD-02): the workbook (every sheet) or CSV is
// read here, in the buyer's browser, never on a server; rows pasted from Excel are read the same way.
// The rows that can be sent are counted, the row limit in force is shown, rows to review on the next
// page (quantities that read two ways, headings) are said, and each refused row is said in words
// with its sheet before anything is sent. Up to a batch, the form carries the rows as JSON in a
// hidden field, which the server action checks again; a larger BOQ goes in batches, each confirmed
// before the next, so a dropped connection resumes from the BOQ's page. The chosen file may be kept
// with the BOQ for the buyer alone (B6). A PDF is not read here: the buyer may have the AI read it
// into draft rows they review (B9, boq-pdf-reader.tsx), or type or paste the rows. In the site's
// look (TF-UI-40).
import { Alert, cn } from '@brand/site-ui';
import Link from 'next/link';
import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { addBoqBatch, postBoq, startBoq } from '../../app/account/(signed-in)/boqs/actions';
import {
  MAX_BOQ_NAME,
  readBoqFile,
  readBoqText,
  sourceTypeOf,
  type BoqFile,
  type WorkbookSheets,
} from '../../lib/account/boq-file';
import type { BoqOwnerChoice } from '../../lib/account/boq-owners';
import { isBoqPdf } from '../../lib/account/boq-pdf';
import { sendBatches, uploadBoqFile } from '../../lib/account/boq-upload';
import { boqErrorText } from '../../lib/account/boqs';
import { useLocale, useT } from '../../i18n/client';
import { tradeBoqs } from '../../i18n/messages/trade-boqs';
import { CHECK, CHECK_BOX, CONTROL, cta, FIELD, FILE_CONTROL, HINT, TEXT_LINK } from '../ds/styles';
import { OwnerFields } from './boq-owner-fields';
import { BoqPdfReader } from './boq-pdf-reader';

/** account/ds.tsx's CHOICE, rebuilt here: that module is the server's. */
const CHOICE = cn(CHECK, 'min-h-10 min-w-0 py-1');

/** The limits in force (public settings): rows a BOQ holds, rows a batch carries, days kept. */
export interface BoqUploadLimits {
  maxRows: number;
  batchRows: number;
  sourceDays: number;
}

/** `read-excel-file` loads only when a workbook is chosen, and only in the browser: every sheet. */
async function readWorkbook(file: Blob): Promise<WorkbookSheets> {
  const { default: readAll } = await import('read-excel-file/browser');
  // Its types say `typeof Date` for a date cell; it gives a Date.
  return (await readAll(file)) as unknown as WorkbookSheets;
}

/** The pasted sheet's format: the header row the reader looks for, then a row. */
// i18n-ignore: the sheet's format (the column names boq-file reads), not prose
const PASTE_EXAMPLE =
  'item\tsize\tquantity\tunit\troom\nFloor tile\t600x600 mm\t186\tsq ft\tBathroom';

export function BoqPreview({ file }: { file: BoqFile }) {
  const t = useT(tradeBoqs);
  if (file.problem) {
    return <Alert tone="danger">{t('cannotUse', { problem: file.problem })}</Alert>;
  }
  const toReview = file.review.ambiguous + file.review.headings;
  return (
    <div
      role="status"
      className="flex flex-col gap-2 rounded-container border border-info-border bg-info-bg p-4 text-sm text-info-fg"
    >
      <p className="font-medium">
        {file.refused.length > 0
          ? t('readyRefused', { n: file.rows.length, refused: file.refused.length })
          : t('ready', { n: file.rows.length })}
      </p>
      {file.sheets.length > 0 ? (
        <ul aria-label={t('sheetsLabel')} className="flex list-disc flex-col gap-1 pl-5">
          {file.sheets.map((s) => (
            <li key={s.name}>
              {s.read
                ? t('sheetRead', { name: s.name, n: s.rows })
                : t('sheetPassed', { name: s.name })}
            </li>
          ))}
        </ul>
      ) : null}
      {toReview > 0 ? (
        <p>
          {t('toReview', {
            n: toReview,
            ambiguous: file.review.ambiguous,
            headings: file.review.headings,
          })}
        </p>
      ) : null}
      {file.refused.length > 0 ? (
        <ul aria-label={t('refusedLabel')} className="flex list-disc flex-col gap-1 pl-5">
          {file.refused.map((r) => (
            <li key={`${r.sheet ?? ''}:${r.line}`}>
              {r.sheet
                ? t('refusedRowSheet', { sheet: r.sheet, line: r.line, problem: r.problem })
                : t('refusedRow', { line: r.line, problem: r.problem })}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

type Sending =
  | { state: 'idle' }
  | { state: 'sending'; sent: number; total: number }
  | { state: 'stopped'; problem: string; boqId: string | null; kept: number; total: number };

/**
 * B6: the chosen file kept for the buyer, when they leave the box ticked. Each upload is the
 * latest choice's or ignored: a slow upload of an earlier file never lands on a later one.
 */
function useKeptFile() {
  const [keep, setKeep] = useState(true);
  const [kept, setKept] = useState<{ id: string | null; busy: boolean; failed: boolean }>({
    id: null,
    busy: false,
    failed: false,
  });
  const latest = useRef(0);
  async function keepFile(picked: File | null, wanted: boolean) {
    latest.current += 1;
    const ticket = latest.current;
    const type = picked ? sourceTypeOf(picked.name) : null;
    if (!picked || !type || !wanted) return setKept({ id: null, busy: false, failed: false });
    setKept({ id: null, busy: true, failed: false });
    const id = await uploadBoqFile(picked, type);
    if (ticket !== latest.current) return;
    setKept({ id, busy: false, failed: id === null });
  }
  return { keep, setKeep, kept, keepFile };
}

export function BoqUploader({
  attempt,
  limits,
  owner = null,
}: {
  attempt: string;
  limits: BoqUploadLimits;
  /** B11: the business (and site) it is made for; none for the customer's own. */
  owner?: BoqOwnerChoice | null;
}) {
  const t = useT(tradeBoqs);
  const locale = useLocale();
  const [file, setFile] = useState<BoqFile | null>(null);
  const [picked, setPicked] = useState<File | null>(null);
  const [pdf, setPdf] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [sending, setSending] = useState<Sending>({ state: 'idle' });
  const source = useKeptFile();

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0] ?? null;
    setPicked(chosen);
    const isPdf = chosen !== null && isBoqPdf(chosen);
    setPdf(isPdf ? chosen : null);
    if (!chosen) return setFile(null);
    if (!name) setName(chosen.name.replace(/\.[a-z]+$/i, '').slice(0, MAX_BOQ_NAME));
    // B9: a PDF is read by the AI when the buyer asks (and kept with the BOQ it makes), not here.
    if (isPdf) {
      setFile(null);
      return source.keepFile(null, false);
    }
    setFile(await readBoqFile(chosen, readWorkbook, locale, { maxRows: limits.maxRows }));
    await source.keepFile(chosen, source.keep);
  }

  const rows = file && !file.problem ? file.rows : [];
  const batched = rows.length > limits.batchRows;

  /** B6: the first batch makes the BOQ, the rest follow in turn; the BOQ's page on success. */
  async function sendInBatches(event: FormEvent<HTMLFormElement>) {
    if (!batched) return;
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    form.set('rows', JSON.stringify(rows.slice(0, limits.batchRows)));
    form.set('expectedRows', String(rows.length));
    setSending({ state: 'sending', sent: 0, total: rows.length });
    const first = await startBoq(form);
    const stop = (problem: string, boqId: string | null, kept: number) =>
      setSending({ state: 'stopped', problem, boqId, kept, total: rows.length });
    if (!first.ok) return stop(first.error, null, 0);
    const sent = await sendBatches(addBoqBatch, first.id, rows, first.kept, limits.batchRows, (n) =>
      setSending({ state: 'sending', sent: n, total: rows.length }),
    );
    if (!sent.ok) return stop(sent.error, first.id, sent.kept);
    window.location.assign(`/account/boqs/${first.id}?notice=boq_made`);
  }

  const busy = sending.state === 'sending' || source.kept.busy;
  return (
    <form
      action={postBoq}
      onSubmit={(e) => void sendInBatches(e)}
      className="flex min-w-0 flex-col gap-5"
    >
      <input type="hidden" name="attempt" value={attempt} />
      <OwnerFields owner={owner} />
      <input type="hidden" name="rows" value={batched ? '[]' : JSON.stringify(rows)} />
      {source.kept.id && source.keep ? (
        <input type="hidden" name="sourceMediaId" value={source.kept.id} />
      ) : null}
      <label className={FIELD}>
        <span>{t('nameLabel')}</span>
        <input
          className={CONTROL}
          name="name"
          required
          maxLength={MAX_BOQ_NAME}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('namePlaceholder')}
        />
      </label>
      <label className={FIELD}>
        <span>{t('fileLabel')}</span>
        <input
          className={FILE_CONTROL}
          type="file"
          accept=".xlsx,.csv,.tsv,.txt,.pdf,text/csv,text/plain,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => void choose(e)}
        />
      </label>
      {pdf ? (
        <BoqPdfReader
          file={pdf}
          name={name}
          owner={owner}
          sourceDays={limits.sourceDays}
          maxRows={limits.maxRows}
        />
      ) : null}
      <label className={cn(CHOICE, pdf && 'hidden')}>
        <input
          className={CHECK_BOX}
          type="checkbox"
          checked={source.keep}
          onChange={(e) => {
            source.setKeep(e.target.checked);
            void source.keepFile(picked, e.target.checked);
          }}
        />
        <span>{t('keepFile', { days: limits.sourceDays })}</span>
      </label>
      {source.kept.busy ? <p className={HINT}>{t('keeping')}</p> : null}
      {source.kept.failed ? <Alert tone="warning">{t('keepFailed')}</Alert> : null}
      <label className={FIELD}>
        <span>{t('pasteLabel')}</span>
        <textarea
          className={cn(CONTROL, 'font-mono')}
          rows={6}
          spellCheck={false}
          placeholder={PASTE_EXAMPLE}
          onChange={(e) => {
            setPicked(null);
            setPdf(null);
            void source.keepFile(null, false);
            setFile(
              e.target.value.trim()
                ? readBoqText(e.target.value, locale, { maxRows: limits.maxRows })
                : null,
            );
          }}
        />
      </label>
      <p className={HINT}>{t('columnsHint', { max: limits.maxRows })}</p>
      {file ? <BoqPreview file={file} /> : null}
      {batched ? (
        <p className={HINT}>{t('inBatches', { n: rows.length, batch: limits.batchRows })}</p>
      ) : null}
      {sending.state === 'sending' ? (
        <p role="status" className={HINT}>
          {t('sending', { sent: sending.sent, total: sending.total })}
        </p>
      ) : null}
      {sending.state === 'stopped' ? (
        <Alert tone="danger">
          {t('sendStopped', {
            kept: sending.kept,
            total: sending.total,
            problem: boqErrorText(sending.problem, locale, limits.maxRows) ?? '',
          })}{' '}
          {sending.boqId ? (
            <Link href={`/account/boqs/${sending.boqId}`} className={TEXT_LINK}>
              {t('openBoq')}
            </Link>
          ) : null}
        </Alert>
      ) : null}
      <button
        type="submit"
        className={cn(cta('signal', 'lg'), 'self-start')}
        disabled={rows.length === 0 || busy}
      >
        {rows.length > 0 ? t('makeFrom', { n: rows.length }) : t('make')}
      </button>
    </form>
  );
}
