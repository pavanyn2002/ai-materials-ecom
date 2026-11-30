'use client';
// Many prices at once (materials-orders.md §5: up to 500 per request): pasted from a spreadsheet
// or read from a .csv file, checked line by line as it is typed, and sent only when every line
// reads. The current list can be copied in to change and send back.
// In the admin's look (TF-UI-40): the kit's controls, the problems and the outcome in alerts.
import { useActionState, useId, useMemo, useState } from 'react';
import {
  Alert,
  CODE,
  FIELD,
  FIELD_ERROR,
  FILE_CONTROL,
  HINT,
  OPS_CONTROL,
} from '../../../../components/ds';
import { Button } from '../../../../components/kit';
import { CSV_COLUMNS, MAX_PRICE_ITEMS, parsePriceCsv } from '../../../../lib/price-list';
import { savePriceCsv, type CsvResult } from './actions';

/** A .csv file read in the browser; a few hundred lines are a few kilobytes. */
const MAX_FILE_BYTES = 512 * 1024;

/** The lines' box: the admin's control, tall, in a fixed-width face so columns line up. */
// i18n-ignore: class names
const CSV_BOX = `${OPS_CONTROL} min-h-48 py-2 font-mono text-xs`;

/** A field's label over its control. */
// i18n-ignore: class names
const FIELD_BOX = 'flex min-w-0 flex-col gap-1.5';

/** The lines that do not read, as a bulleted list in the danger wash. */
// i18n-ignore: class names
const PROBLEMS =
  'rounded-control border-danger-border bg-danger-bg text-danger-fg flex list-disc flex-col gap-0.5 border py-2 ps-8 pe-3 text-sm';

export function CsvUpload({
  sellerOrgId,
  city,
  currentCsv,
}: {
  sellerOrgId: string;
  city: string;
  currentCsv: string;
}) {
  const [result, action, pending] = useActionState<CsvResult | null, FormData>(savePriceCsv, null);
  const [text, setText] = useState('');
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const ids = { box: useId(), help: useId(), file: useId() };
  const check = useMemo(() => (text.trim() ? parsePriceCsv(text) : null), [text]);
  const problems = check?.problems ?? [];

  async function readFile(file: File | undefined) {
    setFileProblem(null);
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setFileProblem('That file is larger than 512 KB; split the list.');
      return;
    }
    setText(await file.text());
  }

  return (
    <form action={action} className="flex min-w-0 flex-col gap-4">
      <input type="hidden" name="sellerOrgId" value={sellerOrgId} />
      <input type="hidden" name="city" value={city} />
      <p id={ids.help} className={HINT}>
        One item per line: <code className={CODE}>{CSV_COLUMNS.join(', ')}</code>. Prices are rupees
        per unit, excluding GST, with delivery in {city} included. Minimum and status may be left
        empty (1, active). Up to {MAX_PRICE_ITEMS} lines. Items are keyed by catalogue variant id,
        not by SKU.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <div className={`${FIELD_BOX} w-full sm:w-auto sm:flex-1`}>
          <label htmlFor={ids.file} className={FIELD}>
            Read a .csv file
          </label>
          <input
            id={ids.file}
            type="file"
            accept=".csv,text/csv,text/plain"
            className={FILE_CONTROL}
            onChange={(event) => void readFile(event.target.files?.[0])}
          />
        </div>
        {currentCsv && (
          <Button size="sm" variant="ghost" onClick={() => setText(currentCsv)}>
            Copy the current list in
          </Button>
        )}
      </div>
      {fileProblem && (
        <p className={FIELD_ERROR} role="alert">
          {fileProblem}
        </p>
      )}
      <div className={FIELD_BOX}>
        <label htmlFor={ids.box} className={FIELD}>
          Price list lines
        </label>
        <textarea
          id={ids.box}
          name="csv"
          className={CSV_BOX}
          rows={10}
          spellCheck={false}
          aria-describedby={ids.help}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={`${CSV_COLUMNS.join(',')}\nvar_…,450,BAG,10,active`}
        />
      </div>
      <p className="text-sm font-medium text-ink" role="status" aria-live="polite">
        {check
          ? problems.length === 0
            ? `${check.items.length} ${check.items.length === 1 ? 'line reads' : 'lines read'} correctly.`
            : `${problems.length} ${problems.length === 1 ? 'problem' : 'problems'} to fix before sending.`
          : 'Paste lines or read a file to check them.'}
      </p>
      {problems.length > 0 && (
        <ul className={PROBLEMS}>
          {problems.slice(0, 50).map((p, i) => (
            <li key={`${p.line}-${i}`}>
              {p.line > 0 ? `Line ${p.line}: ` : ''}
              {p.message}
            </li>
          ))}
          {problems.length > 50 && <li>…and {problems.length - 50} more.</li>}
        </ul>
      )}
      {result && (
        <Alert tone={result.ok ? 'success' : 'danger'}>
          <strong>{result.ok ? 'Done.' : 'Not done.'}</strong> {result.message}
        </Alert>
      )}
      <div>
        <Button type="submit" loading={pending} disabled={!check || problems.length > 0}>
          Send {check?.items.length ?? 0} {check?.items.length === 1 ? 'item' : 'items'}
        </Button>
      </div>
    </form>
  );
}
