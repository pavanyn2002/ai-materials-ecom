// The listing checks' queue (docs/design/listing-extraction.md §3, §6): sellers' offers priced far
// from similar offers and proposals with poor photos, oldest first. Ops open the product (to take
// an offer down) or the proposal (to decide it), or dismiss a flag with a note.
// In the admin's look (TF-UI-40): the flags in a list card, their states as tabs over it.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  CODE,
  HINT,
  ListCard,
  OPS_CONTROL,
  OpsHead,
  Page,
  ROW_LINK,
} from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, Button, EmptyState, TableScroll } from '../../../../components/kit';
import { TabLinks } from '../../../../components/tab-links';
import {
  FLAG_ACTION,
  FLAG_CHECK,
  FLAG_VIEWS,
  findingText,
  flagHref,
  isFlagStatus,
  MAX_NOTE,
  MIN_NOTE,
  type ListingFlag,
} from '../../../../lib/listings';
import { age, moment } from '../../../../lib/orders';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { sellerNames } from '../data';
import { CatalogueTabs } from '../tabs';
import { dismissFlag } from './actions';

export const metadata: Metadata = { title: 'Listing checks' };

const TABS = FLAG_VIEWS.map((view) => ({
  key: view.key,
  label: view.label,
  href: `/catalogue/checks?status=${view.key}`,
}));

function DismissForm({ flag }: { flag: ListingFlag }) {
  return (
    <form action={dismissFlag} className="flex min-w-60 flex-wrap items-center gap-2">
      <input type="hidden" name="flagId" value={flag.id} />
      <input
        name="note"
        className={`${OPS_CONTROL} flex-1`}
        required
        minLength={MIN_NOTE}
        maxLength={MAX_NOTE}
        placeholder="Why it is fine"
        aria-label={`Why the flag on ${flag.detail.label} is fine`}
      />
      <Button type="submit" variant="secondary" size="sm">
        Dismiss<span className="sr-only"> the flag on {flag.detail.label}</span>
      </Button>
    </form>
  );
}

export default async function ListingChecksPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:read')) notFound();
  const query = await searchParams;
  const raw = one(query.status) ?? '';
  const status = isFlagStatus(raw) ? raw : 'open';
  const [res, sellers] = await Promise.all([
    coreApi(staff.token).GET('/admin/listings/flags', { params: { query: { status } } }),
    sellerNames(staff),
  ]);
  if (!res.data) throw new Error(`listing flags: HTTP ${res.response.status}`);
  const flags = res.data.flags;
  const now = new Date();
  const canManage = can(staff, 'catalogue:manage');
  return (
    <Page>
      <CatalogueTabs current="checks" />
      <OpsHead
        title="Listing checks"
        lede="What the automatic checks found in sellers’ listings: prices far from similar offers and proposals’ photos too small, too thin or blurred. A flag clears itself when the seller fixes the listing; nothing is taken down without you."
        counts={status === 'open' ? [{ key: 'open', value: flags.length, label: 'open' }] : []}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ListCard toolbar={<TabLinks label="Flags by state" tabs={TABS} current={status} />}>
        {flags.length === 0 ? (
          <EmptyState
            title="Nothing here"
            body={
              status === 'open'
                ? 'No listing needs a look. Offers are checked as they are saved, proposals as they are sent.'
                : 'Flags dismissed by Ops, or cleared when the listing changed, show here.'
            }
          />
        ) : (
          <TableScroll label={`Flags: ${flags.length}`}>
            <table>
              <caption>Listing flags, oldest first</caption>
              <thead>
                <tr>
                  <th scope="col">Finding</th>
                  <th scope="col">Listing</th>
                  <th scope="col">Seller</th>
                  <th scope="col" data-align="end">
                    {status === 'open' ? 'Open for' : 'Decided'}
                  </th>
                  <th scope="col">
                    <span className="sr-only">Act</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {flags.map((flag) => (
                  <tr key={flag.id}>
                    <td>
                      <Badge tone={FLAG_CHECK[flag.check].tone}>
                        {FLAG_CHECK[flag.check].label}
                      </Badge>
                      <span className={`mt-1 block ${HINT}`}>{findingText(flag)}</span>
                      {flag.note ? (
                        <span className={`block ${HINT}`}>Note: {flag.note}</span>
                      ) : null}
                    </td>
                    <td>
                      <Link href={flagHref(flag)} className={ROW_LINK}>
                        {flag.detail.label}
                      </Link>
                      <span className={`block ${HINT}`}>
                        {flag.subjectKind === 'offer' ? 'An offer' : 'A proposal'} ·{' '}
                        <code className={CODE}>{flag.subjectId}</code>
                      </span>
                    </td>
                    <td>
                      {sellers?.get(flag.sellerOrgId) ?? (
                        <code className={CODE}>{flag.sellerOrgId}</code>
                      )}
                    </td>
                    <td data-align="end">
                      {status === 'open'
                        ? age(flag.openedAt, now)
                        : flag.decidedAt
                          ? moment(flag.decidedAt)
                          : null}
                    </td>
                    <td>
                      {status === 'open' && canManage ? (
                        <DismissForm flag={flag} />
                      ) : (
                        <span className={HINT}>{FLAG_ACTION[flag.subjectKind]}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
    </Page>
  );
}
