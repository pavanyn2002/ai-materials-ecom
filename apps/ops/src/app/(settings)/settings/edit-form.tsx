'use client';
// One key's edit form (configuration.md §4.1): named for its setting, busy while it saves, and on
// a refusal it keeps what was typed and says what is wrong, on the field it is about. In the
// admin's list-and-modal look (TF-UI-31): it opens in a dialog over its group's list, and a saved
// value redirects to the list with its notice, which closes it; a refusal keeps it open.
import { useActionState } from 'react';
import { Alert } from '../../../components/ds';
import { Button } from '../../../components/kit';
import { DIALOG_FORM, DialogActions } from '../../../components/route-dialog';
import type { SaveRefusal, SettingDefinition } from '../../../lib/settings';
import { DraftFields } from '../../../lib/settings-form';
import { saveSetting } from './actions';

export function EditForm({
  definition,
  value,
  now,
  returnTo,
  closeHref,
}: {
  definition: SettingDefinition;
  value: unknown;
  now: Date;
  returnTo: string;
  /** Where Cancel goes: the group's list, the dialog closed. */
  closeHref: string;
}) {
  const [refused, action, pending] = useActionState<SaveRefusal | null, FormData>(
    saveSetting,
    null,
  );
  return (
    <form action={action} className={DIALOG_FORM} aria-label={`Change ${definition.label}`}>
      <input type="hidden" name="key" value={definition.key} />
      <input type="hidden" name="returnTo" value={returnTo} />
      {refused && (
        <Alert tone="danger">
          <strong>Not saved.</strong> {refused.message}
        </Alert>
      )}
      <DraftFields definition={definition} value={value} now={now} refused={refused} />
      <DialogActions closeHref={closeHref}>
        <Button type="submit" loading={pending}>
          {definition.approval === 'two' ? 'Save as a draft for approval' : 'Save'}
          <span className="sr-only"> {definition.label}</span>
        </Button>
      </DialogActions>
    </form>
  );
}
