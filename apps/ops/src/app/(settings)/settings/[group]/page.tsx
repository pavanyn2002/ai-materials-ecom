// One group of settings (configuration.md §4.1), generated from the registry: each key with its
// value in force and where it came from, the next scheduled change, drafts waiting, and an edit
// form built from its type for staff who may change it.
// shortcut: every S1 key has only the `default` scope, so the form drafts that scope; scoped keys
// (S2's GST per HSN, commission per category) add a scope table and "add a scope" with them.
// In the admin's list-and-modal look (TF-UI-31): the keys
// as rows of a list card, and a key's edit form in a dialog the URL opens (`?dialog=edit:<key>`),
// inside the key's own row, so the row (`id` = the key, the save's anchor) holds all of it.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, HINT, ListCard, OpsHead, Page, ROW_LINK } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, TableScroll } from '../../../../components/kit';
import { DialogLink, RouteDialog } from '../../../../components/route-dialog';
import { dialogHref, dialogKey, isDialogKey, openDialog } from '../../../../lib/dialog';
import { moment } from '../../../../lib/orders';
import { coreApi, type Staff } from '../../../../lib/server';
import {
  decisionText,
  groupSlug,
  mayEdit,
  valueText,
  who,
  type SettingDefinition,
  type SettingListing,
} from '../../../../lib/settings';
import { attempt, registry, requireSettingsReader } from '../data';
import { EditForm } from '../edit-form';
import { InForce, RowActions, Unavailable } from '../parts';

type Params = Promise<{ group: string }>;

const EDIT = 'edit';
const SEPARATOR = ' › ';

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { group } = await params;
  return { title: group.replace(/-/g, ' ') };
}

/** Who may change a key, when this viewer may not. */
function NeedsPermission({ definition }: { definition: SettingDefinition }) {
  return (
    <p className={HINT}>
      Changing this needs <code className={CODE}>{definition.edit}</code>
      {definition.kind === 'statutory' && definition.edit !== 'config:tax:manage'
        ? ' and config:tax:manage'
        : ''}
      .
    </p>
  );
}

/** The drafts of a key waiting for a decision, each with the steps this viewer may take. */
function Drafts({
  definition,
  listing,
  staff,
  returnTo,
  now,
}: {
  definition: SettingDefinition;
  listing: SettingListing | undefined;
  staff: Staff;
  returnTo: string;
  now: Date;
}) {
  const drafts = listing?.drafts ?? [];
  if (drafts.length === 0) return <span className={HINT}>None</span>;
  return (
    <ul className="flex flex-col gap-4 sm:min-w-60">
      {drafts.map((draft) => (
        <li key={draft.id} className="flex flex-col gap-2">
          <p className="text-sm text-ink">
            <strong className="font-semibold">Draft waiting:</strong>{' '}
            {valueText(definition.type, draft.value)}
            {draft.validFrom ? ` from ${moment(draft.validFrom)}` : ''}, by{' '}
            {who(draft.createdBy, staff.userId)} on {moment(draft.createdAt)}
            {draft.note ? `: ${draft.note}` : ''}
          </p>
          <RowActions
            row={draft}
            definition={definition}
            staff={staff}
            returnTo={returnTo}
            now={now}
          />
        </li>
      ))}
    </ul>
  );
}

export default async function SettingsGroup({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const staff = await requireSettingsReader();
  const [{ group: slug }, query, { definitions, failed }] = await Promise.all([
    params,
    searchParams,
    registry(staff.token),
  ]);
  if (failed) return <Unavailable title="Settings" />;
  const keys = definitions.filter((d) => groupSlug(d.group) === slug);
  const group = keys[0]?.group;
  if (!group) notFound();
  const listed = await attempt(() =>
    coreApi(staff.token).GET('/admin/settings', { params: { query: { group } } }),
  );
  const listings = new Map((listed.data?.settings ?? []).map((s) => [s.key, s]));
  const page = `/settings/${slug}`;
  const now = new Date();
  const area = group.split(SEPARATOR)[0];
  const title = group.split(SEPARATOR).slice(1).join(SEPARATOR) || group;
  // Without the values in force the form would start from the shipped default: no dialog then.
  const editable = (d: SettingDefinition) =>
    listed.data !== undefined && mayEdit(d, staff.permissions);
  const open = openDialog(query);
  const closeHref = dialogHref(page, query);
  const waiting = keys.reduce((sum, d) => sum + (listings.get(d.key)?.drafts.length ?? 0), 0);
  const label = `Settings in ${title}`;
  const counts = [
    { key: 'settings', value: keys.length, label: keys.length === 1 ? 'setting' : 'settings' },
    ...(waiting > 0
      ? [{ key: 'drafts', value: waiting, label: waiting === 1 ? 'draft' : 'drafts' }]
      : []),
  ];

  return (
    <Page>
      <OpsHead
        back={{ href: '/settings', label: 'Settings' }}
        eyebrow={area !== title ? <Badge tone="neutral">{area}</Badge> : undefined}
        title={title}
        counts={counts}
      />
      <Flash notice={one(query.notice)} error={one(query.error) ?? listed.error} />
      <ListCard>
        <TableScroll label={label}>
          <table>
            <caption>{label}</caption>
            <thead>
              <tr>
                <th scope="col">Setting</th>
                <th scope="col">In force</th>
                <th scope="col">Waiting</th>
                <th scope="col">Change</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((definition) => {
                const listing = listings.get(definition.key);
                const current =
                  listing?.scopes.find((s) => s.scope === 'default')?.value ?? definition.default;
                const key = dialogKey(EDIT, definition.key);
                // A key too long to name a dialog (none today) is changed through the API.
                const mayChange = editable(definition) && isDialogKey(key);
                return (
                  <tr key={definition.key} id={definition.key} className="scroll-mt-6">
                    <th scope="row" className="sm:min-w-64">
                      <div className="flex max-w-md flex-col gap-1">
                        <h2 className="text-sm leading-snug font-semibold text-ink">
                          {definition.label}
                        </h2>
                        {definition.help ? (
                          <span className={`${HINT} leading-relaxed`}>{definition.help}</span>
                        ) : null}
                        <code className={`${CODE} w-fit`}>{definition.key}</code>
                        <span className={HINT}>{decisionText(definition)}</span>
                        <span className={HINT}>
                          Shipped default: {valueText(definition.type, definition.default)}
                        </span>
                      </div>
                    </th>
                    <td className="sm:min-w-52">
                      <InForce definition={definition} listing={listing} me={staff.userId} />
                    </td>
                    <td>
                      <Drafts
                        definition={definition}
                        listing={listing}
                        staff={staff}
                        returnTo={page}
                        now={now}
                      />
                    </td>
                    <td>
                      <div className="flex flex-col items-start gap-2 sm:min-w-40">
                        {mayChange ? (
                          <DialogLink
                            href={dialogHref(page, query, key)}
                            dialog={key}
                            tone="outline"
                            size="sm"
                            label={`Change ${definition.label}`}
                          >
                            Change
                          </DialogLink>
                        ) : listed.data ? (
                          <NeedsPermission definition={definition} />
                        ) : null}
                        <Link href={`/settings/history/${definition.key}`} className={ROW_LINK}>
                          History<span className="sr-only"> of {definition.label}</span>
                        </Link>
                      </div>
                      {mayChange && open === key && (
                        <RouteDialog
                          dialog={key}
                          title={`Change ${definition.label}`}
                          description={definition.help}
                          closeHref={closeHref}
                          size="lg"
                        >
                          <EditForm
                            definition={definition}
                            value={current}
                            now={now}
                            returnTo={page}
                            closeHref={closeHref}
                          />
                        </RouteDialog>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableScroll>
      </ListCard>
    </Page>
  );
}
