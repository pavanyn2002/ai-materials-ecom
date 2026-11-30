// The audit log: Identity's, core-api's or Payments' entries, newest first, filtered by action,
// actor and record type, older ones a page at a time.
// In the admin's look (TF-UI-40): the filters in the list card's toolbar, the table under.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ListCard, OpsHead, Page, Pager, opsCta } from '../../../components/ds';
import { Button, EmptyState, Input, Select } from '../../../components/kit';
import { can, coreApi, identity, payments, requireStaff } from '../../../lib/server';
import { staffNames } from '../../../lib/staff-names';
import { AuditTable } from './audit-table';

export const metadata: Metadata = { title: 'Audit log' };

interface Filters {
  /** Whose log: Identity's (the default), core-api's or Payments'. Each keeps its own (S4). */
  source?: string;
  action?: string;
  actorId?: string;
  aggregateType?: string;
  before?: string;
}

// The empty value keeps the default, so links without `source` stay on Identity.
const SOURCES = [
  { value: '', label: 'Identity' },
  { value: 'core', label: 'core-api' },
  { value: 'payments', label: 'Payments' },
];

type Source = 'identity' | 'core' | 'payments';

const DESCRIPTION: Record<Source, string> = {
  identity: 'Every change to accounts, staff and sessions, newest first. Identity service.',
  core: 'Every change Ops and customers make to projects, jobs, orders, the network and reviews, newest first. core-api.',
  payments:
    'Every money action: refunds and their approvals, disputes, payouts, manual entries and reconciliation, newest first. Payments.',
};

const PLACEHOLDER: Record<Source, { action: string; type: string }> = {
  identity: { action: 'staff.roles', type: 'staff, session, user' },
  core: { action: 'network.', type: 'network_party, review' },
  payments: { action: 'refund.', type: 'refund, hold, manual_entry' },
};

/** A filter's width: the whole row on a phone, a fixed width from a laptop up. */
// i18n-ignore: class names
const FILTER_FIELD = 'w-full lg:w-48';

const clean = (filters: Filters) =>
  Object.fromEntries(Object.entries(filters).filter(([, value]) => value)) as Filters;

export default async function AuditPage({ searchParams }: { searchParams: Promise<Filters> }) {
  const staff = await requireStaff();
  if (!can(staff, 'audit:read')) notFound();
  const { source: rawSource, ...query } = clean(await searchParams);
  const source: Source = rawSource === 'core' || rawSource === 'payments' ? rawSource : 'identity';
  const filters: Filters = source === 'identity' ? query : { source, ...query };
  const [res, names] = await Promise.all([
    source === 'core'
      ? coreApi(staff.token).GET('/admin/audit', { params: { query } })
      : source === 'payments'
        ? payments(staff.token).GET('/admin/audit', { params: { query } })
        : identity(staff.token).GET('/admin/audit', { params: { query } }),
    // People by name where the viewer may read the staff list; ids for everyone else.
    staffNames(staff),
  ]);
  if (!res.data) throw new Error(`audit (${source}): HTTP ${res.response.status}`);
  const { entries, nextBefore } = res.data;
  const older = nextBefore
    ? `/audit?${new URLSearchParams({ ...filters, before: nextBefore }).toString()}`
    : null;
  return (
    <Page>
      <OpsHead title="Audit log" lede={DESCRIPTION[source]} />
      <ListCard
        toolbar={
          <form
            method="get"
            aria-label="Filter the audit log"
            className="grid w-full grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:flex lg:flex-wrap"
          >
            <Select
              label="Source"
              name="source"
              options={SOURCES}
              defaultValue={source === 'identity' ? '' : source}
              fieldClassName={FILTER_FIELD}
            />
            <Input
              label="Action starts with"
              name="action"
              defaultValue={filters.action}
              placeholder={PLACEHOLDER[source].action}
              fieldClassName={FILTER_FIELD}
            />
            <Input
              label="Actor"
              name="actorId"
              defaultValue={filters.actorId}
              placeholder="usr_…"
              fieldClassName={FILTER_FIELD}
            />
            <Input
              label="Record type"
              name="aggregateType"
              defaultValue={filters.aggregateType}
              placeholder={PLACEHOLDER[source].type}
              fieldClassName={FILTER_FIELD}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" variant="secondary">
                Filter
              </Button>
              {Object.keys(query).length > 0 && (
                <Link
                  href={source === 'identity' ? '/audit' : `/audit?source=${source}`}
                  className={opsCta('ghost')}
                >
                  Clear
                </Link>
              )}
            </div>
          </form>
        }
        footer={
          older ? (
            <Pager
              label="Audit log pages"
              links={[{ key: 'older', href: older, label: 'Older entries' }]}
            />
          ) : undefined
        }
      >
        {entries.length === 0 ? (
          <EmptyState
            title="No matching entries"
            body="Try a shorter action prefix or clear the filters."
          />
        ) : (
          <AuditTable entries={entries} names={Object.fromEntries(names)} />
        )}
      </ListCard>
    </Page>
  );
}
