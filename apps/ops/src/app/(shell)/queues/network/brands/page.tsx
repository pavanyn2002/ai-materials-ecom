// Brand claims (supply-chain.md §4, S1): sellers claim a brand with its trade mark number; Ops
// check it at the registry and verify or reject it, oldest first, and may revoke a verified brand
// (its authorisations, restricted lines and badges lapse with it). In the admin's look
// (TF-UI-30): the claims in a list card, each decision a small form in its row.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ListCard, OpsHead, Page, ROW_LINK } from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Button, EmptyState, Input, TableScroll } from '../../../../../components/kit';
import { can, coreApi, requireStaff } from '../../../../../lib/server';
import { decideBrand } from './actions';

export const metadata: Metadata = { title: 'Brand claims' };

const STATUS_LABEL: Record<string, string> = {
  pending: 'Waiting',
  verified: 'Verified',
  rejected: 'Rejected',
  revoked: 'Revoked',
};

function Decision({
  brandId,
  decision,
  label,
}: {
  brandId: string;
  decision: string;
  label: string;
}) {
  return (
    <form action={decideBrand} className="flex min-w-56 flex-col items-start gap-2">
      <input type="hidden" name="brandId" value={brandId} />
      <input type="hidden" name="decision" value={decision} />
      <Input
        label={`Note for the record (${label.toLowerCase()})`}
        name="note"
        required
        minLength={3}
        maxLength={1000}
        fieldClassName="w-full"
      />
      <Button type="submit" variant="secondary" size="sm">
        {label}
      </Button>
    </form>
  );
}

export default async function BrandClaimsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'network:read')) notFound();
  const query = await searchParams;
  const api = coreApi(staff.token);
  const [pending, verified] = await Promise.all(
    (['pending', 'verified'] as const).map(async (status) => {
      const res = await api.GET('/admin/network/brands', { params: { query: { status } } });
      if (!res.data) throw new Error(`brand claims (${status}): HTTP ${res.response.status}`);
      return res.data.brands;
    }),
  );
  const manage = can(staff, 'network:manage');
  const rows = [...pending!, ...verified!];
  return (
    <Page>
      <OpsHead
        back={{ href: '/queues/network', label: 'Vendors & sellers' }}
        title="Brand claims"
        lede="A verified seller claims a brand with its trade mark number. Check the registry, then verify it: the brand then authorises distributors and dealers and may restrict lines."
        counts={[{ key: 'waiting', value: pending!.length, label: 'waiting' }]}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ListCard>
        {rows.length === 0 ? (
          <EmptyState title="No brand claims." />
        ) : (
          <TableScroll label="Brand claims, waiting first">
            <table>
              <caption>Brand claims, waiting first</caption>
              <thead>
                <tr>
                  <th scope="col">Brand</th>
                  <th scope="col">Claimed by</th>
                  <th scope="col">Trade mark</th>
                  <th scope="col">State</th>
                  {manage ? <th scope="col">Decide</th> : null}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ brand, ownerName }) => (
                  <tr key={brand.id}>
                    <td>{brand.name}</td>
                    <td>
                      <Link href={`/queues/network/${brand.orgId}`} className={ROW_LINK}>
                        {ownerName}
                      </Link>
                    </td>
                    <td>{brand.trademarkNumber}</td>
                    <td>{STATUS_LABEL[brand.status] ?? brand.status}</td>
                    {manage ? (
                      <td>
                        <div className="flex flex-col gap-4">
                          {brand.status === 'pending' ? (
                            <>
                              <Decision brandId={brand.id} decision="approve" label="Verify" />
                              <Decision brandId={brand.id} decision="reject" label="Reject" />
                            </>
                          ) : (
                            <Decision brandId={brand.id} decision="revoke" label="Revoke" />
                          )}
                        </div>
                      </td>
                    ) : null}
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
