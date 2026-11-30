'use client';
// Importing a GSTR-2B (docs/design/gstr2b-reconciliation.md G-I1, §6; FG-29): the period and the
// portal's file. JSON and CSV are sent as their text; an Excel workbook is read here, in the
// buyer's browser, and its GSTR-2B sheets sent as CSV, as the BOQ upload reads workbooks. The
// files go as JSON to web's own route (server actions are held at 1 MB), with this attempt's id so
// a retry never imports twice; core-api checks the GSTIN, the period and the totals.
import { Alert } from '@brand/site-ui';
import { useState, type FormEvent } from 'react';
import { useT } from '../../i18n/client';
import { tradeGstr2b } from '../../i18n/messages/trade-gstr2b';
import {
  fileKindOf,
  gstr2bPeriodHref,
  gstr2bUploadHref,
  MAX_FILE_BYTES,
  REFUSALS,
  workbookFiles,
  type Cell,
} from '../../lib/account/gstr2b';
import { CONTROL, cta, FIELD, FILE_CONTROL, HINT } from '../ds/styles';

/** `read-excel-file` loads only when a workbook is chosen, and only in the browser. */
async function readWorkbook(file: Blob) {
  const { default: readAll } = await import('read-excel-file/browser');
  // Its types say `typeof Date` for a date cell; it gives a Date.
  return (await readAll(file)) as unknown as { sheet: string; data: Cell[][] }[];
}

export function Gstr2bUpload({
  orgId,
  attempt,
  defaultPeriod,
}: {
  orgId: string;
  attempt: string;
  defaultPeriod: string;
}) {
  const t = useT(tradeGstr2b);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const say = (code: string) =>
    setProblem(
      t(
        (REFUSALS as readonly string[]).includes(code)
          ? (`refusal.${code}` as 'refusal.GENERIC')
          : 'refusal.GENERIC',
      ),
    );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const period = String(form.get('period') ?? '');
    const file = form.get('file');
    if (!(file instanceof File) || file.size === 0) return say('FILE_UNREADABLE');
    if (file.size > MAX_FILE_BYTES) return say('FILE_TOO_LARGE');
    const kind = fileKindOf(file.name);
    if (!kind) return say('FILE_UNREADABLE');
    setBusy(true);
    setProblem(null);
    try {
      const files =
        kind === 'xlsx'
          ? workbookFiles(await readWorkbook(file))
          : [{ name: file.name.slice(0, 100), format: kind, content: await file.text() }];
      if (files.length === 0) return say('NO_SHEETS');
      const res = await fetch(gstr2bUploadHref(orgId), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ period, attempt, files }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) return say(body?.error ?? 'GENERIC');
      window.location.assign(gstr2bPeriodHref(orgId, period));
    } catch {
      say('FILE_UNREADABLE');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex min-w-0 flex-col gap-4" aria-busy={busy}>
      {problem ? <Alert tone="danger">{problem}</Alert> : null}
      <label className={FIELD}>
        <span>{t('periodLabel')}</span>
        <input
          className={CONTROL}
          type="month"
          name="period"
          required
          defaultValue={defaultPeriod}
          max={defaultPeriod}
        />
      </label>
      <label className={FIELD}>
        <span>{t('fileLabel')}</span>
        <input
          className={FILE_CONTROL}
          type="file"
          name="file"
          required
          accept=".json,.xlsx,.csv,application/json,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        />
        <span className={HINT}>{t('fileHint')}</span>
      </label>
      <button type="submit" className={`${cta('brand', 'md')} self-start`} disabled={busy}>
        {busy ? t('uploading') : t('upload')}
      </button>
    </form>
  );
}
