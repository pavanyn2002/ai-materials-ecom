'use client';
// A seller's offers from a file (docs/design/offers.md §4): pasted or read from a .csv, checked as a
// dry run first, then applied; core-api reports every row, and a bad row never blocks the rest.
// The seller's located offers can be copied in to change and send back.
// In the admin's look (TF-UI-40): the kit's controls, the outcome in an alert, the rows in a
// boxed table.
import { useActionState, useId, useState } from 'react';
import {
  Alert,
  CHECK,
  CHECK_BOX,
  CODE,
  FIELD,
  FIELDSET,
  FIELD_ERROR,
  FILE_CONTROL,
  HINT,
  LEGEND,
  OPS_CONTROL,
} from '../../../../components/ds';
import { Badge, Button, TableScroll } from '../../../../components/kit';
import { MAX_SYNC_BYTES, MAX_SYNC_ROWS, OUTCOMES, SYNC_COLUMNS } from '../../../../lib/offers';
import { syncOffers, type SyncState } from './actions';

/** The rows' box: the admin's control, tall, in a fixed-width face so columns line up. */
// i18n-ignore: class names
const CSV_BOX = `${OPS_CONTROL} min-h-48 py-2 font-mono text-xs`;

/** A field's label over its control. */
// i18n-ignore: class names
const FIELD_BOX = 'flex min-w-0 flex-col gap-1.5';

export function OfferSync({
  sellerOrgId,
  currentCsv,
}: {
  sellerOrgId: string;
  currentCsv: string;
}) {
  const [state, action, pending] = useActionState<SyncState | null, FormData>(syncOffers, null);
  const [text, setText] = useState('');
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const ids = { box: useId(), help: useId(), file: useId() };

  async function readFile(file: File | undefined) {
    setFileProblem(null);
    if (!file) return;
    if (file.size > MAX_SYNC_BYTES) {
      setFileProblem('That file is larger than 256 KB; split it.');
      return;
    }
    setText(await file.text());
  }

  return (
    <form action={action} className="flex min-w-0 flex-col gap-4">
      <input type="hidden" name="sellerOrgId" value={sellerOrgId} />
      <p id={ids.help} className={HINT}>
        A header row names the columns: <code className={CODE}>sku</code>,{' '}
        <code className={CODE}>location_code</code> and <code className={CODE}>price</code>, and any
        of <code className={CODE}>{SYNC_COLUMNS.slice(3).join(', ')}</code>. The price is rupees per
        unit excluding GST; the MRP is the printed price, GST included. Each row is the offer’s
        whole state: an empty stock means not tracked, empty lead days mean 1. Up to {MAX_SYNC_ROWS}{' '}
        rows; offers not in the file stay as they are.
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
            Copy the current offers in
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
          Offer rows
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
          placeholder={`${SYNC_COLUMNS.join(',')}\nTILE-600-GRY,BLR-1,950,1180,40,2,1,,BOX,10,active`}
        />
      </div>
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>What to do</legend>
        <label className={CHECK}>
          <input type="radio" name="mode" value="check" defaultChecked className={CHECK_BOX} />
          <span>Check the file: save nothing, report each row</span>
        </label>
        <label className={CHECK}>
          <input type="radio" name="mode" value="apply" className={CHECK_BOX} />
          <span>Apply the rows that are valid</span>
        </label>
      </fieldset>
      {state && (
        <Alert tone={state.ok ? 'success' : 'danger'}>
          <strong>
            {state.ok ? 'Done.' : state.results.length ? 'Some rows need fixing.' : 'Not done.'}
          </strong>{' '}
          {state.message}
        </Alert>
      )}
      <div>
        <Button type="submit" loading={pending} disabled={!text.trim()}>
          Send the file
        </Button>
      </div>
      {state && state.results.length > 0 && <SyncResults state={state} />}
    </form>
  );
}

/** What the file would do or did, one row of it a row of the table. */
function SyncResults({ state }: { state: SyncState }) {
  const title = state.dryRun ? 'What the file would do' : 'What the file did';
  return (
    <TableScroll label={`${title}, row by row`} className="rounded-control border border-border">
      <table>
        <caption>{title}, row by row</caption>
        <thead>
          <tr>
            <th scope="col" data-align="end">
              Line
            </th>
            <th scope="col">SKU</th>
            <th scope="col">Location</th>
            <th scope="col">Outcome</th>
            <th scope="col">Problems</th>
          </tr>
        </thead>
        <tbody>
          {state.results.map((row) => (
            <tr key={row.line}>
              <td data-align="end">{row.line}</td>
              <td>
                <code className={CODE}>{row.sku}</code>
              </td>
              <td>{row.locationCode}</td>
              <td>
                <Badge tone={OUTCOMES[row.outcome].tone}>{OUTCOMES[row.outcome].label}</Badge>
              </td>
              <td>
                {row.problems.length === 0 ? (
                  <span className={HINT}>None</span>
                ) : (
                  <ul className="flex list-disc flex-col gap-0.5 ps-4">
                    {row.problems.map((p, i) => (
                      <li key={`${p.code}-${i}`}>{p.message}</li>
                    ))}
                  </ul>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}
