'use client';
// Finishing a BOQ upload that stopped part-way (docs/design/boq.md §4, B6; TD-02): the buyer chooses
// the same file again; it is read here, in the browser, as it was the first time, and only the rows
// after those core-api has are sent, a batch at a time. A file with another number of rows is not
// the one uploaded, and is refused before anything is sent. In the site's look (TF-UI-40).
import { Alert, cn } from '@brand/site-ui';
import { useState, type ChangeEvent } from 'react';
import { addBoqBatch } from '../../app/account/(signed-in)/boqs/actions';
import {
  readBoqFile,
  sameKeptRows,
  type BoqFile,
  type KeptSource,
  type WorkbookSheets,
} from '../../lib/account/boq-file';
import { sendBatches } from '../../lib/account/boq-upload';
import { boqErrorText } from '../../lib/account/boqs';
import { useLocale, useT } from '../../i18n/client';
import { tradeBoqs } from '../../i18n/messages/trade-boqs';
import { cta, FIELD, FILE_CONTROL, HINT } from '../ds/styles';

async function readWorkbook(file: Blob): Promise<WorkbookSheets> {
  const { default: readAll } = await import('read-excel-file/browser');
  return (await readAll(file)) as unknown as WorkbookSheets;
}

export function BoqResume({
  boqId,
  kept,
  expected,
  keptSources,
  limits,
}: {
  boqId: string;
  kept: number;
  expected: number;
  /** The kept rows' sources, in order: the chosen file must have the same rows first. */
  keptSources: readonly (KeptSource | null)[];
  limits: { maxRows: number; batchRows: number };
}) {
  const t = useT(tradeBoqs);
  const locale = useLocale();
  const [file, setFile] = useState<BoqFile | null>(null);
  const [state, setState] = useState<
    { kind: 'idle' } | { kind: 'sending'; sent: number } | { kind: 'stopped'; problem: string }
  >({ kind: 'idle' });

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0];
    setFile(
      chosen ? await readBoqFile(chosen, readWorkbook, locale, { maxRows: limits.maxRows }) : null,
    );
  }

  const rows = file && !file.problem ? file.rows : [];
  const sameFile = rows.length === expected && sameKeptRows(rows, keptSources);

  async function resume() {
    setState({ kind: 'sending', sent: kept });
    const sent = await sendBatches(addBoqBatch, boqId, rows, kept, limits.batchRows, (n) =>
      setState({ kind: 'sending', sent: n }),
    );
    if (!sent.ok) {
      return setState({
        kind: 'stopped',
        problem: boqErrorText(sent.error, locale, limits.maxRows) ?? '',
      });
    }
    window.location.assign(`/account/boqs/${boqId}?notice=boq_made`);
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <label className={FIELD}>
        <span>{t('resumeFile')}</span>
        <input
          className={FILE_CONTROL}
          type="file"
          accept=".xlsx,.csv,.tsv,.txt,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => void choose(e)}
        />
      </label>
      {file?.problem ? (
        <Alert tone="danger">{t('cannotUse', { problem: file.problem })}</Alert>
      ) : null}
      {file && !file.problem && !sameFile ? (
        <Alert tone="danger">{t('resumeWrongFile', { n: rows.length, expected })}</Alert>
      ) : null}
      {state.kind === 'sending' ? (
        <p role="status" className={HINT}>
          {t('sending', { sent: state.sent, total: expected })}
        </p>
      ) : null}
      {state.kind === 'stopped' ? <Alert tone="danger">{state.problem}</Alert> : null}
      <button
        type="button"
        className={cn(cta('signal', 'md'), 'self-start')}
        disabled={!sameFile || state.kind === 'sending'}
        onClick={() => void resume()}
      >
        {t('resumeSend', { n: expected - kept })}
      </button>
    </div>
  );
}
