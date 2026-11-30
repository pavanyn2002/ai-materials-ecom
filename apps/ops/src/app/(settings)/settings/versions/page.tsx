// Configuration versions (adaptability.md §10.3; R3-38), newest first: each activation (one change,
// settings saved together, a configuration package) with what it changed, who and when. Rolling
// back to a version makes drafts that restore what was in force then (statutory values are left);
// they wait under Approvals for the usual preview and second person, and nothing is deleted.
// Fifty a page, by core-api's cursor.
// In the admin's look (TF-UI-40): the versions in a list card, the older page under it, a
// rollback's drafts in a notice over it.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Bullets,
  HINT,
  ListCard,
  OpsHead,
  Page,
  Pager,
  ROW_LINK,
  TEXT_LINK,
} from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, Card, EmptyState, TableScroll } from '../../../../components/kit';
import { moment } from '../../../../lib/orders';
import { can, coreApi, type Staff } from '../../../../lib/server';
import { who } from '../../../../lib/settings';
import {
  changedText,
  rollbackOutcome,
  versionSourceText,
  type VersionSummary,
} from '../../../../lib/versions';
import { attempt, requireCustomiseReader } from '../data';
import { PendingButton } from '../pending-button';
import { Unavailable } from '../parts';
import { rollBack } from './actions';

export const metadata: Metadata = { title: 'Versions' };

const LABEL = 'Configuration versions';
/** core-api's versions cursor: an offset (routes-versions.ts). */
const CURSOR = /^[1-9]\d{0,5}$/;
/** A line of detail under a cell's main words. */
// i18n-ignore: class names
const CELL_NOTE = `block ${HINT}`;

export default async function Versions({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireCustomiseReader();
  const query = await searchParams;
  const asked = one(query.cursor);
  const cursor = asked && CURSOR.test(asked) ? asked : undefined;
  const listed = await attempt(() =>
    coreApi(staff.token).GET('/admin/customise/versions', {
      params: { query: cursor ? { cursor } : {} },
    }),
  );
  if (!listed.data) return <Unavailable title="Versions" />;
  const versions = listed.data.versions as VersionSummary[];
  const next = listed.data.nextCursor;
  const outcome = rollbackOutcome(one(query.drafted), one(query.left));

  return (
    <Page>
      <OpsHead
        title="Versions"
        lede="Every time settings or definitions come into force, a version is recorded. Rolling back to one makes drafts that bring back what was in force then; they wait under Approvals for a preview and a second person, as any change does. Statutory values are not rolled back, documents keep what they were made under, and nothing is deleted."
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      {outcome && <Outcome drafted={outcome.drafted} left={outcome.left} />}
      <ListCard
        id="versions"
        title={LABEL}
        footer={
          next ? (
            <Pager
              label="Versions pages"
              links={[
                {
                  key: 'older',
                  href: `/settings/versions?cursor=${next}`,
                  label: 'Older versions',
                },
              ]}
            />
          ) : undefined
        }
      >
        {versions.length === 0 ? (
          <EmptyState
            title="No versions yet"
            body="A version is recorded when a setting or definition next comes into force."
          />
        ) : (
          <TableScroll label={LABEL}>
            <table>
              <caption>{LABEL}</caption>
              <thead>
                <tr>
                  <th scope="col">Version</th>
                  <th scope="col">What changed</th>
                  <th scope="col">Who and when</th>
                  <th scope="col">Roll back</th>
                </tr>
              </thead>
              <tbody>
                {versions.map((v) => (
                  <VersionRow key={v.id} version={v} staff={staff} />
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
    </Page>
  );
}

function VersionRow({ version: v, staff }: { version: VersionSummary; staff: Staff }) {
  return (
    <tr>
      <td>
        <span className="flex flex-wrap items-center gap-2">
          <Link href={`/settings/versions/${v.id}`} className={ROW_LINK}>
            <strong className="font-semibold tabular-nums">{v.number}</strong>
            <span className="sr-only">: open the version</span>
          </Link>
          {v.current && <Badge tone="success">In force</Badge>}
        </span>
      </td>
      <td>
        {v.label}
        <span className={CELL_NOTE}>
          {versionSourceText(v.source)}: {changedText(v)}
        </span>
      </td>
      <td>
        {who(v.createdBy, staff.userId)}
        <span className={CELL_NOTE}>{moment(v.createdAt)}</span>
      </td>
      <td>
        {v.current ? (
          <span className={HINT}>This is what is in force</span>
        ) : can(staff, 'customise:manage') ? (
          <form action={rollBack}>
            <input type="hidden" name="id" value={v.id} />
            <PendingButton size="sm" variant="secondary">
              Roll back to this version
              <span className="sr-only"> {v.number}</span>
            </PendingButton>
          </form>
        ) : (
          <span className={HINT}>An admin rolls back</span>
        )}
      </td>
    </tr>
  );
}

/** What a rollback made and left, with the way to its drafts. */
function Outcome({ drafted, left }: { drafted: number; left: string[] }) {
  return (
    <Card title="Rollback drafts">
      <p className="text-sm leading-relaxed text-ink">
        {drafted === 1 ? '1 draft waits' : `${drafted} drafts wait`} under{' '}
        <Link href="/settings/approvals" className={TEXT_LINK}>
          Approvals
        </Link>
        : preview each that asks for it, and a second person activates what takes two. Until then
        what is in force stays.
      </p>
      {left.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className={HINT}>Left as they are:</p>
          <Bullets items={left} />
        </div>
      )}
    </Card>
  );
}
