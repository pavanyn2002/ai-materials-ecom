// The order exception workspace's queue (docs/design/supplier-fulfilment.md F7 to F10, TD-09;
// ops-order-operations.md, FS-01): every stored exception with its kind, order, seller, owner, next
// step and the deadline in force, open ones by default, filtered by owner, escalation and kind.
// Each opens its own page, where it is taken, answered and resolved. Staff scoped to cities see
// theirs only (core-api filters).
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ListCard, OpsHead, Page, opsCta } from '../../../../components/ds';
import { ExceptionQueue } from '../../../../components/exception-workspace';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Button, ErrorState, Select } from '../../../../components/kit';
import {
  EXCEPTION_KIND_LABEL,
  exceptionQuery,
  isFiltered,
  optionsOf,
  WORKSPACE,
  type ExceptionQuery,
} from '../../../../lib/exception-workspace';
import { can, coreApi, requireStaff, type Staff } from '../../../../lib/server';
import { peopleNames } from '../../../../lib/staff-names';

export const metadata: Metadata = { title: 'Order exceptions' };

const STATUS_OPTIONS = [
  { value: 'open', label: 'Open' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'all', label: 'Open and resolved' },
];
const OWNER_OPTIONS = [
  { value: 'mine', label: 'Mine' },
  { value: 'unassigned', label: 'Nobody’s yet' },
];
const ESCALATED_OPTIONS = [
  { value: 'true', label: 'Escalated only' },
  { value: 'false', label: 'Not escalated' },
];
const KIND_OPTIONS = optionsOf(EXCEPTION_KIND_LABEL);

/** A toolbar's select: the full width on a phone, a fixed width from a wide screen. */
// i18n-ignore: class names
const FILTER_FIELD = 'w-full lg:w-52';

async function exceptions(staff: Staff, query: ExceptionQuery) {
  const res = await coreApi(staff.token)
    .GET('/admin/order-exceptions', { params: { query } })
    .catch(() => null);
  return res?.data?.exceptions ?? null;
}

function Filters({
  raw,
  filtered,
}: {
  raw: Record<string, string | undefined>;
  filtered: boolean;
}) {
  return (
    <form
      method="get"
      aria-label="Filter order exceptions"
      className="grid w-full grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:flex lg:flex-wrap"
    >
      <Select
        label="State"
        name="status"
        options={STATUS_OPTIONS}
        defaultValue={raw.status ?? 'open'}
        fieldClassName={FILTER_FIELD}
      />
      <Select
        label="Owner"
        name="owner"
        options={OWNER_OPTIONS}
        placeholder="Anyone’s"
        defaultValue={raw.owner ?? ''}
        fieldClassName={FILTER_FIELD}
      />
      <Select
        label="Escalation"
        name="escalated"
        options={ESCALATED_OPTIONS}
        placeholder="Escalated or not"
        defaultValue={raw.escalated ?? ''}
        fieldClassName={FILTER_FIELD}
      />
      <Select
        label="Kind"
        name="kind"
        options={KIND_OPTIONS}
        placeholder="Every kind"
        defaultValue={raw.kind ?? ''}
        fieldClassName={FILTER_FIELD}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit">Filter</Button>
        {filtered && (
          <Link href={WORKSPACE} className={opsCta('ghost')}>
            Clear
          </Link>
        )}
      </div>
    </form>
  );
}

export default async function OrderExceptionsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'commerce:read')) notFound();
  const query = await searchParams;
  const raw = {
    status: one(query.status),
    owner: one(query.owner),
    escalated: one(query.escalated),
    kind: one(query.kind),
  };
  const filtered = isFiltered(raw);
  const rows = await exceptions(staff, exceptionQuery(raw));
  // Owners by name where the viewer may read names (FI-15); it never rejects.
  const names = await peopleNames(
    staff,
    (rows ?? []).map((r) => r.ownerId),
  );
  const now = new Date();
  return (
    <Page>
      <OpsHead
        back={{ href: '/marketplace', label: 'Marketplace orders' }}
        title="Order exceptions"
        lede="Each order’s trouble with its owner, next step and deadline. Take one to own it, answer it before its deadline, and resolve it with what closed it. Unanswered and unresolved ones escalate by themselves."
        counts={
          rows
            ? [
                {
                  key: 'unowned',
                  value: rows.filter((r) => r.status === 'open' && !r.ownerId).length,
                  label: 'nobody owns',
                },
                {
                  key: 'escalated',
                  value: rows.filter((r) => r.status === 'open' && r.escalationLevel > 0).length,
                  label: 'escalated',
                },
              ]
            : []
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ListCard
        id="exceptions"
        title="Exceptions"
        toolbar={<Filters raw={raw} filtered={filtered} />}
      >
        {rows ? (
          <ExceptionQueue
            rows={rows}
            me={staff.userId}
            names={names}
            now={now}
            filtered={filtered}
          />
        ) : (
          <div className="p-5">
            <ErrorState title="Exceptions did not load" body="Refresh the page in a moment." />
          </div>
        )}
      </ListCard>
    </Page>
  );
}
