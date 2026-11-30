// A draft's Preview step (adaptability.md §10.2, A6; R3-37), beside Activate wherever a draft
// waits: it makes the preview and opens it. `needed`: this draft is activated only after a fresh
// preview, which the row says to whoever may activate it.
// In the admin's look (TF-UI-40): a small outlined button, the need for it a hint beside it.
import { HINT } from '../../../../components/ds';
import { PendingButton } from '../pending-button';
import { previewDraft } from './actions';

export function PreviewStep({
  id,
  returnTo,
  subject,
  needed,
}: {
  id: string;
  returnTo: string;
  /** What it previews, for screen readers beside the repeated label. */
  subject: string;
  needed: boolean;
}) {
  return (
    <>
      <form action={previewDraft}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="returnTo" value={returnTo} />
        <PendingButton size="sm" variant="secondary">
          Preview<span className="sr-only"> {subject}</span>
        </PendingButton>
      </form>
      {needed && (
        <p className={HINT}>Activating it needs a preview of it from the last 24 hours.</p>
      )}
    </>
  );
}
