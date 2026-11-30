// Sellers' words (docs/design/listing-extraction.md §2, §4): the jargon dictionary the AI
// suggestion uses to turn a seller's word ("GL", "2x2") into the catalogue's standard value. Each
// entry is changed or deleted in its row; a new one is added for every category or one category.
// In the admin's list-and-modal look (TF-UI-40): a list card per detail, each entry changed in
// its row, a new word added in a dialog the URL opens.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { HINT, ListCard, OPS_CONTROL, OpsHead, Page } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Button, Input, Select, TableScroll } from '../../../../components/kit';
import {
  DIALOG_FORM,
  DialogActions,
  DialogLink,
  RouteDialog,
} from '../../../../components/route-dialog';
import { categoryOptions, categoryPaths } from '../../../../lib/catalogue';
import { dialogHref, openDialog } from '../../../../lib/dialog';
import { jargonByAttribute, type JargonEntry } from '../../../../lib/listings';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { categoriesOf } from '../data';
import { CatalogueTabs } from '../tabs';
import { deleteJargon, saveJargon } from './actions';

export const metadata: Metadata = { title: 'Sellers’ words' };

const PATH = '/catalogue/jargon';
const ADD = 'add';
/** A text field in a row: wide enough for a word, never narrower. */
// i18n-ignore: class names
const ROW_CONTROL = `${OPS_CONTROL} min-w-32`;

function EntryRow({
  entry,
  scope,
  canManage,
}: {
  entry: JargonEntry;
  scope: string;
  canManage: boolean;
}) {
  const form = `jargon-${entry.id}`;
  return (
    <tr>
      <td>
        <input
          name="term"
          form={form}
          className={ROW_CONTROL}
          defaultValue={entry.term}
          required
          maxLength={60}
          aria-label={`Seller’s word ${entry.term}`}
          disabled={!canManage}
        />
      </td>
      <td>
        <input
          name="value"
          form={form}
          className={ROW_CONTROL}
          defaultValue={entry.value}
          required
          maxLength={100}
          aria-label={`Standard value for ${entry.term}`}
          disabled={!canManage}
        />
      </td>
      <td>{scope}</td>
      <td className={HINT}>{entry.updatedBy === 'system' ? 'Seeded' : 'Ops'}</td>
      {canManage && (
        <td data-align="end">
          <div className="flex items-center justify-end gap-2">
            <form id={form} action={saveJargon}>
              <input type="hidden" name="id" value={entry.id} />
              <input type="hidden" name="attributeKey" value={entry.attributeKey} />
              <input type="hidden" name="categoryId" value={entry.categoryId ?? ''} />
              <Button type="submit" variant="secondary" size="sm" aria-label={`Save ${entry.term}`}>
                Save
              </Button>
            </form>
            <form action={deleteJargon}>
              <input type="hidden" name="id" value={entry.id} />
              <Button type="submit" variant="ghost" size="sm" aria-label={`Delete ${entry.term}`}>
                Delete
              </Button>
            </form>
          </div>
        </td>
      )}
    </tr>
  );
}

export default async function JargonPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:read')) notFound();
  const query = await searchParams;
  const [res, categories] = await Promise.all([
    coreApi(staff.token).GET('/admin/listings/jargon'),
    categoriesOf(staff),
  ]);
  if (!res.data) throw new Error(`listing jargon: HTTP ${res.response.status}`);
  const paths = categoryPaths(categories);
  const canManage = can(staff, 'catalogue:manage');
  const groups = jargonByAttribute(res.data.entries);
  const scopeOf = (entry: JargonEntry) =>
    entry.categoryId ? (paths.get(entry.categoryId) ?? entry.categoryId) : 'Every category';
  const open = canManage ? openDialog(query) : undefined;
  const closeHref = dialogHref(PATH, query);
  return (
    <Page>
      <CatalogueTabs current="jargon" />
      <OpsHead
        title="Sellers’ words"
        lede="When we read a seller’s brochure or photos, a word here becomes the catalogue’s standard value for that detail: “GL” a glossy finish, “2x2” a 600x600 size. A value is used only where it is an option of the category’s detail."
        actions={
          canManage ? (
            <DialogLink href={dialogHref(PATH, query, ADD)} dialog={ADD}>
              Add a word
            </DialogLink>
          ) : null
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      {groups.map(([key, entries]) => (
        <ListCard key={key} id={`jargon-${key}`} title={key.replace(/_/g, ' ')}>
          <TableScroll label={`${key}: ${entries.length}`}>
            <table>
              <caption>
                Sellers’ words for {key}: {entries.length}
              </caption>
              <thead>
                <tr>
                  <th scope="col">Seller’s word</th>
                  <th scope="col">Standard value</th>
                  <th scope="col">Where</th>
                  <th scope="col">From</th>
                  {canManage && (
                    <th scope="col" data-align="end">
                      <span className="sr-only">Change</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <EntryRow
                    key={`${entry.id}-${entry.updatedAt}`}
                    entry={entry}
                    scope={scopeOf(entry)}
                    canManage={canManage}
                  />
                ))}
              </tbody>
            </table>
          </TableScroll>
        </ListCard>
      ))}
      {open === ADD && (
        <RouteDialog
          dialog={ADD}
          title="Add a word"
          description="Used from the next suggestion on."
          closeHref={closeHref}
        >
          <form action={saveJargon} className={DIALOG_FORM}>
            <Select
              label="Where"
              name="categoryId"
              options={[
                { value: '', label: 'Every category' },
                ...categoryOptions(categories, { leavesOnly: false }),
              ]}
            />
            <Input
              label="Detail (its key)"
              name="attributeKey"
              required
              pattern="[a-z][a-z0-9_]{0,39}"
              placeholder="finish"
              hint="The category’s attribute key, as in the category’s settings."
            />
            <Input label="Seller’s word" name="term" required maxLength={60} placeholder="GL" />
            <Input
              label="Standard value"
              name="value"
              required
              maxLength={100}
              placeholder="glossy"
              hint="For a choice, one of its options."
            />
            <DialogActions closeHref={closeHref}>
              <Button type="submit">Add</Button>
            </DialogActions>
          </form>
        </RouteDialog>
      )}
    </Page>
  );
}
