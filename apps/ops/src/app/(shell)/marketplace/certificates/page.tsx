// Test certificates across orders (material-proof.md §4, §10 Q5; FG-11): mismatches a buyer
// reported first, then the ones nobody has checked, those that matched and those the seller
// withdrew; fifty a page, newest first, each linking to its order, where the certificate's file and
// every check are. Read-only with `commerce:read`: a mismatch is recorded, nothing automatic
// follows, and the buyer holds, claims or returns as today. The platform verifies nothing.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  CODE,
  HINT,
  ListCard,
  OpsHead,
  Page,
  Pager,
  ROW_LINK,
  cn,
} from '../../../../components/ds';
import { one, type SearchParams } from '../../../../components/flash';
import { Badge, EmptyState, ErrorState, TableScroll } from '../../../../components/kit';
import { NameOrId } from '../../../../components/person';
import { TabLinks } from '../../../../components/tab-links';
import {
  checkLine,
  KIND,
  linesText,
  orderPage,
  queueHref,
  STANDING,
  standingOf,
  tabs,
  type CertificateQueue,
} from '../../../../lib/certificates';
import { moment } from '../../../../lib/orders';
import { partyNames } from '../../../../lib/party-names';
import { can, coreApi, requireStaff } from '../../../../lib/server';

export const metadata: Metadata = { title: 'Test certificates' };

function Rows({
  queue,
  parties,
}: {
  queue: CertificateQueue;
  /** Businesses' legal names by org id, where the viewer may read them; else the ids show. */
  parties: ReadonlyMap<string, string>;
}) {
  const label = `Certificates: ${queue.certificates.length}${queue.next ? ' (more on the next page)' : ''}`;
  return (
    <TableScroll label={label}>
      <table>
        <caption>{label}</caption>
        <thead>
          <tr>
            <th scope="col">Certificate</th>
            <th scope="col">Order and seller</th>
            <th scope="col">Standing</th>
            <th scope="col">Attached (IST)</th>
          </tr>
        </thead>
        <tbody>
          {queue.certificates.map((c) => {
            const standing = STANDING[c.standing];
            return (
              <tr key={c.id} data-slot="certificate">
                <td>
                  {KIND[c.kind]} {c.number}
                  <p className={cn(HINT, 'mt-1')}>
                    {c.issuer} · batch {c.batch} · {linesText(c.lineNos)}
                  </p>
                </td>
                <td>
                  <Link href={orderPage(c.orderId)} className={ROW_LINK}>
                    <code className={CODE}>{c.orderId}</code>
                  </Link>
                  <p className={cn(HINT, 'mt-1')}>
                    Seller{' '}
                    <Link href={`/marketplace/suppliers/${c.sellerOrgId}`} className={ROW_LINK}>
                      <NameOrId id={c.sellerOrgId} name={parties.get(c.sellerOrgId)} />
                    </Link>
                  </p>
                </td>
                <td>
                  <Badge tone={standing.tone}>{standing.text}</Badge>
                  {c.latestCheck ? (
                    <p className={cn(HINT, 'mt-1')}>
                      {checkLine(c.latestCheck)} {moment(c.latestCheck.checkedAt)}
                    </p>
                  ) : null}
                  {c.withdrawn ? (
                    <p className={cn(HINT, 'mt-1')}>
                      {moment(c.withdrawn.at)}: {c.withdrawn.reason}
                    </p>
                  ) : null}
                </td>
                <td>{moment(c.attachedAt)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}

export default async function CertificatesPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'commerce:read')) notFound();
  const query = await searchParams;
  const standing = standingOf(one(query.standing));
  const raw = one(query.before);
  const before = raw && /^mtc_[0-9A-HJKMNP-TV-Z]{26}$/.test(raw) ? raw : undefined;
  // Businesses by legal name where the viewer may read the network (FI-15); the read never
  // rejects, and the ids show instead.
  const [read, parties] = await Promise.all([
    coreApi(staff.token)
      .GET('/admin/commerce/certificates', {
        params: { query: { standing, ...(before ? { before } : {}) } },
      })
      .catch(() => null),
    partyNames(staff),
  ]);
  const queue = read?.data ?? null;
  return (
    <Page>
      <OpsHead
        title="Test certificates"
        lede="Certificates sellers attached to orders, and what the buyer’s side found when the goods arrived. The platform records them; it tests and verifies nothing. A mismatch is the buyer’s to act on: they may hold the goods, claim or return."
      />
      <ListCard>
        <TabLinks label="Certificates by standing" tabs={tabs()} current={standing} />
        {queue === null ? (
          <ErrorState title="It did not load" body="Refresh the page in a moment." />
        ) : queue.certificates.length === 0 ? (
          <EmptyState title="None" body="No certificate stands this way." />
        ) : (
          <Rows queue={queue} parties={parties} />
        )}
        <Pager
          label="Certificate pages"
          links={[
            ...(before ? [{ key: 'first', href: queueHref(standing), label: 'Newest' }] : []),
            ...(queue?.next
              ? [{ key: 'older', href: queueHref(standing, queue.next), label: 'Older' }]
              : []),
          ]}
        />
      </ListCard>
    </Page>
  );
}
