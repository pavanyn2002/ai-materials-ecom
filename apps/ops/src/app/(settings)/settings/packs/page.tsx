// Rule packs (configuration.md §4.1, §10 S5): the year's statutory values as a file, newest pack
// first with its state and its rows' decisions, and the upload for Finance. In the admin's
// list-and-modal look (TF-UI-31): the packs in a list card, and the upload in a dialog the URL
// opens (`?dialog=import`).
import type { Metadata } from 'next';
import Link from 'next/link';
import { HINT, ListCard, OpsHead, Page, ROW_LINK } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, EmptyState, TableScroll } from '../../../../components/kit';
import { DialogLink, RouteDialog } from '../../../../components/route-dialog';
import { dialogHref, openDialog } from '../../../../lib/dialog';
import { moment } from '../../../../lib/orders';
import { packName, PACK_STATUS_LABELS } from '../../../../lib/rule-packs';
import { can, coreApi } from '../../../../lib/server';
import { who } from '../../../../lib/settings';
import { attempt, requireSettingsReader } from '../data';
import { ImportForm } from './import-form';

export const metadata: Metadata = { title: 'Rule packs' };

const PATH = '/settings/packs';
const IMPORT = 'import';
const LABEL = 'Rule packs, newest first';
const TONES = {
  draft: 'neutral',
  reviewed: 'warning',
  active: 'success',
  rejected: 'danger',
} as const;

export default async function RulePacks({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireSettingsReader();
  const query = await searchParams;
  const listed = await attempt(() => coreApi(staff.token).GET('/admin/settings/packs'));
  const packs = listed.data?.packs ?? [];
  const canImport = can(staff, 'config:tax:manage');
  const open = canImport ? openDialog(query) : undefined;
  const closeHref = dialogHref(PATH, query);

  return (
    <Page>
      <OpsHead
        title="Rule packs"
        lede="Each financial year’s statutory values (GST rates, TDS and TCS, thresholds) as one file. Finance imports it and accepts or excludes each row; someone from Finance who neither imported nor reviewed it activates it once its golden cases pass."
        counts={[
          { key: 'packs', value: packs.length, label: packs.length === 1 ? 'pack' : 'packs' },
        ]}
        actions={
          canImport ? (
            <DialogLink href={dialogHref(PATH, query, IMPORT)} dialog={IMPORT}>
              Import a pack
            </DialogLink>
          ) : null
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error) ?? listed.error} />
      <ListCard>
        {packs.length === 0 ? (
          listed.error ? (
            <EmptyState title="Not loaded" body="This did not load; the message above says why." />
          ) : (
            <EmptyState title="No packs yet" body="An imported pack shows here." />
          )
        ) : (
          <TableScroll label={LABEL}>
            <table>
              <caption>{LABEL}</caption>
              <thead>
                <tr>
                  <th scope="col">Pack</th>
                  <th scope="col">State</th>
                  <th scope="col">Rows</th>
                  <th scope="col">Imported</th>
                </tr>
              </thead>
              <tbody>
                {packs.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <Link href={`/settings/packs/${p.id}`} className={ROW_LINK}>
                        {packName(p)}
                      </Link>
                      {p.title && <span className={`block ${HINT}`}>{p.title}</span>}
                    </td>
                    <td>
                      <Badge tone={TONES[p.status]}>{PACK_STATUS_LABELS[p.status]}</Badge>
                    </td>
                    <td>
                      {p.counts.accepted} accepted, {p.counts.excluded} excluded
                      {p.counts.undecided > 0 && `, ${p.counts.undecided} to decide`}
                    </td>
                    <td>
                      {who(p.importedBy, staff.userId)}, {moment(p.importedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
      {open === IMPORT && (
        <RouteDialog
          dialog={IMPORT}
          title="Import a pack"
          description="A pack file holds a year’s statutory values and the golden cases that check them."
          closeHref={closeHref}
        >
          <ImportForm closeHref={closeHref} />
        </RouteDialog>
      )}
    </Page>
  );
}
