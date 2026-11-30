'use client';
// Uploading a rule pack (configuration.md §4.1): busy while core-api checks the file, and on a
// refusal it says why with the problems core-api found in the file. In the admin's
// list-and-modal look (TF-UI-31): it opens in a dialog over the packs; an imported pack opens its
// own page, which closes it, and a refusal keeps it open with the problems.
import { useActionState } from 'react';
import { Alert, FIELD, FILE_CONTROL, HINT } from '../../../../components/ds';
import { Button } from '../../../../components/kit';
import { DIALOG_FORM, DialogActions } from '../../../../components/route-dialog';
import { errorText } from '../../../../lib/messages';
import { importPack, type ImportRefusal } from './actions';

export function ImportForm({ closeHref }: { closeHref: string }) {
  const [refused, action, pending] = useActionState<ImportRefusal | null, FormData>(
    importPack,
    null,
  );
  return (
    <form action={action} className={DIALOG_FORM} aria-label="Import a pack">
      {refused && (
        <Alert tone="danger">
          <p>
            <strong>Not imported.</strong> {errorText(refused.error)}
          </p>
          {refused.problems.length > 0 && (
            <ul className="mt-2 flex list-disc flex-col gap-1 ps-5">
              {refused.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          )}
        </Alert>
      )}
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor="pack-file" className={FIELD}>
          Pack file (JSON, from rule-packs/ or your adviser)
        </label>
        <input
          id="pack-file"
          name="file"
          type="file"
          accept=".json,application/json"
          required
          aria-describedby="pack-file-hint"
          className={FILE_CONTROL}
        />
        <p id="pack-file-hint" className={HINT}>
          Importing changes nothing: each row is compared with the register, then decided, reviewed
          and activated by a second person.
        </p>
      </div>
      <DialogActions closeHref={closeHref}>
        <Button type="submit" loading={pending}>
          Import
        </Button>
      </DialogActions>
    </form>
  );
}
