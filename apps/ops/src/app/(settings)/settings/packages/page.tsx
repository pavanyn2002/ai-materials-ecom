// Configuration packages (adaptability.md §10.1, §10.4; FG-11): the imports, newest first, with
// their state; an export of the definitions and settings in force as a file another environment
// imports; and a file compared with what is here or imported. Until FG-11 these were the command
// line's only (`pnpm config:diff`, `config:promote`). In the console's list-and-modal look: the
// imports in a list card, export and import each in a dialog the URL opens.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  CHECK,
  CHECK_BOX,
  FIELDSET,
  HINT,
  LEGEND,
  ListCard,
  OpsHead,
  Page,
  ROW_LINK,
} from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, Button, EmptyState, TableScroll } from '../../../../components/kit';
import {
  DIALOG_FORM,
  DialogActions,
  DialogLink,
  RouteDialog,
} from '../../../../components/route-dialog';
import { IMPORT_STATE, importPage, PACKAGES } from '../../../../lib/config-packages';
import { dialogHref, openDialog } from '../../../../lib/dialog';
import { moment } from '../../../../lib/orders';
import { can, coreApi } from '../../../../lib/server';
import { who } from '../../../../lib/settings';
import { itemKinds } from '../customise/data';
import { attempt, requireCustomiseReader } from '../data';
import { ImportForm } from './import-form';

export const metadata: Metadata = { title: 'Configuration packages' };

const IMPORT = 'import';
const EXPORT = 'export';
const LABEL = 'Imports, newest first';

/** The export's form: the kinds to carry (statutory ones never travel), and the environment's own. */
function ExportForm({
  kinds,
  settings,
  closeHref,
}: {
  kinds: { kind: string; label: string }[];
  settings: boolean;
  closeHref: string;
}) {
  return (
    <form
      action="/api/customise/packages/export"
      method="get"
      className={DIALOG_FORM}
      aria-label="Export a package"
    >
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>What to carry</legend>
        {settings ? (
          <label className={CHECK}>
            <input type="checkbox" name="kind" value="setting" className={CHECK_BOX} />
            <span>Commercial and brand settings in force</span>
          </label>
        ) : null}
        {kinds.map((k) => (
          <label key={k.kind} className={CHECK}>
            <input type="checkbox" name="kind" value={k.kind} className={CHECK_BOX} />
            <span>{k.label}</span>
          </label>
        ))}
      </fieldset>
      <label className={CHECK}>
        <input type="checkbox" name="includeEnvironment" value="yes" className={CHECK_BOX} />
        <span>
          Also this environment’s own items (webhook endpoints, providers, staff named by id). They
          arrive as drafts to check there.
        </span>
      </label>
      <p className={HINT}>
        Secrets, statutory values and personal data never travel: what was left out is listed in the
        download’s audit, and an import elsewhere refuses a file holding any.
      </p>
      <DialogActions closeHref={closeHref}>
        <Button type="submit">Download the file</Button>
      </DialogActions>
    </form>
  );
}

export default async function ConfigPackages({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireCustomiseReader();
  const query = await searchParams;
  const [listed, kinds] = await Promise.all([
    attempt(() => coreApi(staff.token).GET('/admin/customise/packages')),
    itemKinds(staff.token),
  ]);
  const imports = listed.data?.imports ?? [];
  const canImport = can(staff, 'customise:manage');
  const open = openDialog(query);
  const closeHref = dialogHref(PACKAGES, query);
  const carried = kinds.kinds.filter((k) => !k.statutory);

  return (
    <Page>
      <OpsHead
        title="Configuration packages"
        lede="Definitions and settings carried between environments as a file: export them here, then compare or import the file there. An import changes nothing until its items are accepted and it is activated; a change that needs a second person is activated by another admin."
        counts={[
          {
            key: 'imports',
            value: imports.length,
            label: imports.length === 1 ? 'import' : 'imports',
          },
        ]}
        actions={
          <div className="flex flex-wrap gap-2">
            <DialogLink href={dialogHref(PACKAGES, query, EXPORT)} dialog={EXPORT} tone="outline">
              Export
            </DialogLink>
            <DialogLink href={dialogHref(PACKAGES, query, IMPORT)} dialog={IMPORT}>
              {canImport ? 'Compare or import' : 'Compare a file'}
            </DialogLink>
          </div>
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error) ?? listed.error} />
      <ListCard>
        {imports.length === 0 ? (
          listed.error ? (
            <EmptyState title="Not loaded" body="This did not load; the message above says why." />
          ) : (
            <EmptyState title="No imports yet" body="An imported package shows here." />
          )
        ) : (
          <TableScroll label={LABEL}>
            <table>
              <caption>{LABEL}</caption>
              <thead>
                <tr>
                  <th scope="col">Package</th>
                  <th scope="col">State</th>
                  <th scope="col">From</th>
                  <th scope="col">Imported</th>
                </tr>
              </thead>
              <tbody>
                {imports.map((i) => {
                  const state = IMPORT_STATE[i.status];
                  return (
                    <tr key={i.id} data-slot="config-import">
                      <td>
                        <Link href={importPage(i.id)} className={ROW_LINK}>
                          {i.packageId} v{i.packageVersion}
                        </Link>
                        <span className={`block ${HINT}`}>{i.kinds.join(', ')}</span>
                      </td>
                      <td>
                        <Badge tone={state.tone}>{state.text}</Badge>
                      </td>
                      <td>
                        {i.environment}, release {i.release}
                      </td>
                      <td>
                        {who(i.importedBy, staff.userId)}, {moment(i.importedAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
      {open === IMPORT && (
        <RouteDialog
          dialog={IMPORT}
          title={canImport ? 'Compare or import a package' : 'Compare a package'}
          description="A file another environment exported. Comparing reads it against what is here and stores nothing."
          closeHref={closeHref}
          size="lg"
        >
          <ImportForm closeHref={closeHref} canImport={canImport} />
        </RouteDialog>
      )}
      {open === EXPORT && (
        <RouteDialog
          dialog={EXPORT}
          title="Export a package"
          description="The definitions and settings in force now, as a file to import elsewhere."
          closeHref={closeHref}
        >
          <ExportForm
            kinds={carried.map((k) => ({ kind: k.kind, label: k.label }))}
            settings={can(staff, 'config:read')}
            closeHref={closeHref}
          />
        </RouteDialog>
      )}
    </Page>
  );
}
