'use client';
// A language's pack import (adaptability.md §9, R3-35): a spreadsheet (.csv: app, namespace, key,
// English, translation) or a pack (.json). "Check" shows what core-api finds, by key and line,
// and the coverage the file would give, importing nothing; "Import" checks again and imports. The
// file stays chosen between the two (the form is submitted by hand, so React does not reset it).
// In the admin's look (TF-UI-40): the kit's buttons and file field, the result in an alert
// with the problems in a table.
import { useActionState, useTransition, type FormEvent } from 'react';
import {
  Alert,
  FIELD,
  FILE_CONTROL,
  HINT,
  SECTION_TITLE,
  STEP_FORM,
} from '../../../../components/ds';
import { Button, TableScroll } from '../../../../components/kit';
import {
  appCoverageText,
  PACK_CSV_HEADER,
  type AppsCoverage,
  type PackApp,
} from '../../../../lib/languages';
import { errorText } from '../../../../lib/messages';
import { packFileStep, type PackFormState } from './actions';

const PROBLEMS = 'Problems in the file, by key';

function Coverage({ coverage, apps }: { coverage: AppsCoverage; apps: readonly PackApp[] }) {
  return (
    <ul className="flex list-disc flex-col gap-1 ps-5">
      {apps.map((app) => (
        <li key={app}>{appCoverageText(app, coverage[app])}</li>
      ))}
    </ul>
  );
}

function Result({ state, apps }: { state: PackFormState; apps: readonly PackApp[] }) {
  const listed = state.problems.length + state.lines.length;
  return (
    <Alert tone={state.error ? 'danger' : 'success'} role="alert" className="w-full">
      <p>
        {state.error ? (
          <>
            <strong>{state.intent === 'import' ? 'Not imported.' : 'Problems found.'}</strong>{' '}
            {errorText(state.error)}
          </>
        ) : (
          <>
            <strong>Checked.</strong> The {state.from === 'csv' ? 'spreadsheet' : 'pack'} fits this
            release; nothing is imported until you choose Import.
          </>
        )}
      </p>
      {state.coverage && (
        <>
          <p className="mt-2">Coverage it would give:</p>
          <Coverage coverage={state.coverage} apps={apps} />
        </>
      )}
      {listed > 0 && (
        <TableScroll
          label={PROBLEMS}
          className="mt-3 rounded-control border border-border bg-surface"
        >
          <table>
            <caption>{PROBLEMS}</caption>
            <thead>
              <tr>
                <th scope="col" data-align="end">
                  Line
                </th>
                <th scope="col">Key</th>
                <th scope="col">Problem</th>
              </tr>
            </thead>
            <tbody>
              {state.lines.map((p, i) => (
                <tr key={`line-${i}`}>
                  <td data-align="end">{p.line || '—'}</td>
                  <td>—</td>
                  <td>{p.message}</td>
                </tr>
              ))}
              {state.problems.map((p, i) => (
                <tr key={`key-${i}`}>
                  <td data-align="end">{p.line ?? '—'}</td>
                  <td>
                    <code className="font-mono text-xs break-all">{p.key}</code>
                  </td>
                  <td>{p.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </Alert>
  );
}

export function PackForm({
  code,
  name,
  imports,
  apps,
}: {
  code: string;
  /** The language in words, for the form's heading. */
  name: string;
  /** The viewer may import (customise:manage); otherwise they only check. */
  imports: boolean;
  /** The apps whose coverage is shown (`shownApps`). */
  apps: readonly PackApp[];
}) {
  const [state, action, pending] = useActionState<PackFormState | null, FormData>(
    packFileStep,
    null,
  );
  const [, start] = useTransition();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(event.currentTarget, submitter);
    start(() => action(data));
  };
  return (
    <form onSubmit={submit} className={STEP_FORM} aria-labelledby="pack-import">
      <h2 id="pack-import" className={SECTION_TITLE}>
        Import a pack for {name}
      </h2>
      <input type="hidden" name="code" value={code} />
      {state && <Result state={state} apps={apps} />}
      <div className="flex w-full min-w-0 flex-col gap-1.5">
        <label htmlFor="pack-file" className={FIELD}>
          Pack file (.csv spreadsheet or .json pack)
        </label>
        <input
          id="pack-file"
          name="file"
          type="file"
          accept=".csv,.tsv,.txt,.json,text/csv,application/json"
          required
          aria-describedby="pack-file-hint"
          className={FILE_CONTROL}
        />
        <p id="pack-file-hint" className={HINT}>
          A spreadsheet has the columns {PACK_CSV_HEADER.join(', ')}, as the export writes them; a
          blank translation shows English. An import is not reviewed: a language added here is
          served as a draft until its pack is marked reviewed again.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" name="intent" value="check" variant="secondary" loading={pending}>
          Check
        </Button>
        {imports && (
          <Button type="submit" name="intent" value="import" loading={pending}>
            Import
          </Button>
        )}
      </div>
    </form>
  );
}
