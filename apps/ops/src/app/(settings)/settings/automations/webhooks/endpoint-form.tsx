'use client';
// A webhook endpoint's form (adaptability.md §6.3, R3-29): its key, name and https address. It is
// always a draft for a second person (D-ADAPT-3); core-api checks the address (W1: no private,
// local or link-local address) and the allowed hosts.
// In the admin's look (TF-UI-40): a new endpoint's form in the list's dialog (`closeHref`),
// its Cancel and Save in the dialog's footer; a new revision's form on the endpoint's page.
import { useActionState } from 'react';
import { HINT, SECTION_TITLE, cn } from '../../../../../components/ds';
import { Button, Input } from '../../../../../components/kit';
import { DIALOG_FORM, DialogActions } from '../../../../../components/route-dialog';
import { Problems } from '../../customise/editor';
import { saveEndpoint, type EndpointRefusal } from './actions';

export function EndpointForm({
  itemKey,
  body,
  closeHref,
}: {
  /** A new revision of this endpoint, or a new one when unset. */
  itemKey?: string | undefined;
  body?: { name?: string; url?: string; description?: string } | undefined;
  /** In the list's dialog: its title names the form, and Cancel goes back to the list. */
  closeHref?: string | undefined;
}) {
  const [refused, action, pending] = useActionState<EndpointRefusal | null, FormData>(
    saveEndpoint,
    null,
  );
  const typed = (name: 'name' | 'url' | 'description') => refused?.typed[name] ?? body?.[name];
  const id = `endpoint-${itemKey ?? 'new'}`;
  const title = itemKey ? `New revision of ${itemKey}` : 'New webhook endpoint';
  const submit = (
    <Button type="submit" loading={pending} className={closeHref ? undefined : 'self-start'}>
      Save endpoint
    </Button>
  );
  return (
    <form
      action={action}
      className={cn(DIALOG_FORM, !closeHref && 'max-w-2xl')}
      {...(closeHref ? { 'aria-label': title } : { 'aria-labelledby': `${id}-title` })}
    >
      {!closeHref && (
        <h3 id={`${id}-title`} className={SECTION_TITLE}>
          {title}
        </h3>
      )}
      {refused && <Problems title={`Not saved. ${refused.message}`} problems={refused.problems} />}
      {itemKey ? (
        <input type="hidden" name="fixed" value={itemKey} />
      ) : (
        <Input
          label="Key"
          name="key"
          required
          maxLength={40}
          pattern="[a-z][a-z0-9_\-]{1,39}"
          defaultValue={refused?.typed.key}
          hint="Stable: lowercase letters, digits, _ and - from a letter. Rules name it."
        />
      )}
      <Input label="Name" name="name" required maxLength={80} defaultValue={typed('name')} />
      <Input
        label="Address"
        name="url"
        type="url"
        required
        maxLength={500}
        defaultValue={typed('url')}
        hint="https:// and a public host. Private and local addresses are refused, at drafting and at every send."
      />
      <Input
        label="Description (optional)"
        name="description"
        maxLength={500}
        defaultValue={typed('description')}
      />
      <Input
        label="Note (optional)"
        name="note"
        maxLength={500}
        defaultValue={refused?.typed.note}
      />
      {closeHref ? (
        <DialogActions closeHref={closeHref}>{submit}</DialogActions>
      ) : (
        <>
          <p className={HINT}>
            An endpoint reaches outside, so a second person activates it under Approvals.
          </p>
          {submit}
        </>
      )}
    </form>
  );
}
