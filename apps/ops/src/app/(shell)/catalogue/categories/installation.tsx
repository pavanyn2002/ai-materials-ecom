// "Installation" on a category (docs/design/installation.md §2, Q1): the quick-job package the
// cart offers to install its products with, priced from the city's platform rates. None here
// inherits the nearest parent's. Staff who only read the catalogue see the same form, disabled.
// In the admin's look (TF-UI-40): a card on the category's page, its package a native select.
import { FIELD, FIELDSET, HINT, OPS_CONTROL, STEP_FORM } from '../../../../components/ds';
import { Button, Card } from '../../../../components/kit';
import type { PackageChoice } from '../../../../lib/installation';
import { saveInstallation } from './actions';

export function InstallationForm({
  categoryId,
  packages,
  current,
  inherited,
  canManage,
  unread = false,
}: {
  categoryId: string;
  /** The packages could not be read: the form stays as it is, and says so. */
  unread?: boolean;
  packages: readonly PackageChoice[];
  /** The package this category names itself; null when it names none. */
  current: string | null;
  /** What it inherits when it names none: the package's and the parent's names. */
  inherited: { packageName: string; categoryName: string } | null;
  canManage: boolean;
}) {
  return (
    <Card
      title="Installation"
      description="Customers can add installation to these products in the cart: a quick job by a verified professional after delivery, priced from the city’s platform rates."
    >
      <form action={saveInstallation} aria-label="Installation" className={STEP_FORM}>
        <input type="hidden" name="categoryId" value={categoryId} />
        <fieldset className={`${FIELDSET} w-full`} disabled={!canManage || unread}>
          <label className={`${FIELD} w-full sm:max-w-md`}>
            Installation package
            <select name="packageId" defaultValue={current ?? ''} className={OPS_CONTROL}>
              <option value="">
                {inherited
                  ? `As ${inherited.categoryName}: ${inherited.packageName}`
                  : 'None: no installation offered'}
              </option>
              {packages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (per {p.unit})
                </option>
              ))}
            </select>
          </label>
        </fieldset>
        {unread ? (
          <p className={HINT}>The packages could not be read just now; reload to change this.</p>
        ) : packages.length === 0 ? (
          <p className={HINT}>
            No active package is booked as a quick job yet; publish one with a job length first.
          </p>
        ) : null}
        {!canManage ? (
          <p className={HINT}>Your role can see this category but not change it.</p>
        ) : unread ? null : (
          <Button type="submit">Save</Button>
        )}
      </form>
    </Card>
  );
}
