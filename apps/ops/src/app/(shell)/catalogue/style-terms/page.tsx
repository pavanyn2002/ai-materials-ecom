// The styles and rooms (style-quiz.md ST1, §4, §9 Q2): the lists photos and collections are tagged
// from, each with a label, a status and an order, changed in its row; and a new one added. Codes
// never change; an archived one leaves the pickers and stops counting in the quiz.
// In the admin's list-and-modal look (TF-UI-40): a list card per kind, each term changed in
// its row, a new one added in a dialog the URL opens.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CODE, ListCard, OPS_CONTROL, OpsHead, Page } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, Button, Input, Select, TableScroll } from '../../../../components/kit';
import {
  DIALOG_FORM,
  DialogActions,
  DialogLink,
  RouteDialog,
} from '../../../../components/route-dialog';
import { dialogHref, openDialog } from '../../../../lib/dialog';
import { can, requireStaff } from '../../../../lib/server';
import {
  MAX_LABEL,
  MIN_LABEL,
  TERM_KINDS,
  TERM_STATUS,
  type StyleTerm,
  type StyleTermKind,
} from '../../../../lib/style';
import { MAX_POSITION } from '../../../../lib/trades';
import { styleTermsOf } from '../data';
import { CatalogueTabs } from '../tabs';
import { saveStyleTerm } from './actions';

export const metadata: Metadata = { title: 'Styles and rooms' };

const PATH = '/catalogue/style-terms';
const ADD = 'add';
const STATUS_OPTIONS = Object.entries(TERM_STATUS).map(([value, s]) => ({
  value,
  label: s.label,
}));
const KIND_OPTIONS = Object.entries(TERM_KINDS).map(([value, k]) => ({ value, label: k.one }));

function TermRow({ term, canManage }: { term: StyleTerm; canManage: boolean }) {
  const form = `style-term-${term.kind}-${term.code}`;
  const status = TERM_STATUS[term.status];
  return (
    <tr>
      <td>
        <code className={CODE}>{term.code}</code>
      </td>
      <td>
        <input
          name="label"
          form={form}
          className={`${OPS_CONTROL} min-w-40`}
          defaultValue={term.label}
          required
          minLength={MIN_LABEL}
          maxLength={MAX_LABEL}
          aria-label={`Label of ${term.code}`}
          disabled={!canManage}
        />
      </td>
      <td>
        {canManage ? (
          <select
            name="status"
            form={form}
            className={`${OPS_CONTROL} min-w-32`}
            defaultValue={term.status}
            aria-label={`Status of ${term.code}`}
          >
            {STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        ) : (
          <Badge tone={status.tone}>{status.label}</Badge>
        )}
      </td>
      <td data-align="end">
        <input
          name="position"
          form={form}
          type="number"
          className={`${OPS_CONTROL} w-24 text-right`}
          min={0}
          max={MAX_POSITION}
          defaultValue={term.position}
          aria-label={`Order of ${term.code}`}
          disabled={!canManage}
        />
      </td>
      {canManage && (
        <td data-align="end">
          <form id={form} action={saveStyleTerm}>
            <input type="hidden" name="kind" value={term.kind} />
            <input type="hidden" name="code" value={term.code} />
            <Button type="submit" variant="secondary" size="sm" aria-label={`Save ${term.code}`}>
              Save
            </Button>
          </form>
        </td>
      )}
    </tr>
  );
}

function TermTable({
  kind,
  terms,
  canManage,
}: {
  kind: StyleTermKind;
  terms: StyleTerm[];
  canManage: boolean;
}) {
  const mine = terms
    .filter((t) => t.kind === kind)
    .sort((a, b) => a.position - b.position || a.code.localeCompare(b.code));
  const title = TERM_KINDS[kind].many;
  return (
    <ListCard id={`terms-${kind}`} title={title}>
      <TableScroll label={`${title}: ${mine.length}`}>
        <table>
          <caption>
            {title}: {mine.length}
          </caption>
          <thead>
            <tr>
              <th scope="col">Code</th>
              <th scope="col">Label</th>
              <th scope="col">Status</th>
              <th scope="col" data-align="end">
                Order
              </th>
              {canManage && (
                <th scope="col" data-align="end">
                  <span className="sr-only">Save</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {mine.map((term) => (
              <TermRow
                key={`${term.code}-${term.label}-${term.status}`}
                term={term}
                canManage={canManage}
              />
            ))}
          </tbody>
        </table>
      </TableScroll>
    </ListCard>
  );
}

function AddDialog({ closeHref }: { closeHref: string }) {
  return (
    <RouteDialog
      dialog={ADD}
      title="Add a style or room"
      description="It is active, in the pickers, at once."
      closeHref={closeHref}
    >
      <form action={saveStyleTerm} className={DIALOG_FORM}>
        <input type="hidden" name="intent" value="add" />
        <Select label="Kind" name="kind" required options={KIND_OPTIONS} />
        <Input
          label="Code"
          name="code"
          required
          minLength={2}
          maxLength={40}
          pattern="[a-z][a-z0-9_]{1,39}"
          placeholder="japandi"
          hint="Lowercase letters, digits and _. It never changes."
        />
        <Input label="Label" name="label" required minLength={MIN_LABEL} maxLength={MAX_LABEL} />
        <Input
          label="Order (optional)"
          name="position"
          type="number"
          min={0}
          max={MAX_POSITION}
          hint="Lower ones are listed first; empty for 0."
        />
        <DialogActions closeHref={closeHref}>
          <Button type="submit">Add</Button>
        </DialogActions>
      </form>
    </RouteDialog>
  );
}

export default async function StyleTermsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:read')) notFound();
  const query = await searchParams;
  const terms = await styleTermsOf(staff);
  const canManage = can(staff, 'catalogue:manage');
  const open = canManage ? openDialog(query) : undefined;
  return (
    <Page>
      <CatalogueTabs current="style-terms" />
      <OpsHead
        title="Styles and rooms"
        lede="What the style quiz scores and what photos and collections are tagged with. Shoppers see the labels; lower orders come first. A code never changes; archive one to retire it."
        actions={
          canManage ? (
            <DialogLink href={dialogHref(PATH, query, ADD)} dialog={ADD}>
              Add a style or room
            </DialogLink>
          ) : null
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <TermTable kind="style" terms={terms} canManage={canManage} />
      <TermTable kind="room" terms={terms} canManage={canManage} />
      {open === ADD && <AddDialog closeHref={dialogHref(PATH, query)} />}
    </Page>
  );
}
