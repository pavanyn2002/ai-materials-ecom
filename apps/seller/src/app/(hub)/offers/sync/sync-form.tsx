'use client';
// The seller's offers from a file (offers.md §4; offers-marketing-screens.md): pasted or read
// from a .csv, checked first (nothing saved), then applied; core-api reports every row, and a bad
// row never blocks the rest. The seller's offers at its pickup addresses can be copied in to
// change and send back. In the look of Seller Hub's other file forms (TF-UI-40).
import { useActionState, useId, useState } from 'react';
import {
  CELL_MAIN,
  CELL_SUB,
  CHECK,
  CHECK_BOX,
  CODE,
  Done,
  FIELD,
  FIELDSET,
  FORM,
  HINT,
  HUB_CONTROL,
  HUB_FILE_CONTROL,
  LEGEND,
  NotDone,
  StateBadge,
  Surface,
  TABLE,
  TableBox,
  cn,
  hubCta,
} from '../../../../components/ds';
import {
  MAX_SYNC_BYTES,
  MAX_SYNC_ROWS,
  SYNC_COLUMNS,
  SYNC_OUTCOMES,
  type SyncState,
} from '../../../../lib/offer-sync';
import { syncOffers } from './actions';

/** The rows' box: a tall control in a fixed-width face so the columns line up. */
// i18n-ignore: class names
const CSV_BOX = cn(HUB_CONTROL, 'min-h-48 py-2 font-mono text-xs');

export function OfferSyncForm({ currentCsv }: { currentCsv: string }) {
  const [state, action, pending] = useActionState<SyncState | null, FormData>(syncOffers, null);
  const [text, setText] = useState('');
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const ids = { box: useId(), help: useId() };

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
    <>
      <Surface>
        <form action={action} className={FORM}>
          <p id={ids.help} className={HINT}>
            A header row names the columns: <code className={CODE}>sku</code>,{' '}
            <code className={CODE}>location_code</code> and <code className={CODE}>price</code>, and
            any of <code className={CODE}>{SYNC_COLUMNS.slice(3).join(', ')}</code>. The price is
            rupees a unit without GST; the MRP is the printed price with GST. Each row is the
            offer’s whole state: an empty stock means not tracked, empty lead days mean 1. Up to{' '}
            {MAX_SYNC_ROWS} rows; offers not in the file stay as they are.
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <label className={cn(FIELD, 'w-full sm:w-auto sm:flex-1')}>
              <span>Read a .csv file</span>
              <input
                type="file"
                accept=".csv,text/csv,text/plain"
                className={HUB_FILE_CONTROL}
                onChange={(event) => void readFile(event.target.files?.[0])}
              />
            </label>
            {currentCsv ? (
              <button
                type="button"
                className={hubCta('ghost', 'sm')}
                onClick={() => setText(currentCsv)}
              >
                Copy your offers in
              </button>
            ) : null}
          </div>
          <NotDone text={fileProblem ?? undefined} />
          <label htmlFor={ids.box} className={FIELD}>
            <span>Offer rows</span>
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
          </label>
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
          {state ? (
            state.ok ? (
              <Done text={state.message} />
            ) : (
              <NotDone text={state.message} />
            )
          ) : null}
          <div>
            <button
              type="submit"
              className={hubCta('brand')}
              disabled={pending || !text.trim()}
              aria-busy={pending || undefined}
            >
              {pending ? 'Sending…' : 'Send the file'}
            </button>
          </div>
        </form>
      </Surface>
      {state && state.results.length > 0 ? <SyncResults state={state} /> : null}
    </>
  );
}

/** What the file would do or did, one row of it a row of the table. */
function SyncResults({ state }: { state: SyncState }) {
  const title = state.dryRun ? 'What the file would do' : 'What the file did';
  return (
    <TableBox label={`${title}, row by row`}>
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>{title}, row by row</caption>
        <thead>
          <tr>
            <th scope="col" className={cn(TABLE.th, 'text-right')}>
              Line
            </th>
            <th scope="col" className={TABLE.th}>
              Offer
            </th>
            <th scope="col" className={TABLE.th}>
              Outcome
            </th>
            <th scope="col" className={TABLE.th}>
              Problems
            </th>
          </tr>
        </thead>
        <tbody>
          {state.results.map((row) => (
            <tr key={row.line}>
              <td className={cn(TABLE.td, TABLE.num)}>{row.line}</td>
              <td className={TABLE.td}>
                <span className={CELL_MAIN}>{row.sku}</span>
                <span className={CELL_SUB}>{row.locationCode}</span>
              </td>
              <td className={TABLE.td}>
                <StateBadge tone={SYNC_OUTCOMES[row.outcome].tone}>
                  {SYNC_OUTCOMES[row.outcome].label}
                </StateBadge>
              </td>
              <td className={TABLE.td}>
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
    </TableBox>
  );
}
