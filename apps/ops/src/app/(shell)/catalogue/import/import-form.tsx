'use client';
// The range file's form (catalogue.md §4, D16; ops-projects-catalogue.md, FS-05): check it first
// (nothing changes), then import it; busy while core-api works, then each row's outcome and its
// problems.
import { useActionState } from 'react';
import { Alert, CODE, FIELD, FILE_CONTROL, HINT } from '../../../../components/ds';
import { Button, TableScroll } from '../../../../components/kit';
import { errorText } from '../../../../lib/messages';
import { OUTCOME, tally } from '../../../../lib/range-import';
import { importRange, type ImportState } from './actions';

export function ImportForm() {
  const [state, action, pending] = useActionState<ImportState | null, FormData>(importRange, null);
  const counts = state?.kind === 'done' ? tally(state.results) : null;
  return (
    <form action={action} className="flex min-w-0 flex-col gap-4" aria-label="Load a range">
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor="range-file" className={FIELD}>
          Range file (JSON)
        </label>
        <input
          id="range-file"
          name="file"
          type="file"
          accept=".json,application/json"
          required
          aria-describedby="range-file-hint"
          className={FILE_CONTROL}
        />
        <p id="range-file-hint" className={HINT}>
          A list of up to 200 products in the import’s shape, each with its category, slug, title,
          HSN and variants. Products are matched by slug and saved as drafts; nothing is published.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" name="mode" value="check" variant="secondary" loading={pending}>
          Check only
        </Button>
        <Button type="submit" name="mode" value="import" loading={pending}>
          Import as drafts
        </Button>
      </div>
      {state?.kind === 'refused' ? (
        <Alert tone="danger">
          <strong>Not loaded.</strong> {errorText(state.error)}
        </Alert>
      ) : null}
      {state?.kind === 'done' && counts ? (
        <>
          <Alert tone={counts.failed > 0 ? 'warning' : 'success'}>
            <strong>{state.dryRun ? 'Checked; nothing changed.' : 'Imported.'}</strong>{' '}
            {counts.created} {state.dryRun ? 'to add' : 'added'}, {counts.updated}{' '}
            {state.dryRun ? 'to update' : 'updated'}, {counts.failed} refused.
          </Alert>
          <TableScroll label={`Rows: ${state.results.length}`}>
            <table>
              <caption>Rows: {state.results.length}</caption>
              <thead>
                <tr>
                  <th scope="col">Slug</th>
                  <th scope="col">Outcome</th>
                  <th scope="col">Problems</th>
                </tr>
              </thead>
              <tbody>
                {state.results.map((r, i) => (
                  <tr key={`${r.slug}-${i}`} data-slot="import-row">
                    <td>
                      <code className={CODE}>{r.slug}</code>
                    </td>
                    <td>{OUTCOME[r.outcome]}</td>
                    <td>
                      {[
                        ...r.problems.map((p) => `${p.field}: ${p.message}`),
                        ...(r.error ? [r.error.message] : []),
                      ].join('; ') || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        </>
      ) : null}
    </form>
  );
}
