'use client';
// Comparing or importing a configuration package (adaptability.md §10.1, §10.4; FG-11): one file,
// two buttons. "Compare first" stores nothing and lists each item against what is here, with what
// is here and not in the file; "Import" stores it as an open import and opens its page, where each
// item is decided. A refusal keeps the dialog open with core-api's problems. In the console's
// list-and-modal look, as the rule packs' upload.
import { useActionState } from 'react';
import { Alert, FIELD, FILE_CONTROL, HINT } from '../../../../components/ds';
import { Badge, Button } from '../../../../components/kit';
import { DIALOG_FORM, DialogActions } from '../../../../components/route-dialog';
import {
  CHANGE,
  compareOrigin,
  driftCounts,
  entryName,
  type DriftReport,
} from '../../../../lib/config-packages';
import { errorText } from '../../../../lib/messages';
import { importPackage, type ImportOutcome } from './actions';

function Report({ report }: { report: DriftReport }) {
  const counts = driftCounts(report);
  return (
    <div className="flex flex-col gap-2 text-sm" data-slot="drift-report">
      <p>
        <strong>Compared, nothing stored.</strong> {compareOrigin(report)}: {counts.new} new,{' '}
        {counts.changed} changed, {counts.conflict} in conflict, {counts.unchanged} the same;{' '}
        {report.onlyHere.length} here and not in the file; {report.byHand} made here by hand.
      </p>
      <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto">
        {report.entries.map((e) => (
          <li key={`${e.kind}:${e.key}`} className="flex flex-wrap items-center gap-2">
            <Badge tone={CHANGE[e.change].tone}>{CHANGE[e.change].text}</Badge>
            {entryName(e).kind}{' '}
            <code className="font-mono text-xs break-all text-ink-muted">{entryName(e).key}</code>
            {e.reason ? <span className={HINT}>{e.reason}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ImportForm({ closeHref, canImport }: { closeHref: string; canImport: boolean }) {
  const [outcome, action, pending] = useActionState<ImportOutcome | null, FormData>(
    importPackage,
    null,
  );
  return (
    <form action={action} className={DIALOG_FORM} aria-label="Compare or import a package">
      {outcome?.error && (
        <Alert tone="danger">
          <p>
            <strong>Not done.</strong> {errorText(outcome.error)}
          </p>
          {outcome.problems && outcome.problems.length > 0 && (
            <ul className="mt-2 flex list-disc flex-col gap-1 ps-5">
              {outcome.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          )}
        </Alert>
      )}
      {outcome?.report && <Report report={outcome.report} />}
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor="package-file" className={FIELD}>
          Package file (JSON, as another environment exported it)
        </label>
        <input
          id="package-file"
          name="file"
          type="file"
          accept=".json,application/json"
          required
          aria-describedby="package-file-hint"
          className={FILE_CONTROL}
        />
        <p id="package-file-hint" className={HINT}>
          Comparing stores nothing. Importing changes nothing either: each item is accepted as a
          draft, and the import is activated in one step, by a second admin when an item needs one.
        </p>
      </div>
      <DialogActions closeHref={closeHref}>
        <Button type="submit" name="intent" value="compare" variant="secondary" loading={pending}>
          Compare first
        </Button>
        {canImport ? (
          <Button type="submit" name="intent" value="import" loading={pending}>
            Import
          </Button>
        ) : null}
      </DialogActions>
    </form>
  );
}
