'use client';
// The generic draft form (adaptability.md §3): a key and the body as JSON, checked by core-api
// against the kind's schema. Kinds with forms of their own (R3-14 onward) replace it for staff
// who do not write JSON. On a refusal it keeps what was typed and lists core-api's problems. In
// The admin's look (TF-UI-31): the kit's fields; on a kind's list it is the "New …" dialog's
// body (`closeHref`), its heading then for screen readers alone, as the dialog's title shows it.
import { useActionState } from 'react';
import { cn } from '../../../../components/ds';
import { Button, Input, TextArea } from '../../../../components/kit';
import { DialogActions } from '../../../../components/route-dialog';
import type { ItemKind } from '../../../../lib/customise';
import { saveItem, type ItemRefusal } from './actions';
import { EDITOR_FORM, EDITOR_TITLE, Problems } from './editor';

export function DraftForm({
  kind,
  itemKey,
  body,
  heading,
  closeHref,
}: {
  kind: ItemKind;
  /** A new revision of this key, or a new key when unset. */
  itemKey?: string | undefined;
  /** The body in force, to start from. */
  body?: unknown;
  /** The form's own heading, e.g. a new key started from a shipped default (R3-23). */
  heading?: string | undefined;
  /** In a dialog: where Cancel goes; the dialog's title then names the form on screen. */
  closeHref?: string | undefined;
}) {
  const [refused, action, pending] = useActionState<ItemRefusal | null, FormData>(saveItem, null);
  const id = `${kind.kind}-${itemKey ?? 'new'}`;
  const save = (
    <Button type="submit" loading={pending}>
      Save
    </Button>
  );
  return (
    <form action={action} className={EDITOR_FORM} aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`} className={cn(EDITOR_TITLE, closeHref && 'sr-only')}>
        {heading ?? (itemKey ? `New revision of ${itemKey}` : `New ${kind.label.toLowerCase()}`)}
      </h3>
      <input type="hidden" name="kind" value={kind.kind} />
      {refused && <Problems title={`Not saved. ${refused.message}`} problems={refused.problems} />}
      {itemKey ? (
        <input type="hidden" name="key" value={itemKey} />
      ) : (
        <Input
          label="Key"
          name="key"
          required
          maxLength={80}
          pattern="[a-z][a-z0-9_.:\-]{1,79}"
          defaultValue={refused?.typed.key}
          hint="Stable: lowercase letters, digits and _ . : - from a letter. It cannot change later."
        />
      )}
      <TextArea
        label="Definition (JSON)"
        name="body"
        required
        rows={12}
        spellCheck={false}
        className="font-mono text-xs"
        defaultValue={
          refused?.typed.body ?? (body === undefined ? '' : JSON.stringify(body, null, 2))
        }
      />
      {kind.dated && (
        <Input
          label="Starts (India time)"
          name="validFrom"
          type="datetime-local"
          required
          defaultValue={refused?.typed.validFrom}
          hint="A dated definition starts at least five minutes from now; the revision before stays in force until then."
        />
      )}
      {kind.statutory && (
        <Input
          label="Citation"
          name="citation"
          required
          maxLength={500}
          defaultValue={refused?.typed.citation}
          hint="The notification, circular or section this statutory definition follows."
        />
      )}
      <TextArea
        label="Note (optional)"
        name="note"
        maxLength={500}
        rows={2}
        defaultValue={refused?.typed.note ?? ''}
      />
      {closeHref ? <DialogActions closeHref={closeHref}>{save}</DialogActions> : <div>{save}</div>}
    </form>
  );
}
