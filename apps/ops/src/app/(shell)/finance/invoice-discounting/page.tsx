// A business's invoice discounting, read by Finance (docs/design/lender-financing.md §6, §8; TX-05
// screens): look a business up by its ID (or come from its supplier page), then its requests with
// their state and the lender's decisions as the lender's, and its consents with what each shares,
// when it ends and whether the lender has been told of a revocation. Read-only with
// `finance:reconciliation:read`: owners consent, accept and revoke in Seller Hub; the lender
// decides and pays; no money passes through the platform. TP-09: a contractor's advances on its
// milestones beside them (milestone-discounting.md §7). FG-11: with no business named, every
// business's requests in one list (across.tsx), each opening on its own page.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  CODE,
  FIELD,
  HINT,
  ListCard,
  OPS_CONTROL,
  OpsHead,
  Page,
  ROW_LINK,
  cn,
  opsCta,
} from '../../../../components/ds';
import { one, type SearchParams } from '../../../../components/flash';
import { Badge, EmptyState, ErrorState, TableScroll } from '../../../../components/kit';
import {
  CONSENT_STATE,
  declineLine,
  fieldsLine,
  lenderUntold,
  openPaise,
  filterOf,
  orgOf,
  PAGE,
  REQUEST_ID,
  REQUEST_STATE,
  type BusinessDiscounting,
} from '../../../../lib/invoice-discounting';
import { rupees } from '../../../../lib/money';
import { moment } from '../../../../lib/orders';
import { partyNames } from '../../../../lib/party-names';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { AcrossBusinesses } from './across';

export const metadata: Metadata = { title: 'Invoice discounting' };

function Lookup({ orgId }: { orgId: string | null }) {
  return (
    <form action={PAGE} method="get" className="flex flex-wrap items-end gap-3">
      <label className={FIELD}>
        <span>Business ID</span>
        <input
          name="org"
          defaultValue={orgId ?? ''}
          className={OPS_CONTROL}
          autoComplete="off"
          maxLength={40}
          pattern="org_[0-9A-HJKMNP-TV-Z]{26}"
          required
        />
      </label>
      <button type="submit" className={opsCta('outline')}>
        Look up
      </button>
    </form>
  );
}

function Requests({ requests }: { requests: BusinessDiscounting['requests'] }) {
  if (requests.length === 0)
    return <EmptyState title="None" body="This business has asked for no advance." />;
  return (
    <TableScroll label={`Requests: ${requests.length}`}>
      <table>
        <caption>Requests: {requests.length}</caption>
        <thead>
          <tr>
            <th scope="col">Invoice</th>
            <th scope="col">State</th>
            <th scope="col">Dates (IST)</th>
            <th scope="col" data-align="end">
              Invoice amount
            </th>
          </tr>
        </thead>
        <tbody>
          {requests.map((r) => {
            const state = REQUEST_STATE[r.status];
            const decline = declineLine(r);
            return (
              <tr key={r.id} data-slot="discount-request">
                <td>
                  {r.invoiceNumber}
                  <p className={cn(HINT, 'mt-1')}>
                    <Link href={`/marketplace/orders/${r.orderId}`} className={ROW_LINK}>
                      <code className={CODE}>{r.orderId}</code>
                    </Link>{' '}
                    · consent <code className={CODE}>{r.consentId}</code>
                  </p>
                </td>
                <td>
                  <Badge tone={state.tone}>{state.text}</Badge>
                  {decline ? <p className={cn(HINT, 'mt-1')}>{decline}</p> : null}
                </td>
                <td>
                  Asked {moment(r.createdAt)}
                  {r.kfsAcceptedAt ? (
                    <p className={HINT}>Accepted {moment(r.kfsAcceptedAt)}</p>
                  ) : null}
                  {r.disbursedAt ? <p className={HINT}>Paid {moment(r.disbursedAt)}</p> : null}
                  {r.closedAt ? <p className={HINT}>Settled {moment(r.closedAt)}</p> : null}
                </td>
                <td data-align="end">{rupees(r.invoicePaise)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}

/** TP-09 (milestone-discounting.md §7): a contractor's advances on its completed milestones. */
function MilestoneRequests({ requests }: { requests: BusinessDiscounting['milestoneRequests'] }) {
  if (requests.length === 0)
    return (
      <EmptyState title="None" body="This business has asked for no advance on a milestone." />
    );
  return (
    <TableScroll label={`Milestone requests: ${requests.length}`}>
      <table>
        <caption>Milestone requests: {requests.length}</caption>
        <thead>
          <tr>
            <th scope="col">Milestone</th>
            <th scope="col">State</th>
            <th scope="col">Dates (IST)</th>
            <th scope="col" data-align="end">
              Milestone amount
            </th>
          </tr>
        </thead>
        <tbody>
          {requests.map((r) => {
            const state = REQUEST_STATE[r.status];
            return (
              <tr key={r.id} data-slot="milestone-request">
                <td>
                  {r.label}
                  <p className={cn(HINT, 'mt-1')}>
                    <code className={CODE}>{r.milestoneId}</code> · consent{' '}
                    <code className={CODE}>{r.consentId}</code> ({r.consentState})
                  </p>
                </td>
                <td>
                  <Badge tone={state.tone}>{state.text}</Badge>
                  {r.status === 'declined' && r.declineReason ? (
                    <p className={cn(HINT, 'mt-1')}>The lender declined: {r.declineReason}</p>
                  ) : null}
                </td>
                <td>
                  Asked {moment(r.createdAt)}
                  {r.disbursedAt ? <p className={HINT}>Paid {moment(r.disbursedAt)}</p> : null}
                  {r.closedAt ? <p className={HINT}>Settled {moment(r.closedAt)}</p> : null}
                </td>
                <td data-align="end">{rupees(r.amountPaise)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}

function Consents({ consents }: { consents: BusinessDiscounting['consents'] }) {
  if (consents.length === 0)
    return <EmptyState title="None" body="This business gave no consent." />;
  return (
    <TableScroll label={`Consents: ${consents.length}`}>
      <table>
        <caption>Consents: {consents.length}</caption>
        <thead>
          <tr>
            <th scope="col">Consent</th>
            <th scope="col">State</th>
            <th scope="col">Shares</th>
            <th scope="col">Given and ends (IST)</th>
          </tr>
        </thead>
        <tbody>
          {consents.map((c) => {
            const state = CONSENT_STATE[c.state];
            return (
              <tr key={c.id} data-slot="discount-consent">
                <td>
                  <code className={CODE}>{c.id}</code>
                  <p className={cn(HINT, 'mt-1')}>
                    To {c.lender} · version {c.version}
                  </p>
                </td>
                <td>
                  <Badge tone={state.tone}>{state.text}</Badge>
                  {lenderUntold(c) ? (
                    <p className={cn(HINT, 'mt-1')}>The lender is not yet told; retried.</p>
                  ) : null}
                </td>
                <td>{fieldsLine(c.fields)}</td>
                <td>
                  {moment(c.givenAt)}
                  <p className={HINT}>
                    {c.revokedAt ? `Revoked ${moment(c.revokedAt)}` : `Ends ${moment(c.expiresAt)}`}
                  </p>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}

export default async function InvoiceDiscountingPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'finance:reconciliation:read')) notFound();
  const query = await searchParams;
  const orgId = orgOf(one(query.org));
  const filter = filterOf({ status: one(query.status), kind: one(query.kind) });
  const raw = one(query.before);
  const before = raw && REQUEST_ID.test(raw) ? raw : undefined;
  // Across every business: each by legal name where the viewer may read the network (FI-15);
  // that read never rejects, and the ids show instead.
  const [across, parties] = orgId
    ? [null, new Map<string, string>()]
    : await Promise.all([
        coreApi(staff.token)
          .GET('/admin/invoice-discounting/requests', {
            params: { query: { ...filter, ...(before ? { before } : {}) } },
          })
          .catch(() => null),
        partyNames(staff),
      ]);
  const read = orgId
    ? await coreApi(staff.token)
        .GET('/admin/orgs/{orgId}/invoice-discounting', { params: { path: { orgId } } })
        .catch(() => null)
    : null;
  const data = read?.data ?? null;
  return (
    <Page>
      <OpsHead
        title="Invoice discounting"
        lede="A supplier’s requests to a partner lender for an advance on its delivered invoices, and the consents it gave to share them. The lender decides and pays the supplier directly; nothing here moves money."
      />
      <Lookup orgId={orgId} />
      {orgId === null ? (
        <>
          <p className={HINT}>Type a business’s ID to see its consents too.</p>
          <AcrossBusinesses
            list={across?.data ?? null}
            parties={parties}
            filter={filter}
            paged={before !== undefined}
          />
        </>
      ) : data === null ? (
        <ErrorState title="It did not load" body="Refresh the page in a moment." />
      ) : (
        <>
          <p className={HINT}>
            <code className={CODE}>{orgId}</code> · open requests on invoices of{' '}
            {rupees(openPaise(data.requests))} ·{' '}
            <Link href={`/marketplace/suppliers/${orgId}`} className={ROW_LINK}>
              Its supplier page
            </Link>
          </p>
          <ListCard id="requests" title="Requests">
            <Requests requests={data.requests} />
          </ListCard>
          <ListCard id="milestone-requests" title="Advances on milestones">
            <MilestoneRequests requests={data.milestoneRequests} />
          </ListCard>
          <ListCard id="consents" title="Consents">
            <Consents consents={data.consents} />
          </ListCard>
        </>
      )}
    </Page>
  );
}
