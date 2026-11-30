// A category's activate and archive (catalogue.md §3; ops-projects-catalogue.md, FS-05): an
// archived one is activated at once; archiving asks first, in a dialog that says what happens.
// Server components; the forms post to setCategoryStatus.
import { Button } from '../../../../../components/kit';
import {
  DIALOG_FORM,
  DialogActions,
  DialogLink,
  RouteDialog,
} from '../../../../../components/route-dialog';
import { setCategoryStatus } from './status-action';

export const ARCHIVE_DIALOG = 'archive';

export function StatusButton({
  categoryId,
  status,
  archiveHref,
}: {
  categoryId: string;
  status: 'active' | 'archived';
  archiveHref: string;
}) {
  if (status === 'active') {
    return (
      <DialogLink href={archiveHref} dialog={ARCHIVE_DIALOG} tone="outline">
        Archive
      </DialogLink>
    );
  }
  return (
    <form action={setCategoryStatus}>
      <input type="hidden" name="categoryId" value={categoryId} />
      <input type="hidden" name="status" value="active" />
      <Button type="submit">Activate</Button>
    </form>
  );
}

export function ArchiveDialog({
  categoryId,
  name,
  closeHref,
}: {
  categoryId: string;
  name: string;
  closeHref: string;
}) {
  return (
    <RouteDialog
      dialog={ARCHIVE_DIALOG}
      title={`Archive ${name}`}
      description="It leaves the shop’s navigation and no new product can be put in it. It is refused while it still holds active products or categories. It can be activated again."
      closeHref={closeHref}
    >
      <form action={setCategoryStatus} className={DIALOG_FORM}>
        <input type="hidden" name="categoryId" value={categoryId} />
        <input type="hidden" name="status" value="archived" />
        <DialogActions closeHref={closeHref} cancelLabel="Keep it active">
          <Button type="submit" variant="danger">
            Archive the category
          </Button>
        </DialogActions>
      </form>
    </RouteDialog>
  );
}
