// Buyers' requests for missing products (buyer-extras.md DL11, §6; FG-13): a signed-in buyer
// asks Ops to add a product the catalogue lacks; Ops add it through the catalogue as usual and
// answer the request with the product, or decline it with a note. Oldest first, by state.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { HINT, ListCard, OpsHead, Page, ROW_LINK } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, Button, EmptyState, Input, TableScroll } from '../../../../components/kit';
import { TabLinks } from '../../../../components/tab-links';
import {
  isRequestStatus,
  REQUEST_STATUS,
  REQUEST_VIEWS,
  type OpsProductRequest,
  type RequestStatus,
} from '../../../../lib/buyer-extras';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { CatalogueTabs } from '../tabs';
import { answerRequest } from './actions';

export const metadata: Metadata = { title: 'Buyers’ requests' };

const PAGE = '/catalogue/product-requests';
const TABS = REQUEST_VIEWS.map((v) => ({
  key: v.key,
  label: v.label,
  href: `${PAGE}?status=${v.key}`,
}));

const EMPTY: Record<RequestStatus, string> = {
  open: 'Buyers ask from their account when they cannot find a product.',
  added: 'Requests answered with the product Ops added.',
  declined: 'Requests declined keep Ops’ note for the buyer.',
};

/** "15 Oct 2026" in India. */
const day = (at: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(
    new Date(at),
  );

function Answer({ request }: { request: OpsProductRequest }) {
  return (
    <div className="flex min-w-56 flex-col gap-4">
      <form action={answerRequest} className="flex flex-col items-start gap-2">
        <input type="hidden" name="requestId" value={request.id} />
        <input type="hidden" name="decision" value="added" />
        <Input
          label="The product added (its id or page)"
          name="productId"
          required
          placeholder="prd_…"
          fieldClassName="w-full"
        />
        <Button type="submit" variant="secondary" size="sm">
          Answer: added
        </Button>
      </form>
      <form action={answerRequest} className="flex flex-col items-start gap-2">
        <input type="hidden" name="requestId" value={request.id} />
        <input type="hidden" name="decision" value="declined" />
        <Input
          label="Why not (the buyer sees it)"
          name="note"
          required
          minLength={3}
          maxLength={500}
          fieldClassName="w-full"
        />
        <Button type="submit" variant="secondary" size="sm">
          Decline
        </Button>
      </form>
    </div>
  );
}

function RequestTable({
  rows,
  status,
  manage,
}: {
  rows: OpsProductRequest[];
  status: RequestStatus;
  manage: boolean;
}) {
  if (rows.length === 0) return <EmptyState title="Nothing here" body={EMPTY[status]} />;
  const answering = manage && status === 'open';
  return (
    <TableScroll label={`Requests: ${rows.length}`}>
      <table>
        <caption>Requests: {rows.length}</caption>
        <thead>
          <tr>
            <th scope="col">Product asked for</th>
            <th scope="col">Details</th>
            <th scope="col">Asked</th>
            <th scope="col">State</th>
            {answering ? <th scope="col">Answer</th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const shown = REQUEST_STATUS[r.status];
            return (
              <tr key={r.id}>
                <td>
                  {r.name}
                  {r.brand ? <span className={`${HINT} block`}>{r.brand}</span> : null}
                </td>
                <td>
                  {r.description ? <p>{r.description}</p> : null}
                  {r.link ? <span className={`${HINT} block break-all`}>{r.link}</span> : null}
                </td>
                <td>{day(r.createdAt)}</td>
                <td>
                  <Badge tone={shown.tone}>{shown.label}</Badge>
                  {r.productId ? (
                    <Link
                      href={`/catalogue/products/${r.productId}`}
                      className={`${ROW_LINK} block`}
                    >
                      The product
                    </Link>
                  ) : null}
                  {r.decisionNote ? (
                    <span className={`${HINT} block`}>{r.decisionNote}</span>
                  ) : null}
                </td>
                {answering ? (
                  <td>
                    <Answer request={r} />
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}

export default async function ProductRequestsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:read')) notFound();
  const query = await searchParams;
  const raw = one(query.status) ?? '';
  const status: RequestStatus = isRequestStatus(raw) ? raw : 'open';
  const res = await coreApi(staff.token).GET('/admin/catalogue/product-requests', {
    params: { query: { status } },
  });
  if (!res.data) throw new Error(`product requests: HTTP ${res.response.status}`);
  const rows = res.data.requests;
  return (
    <Page>
      <CatalogueTabs current="product-requests" />
      <OpsHead
        title="Buyers’ requests"
        lede="Products buyers asked for because they could not find them, oldest first. Add the product through the catalogue as usual, then answer the request with it; or decline with a note the buyer sees."
        counts={
          status === 'open' ? [{ key: 'open', value: rows.length, label: 'waiting' }] : undefined
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <TabLinks label="Requests by state" tabs={TABS} current={status} />
      <ListCard>
        <RequestTable rows={rows} status={status} manage={can(staff, 'catalogue:manage')} />
      </ListCard>
    </Page>
  );
}
