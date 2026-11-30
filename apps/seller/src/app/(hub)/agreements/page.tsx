// Rate agreements with the businesses you supply (rate-agreements.md A3, A4, §6; TD-27): each
// with its business, where it stands and its version in force. A row opens it, with the version
// waiting for you to confirm. In the app's look.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  CELL_SUB,
  EmptyState,
  HubHead,
  ListCard,
  Page,
  ROW_LINK,
  StateBadge,
  TABLE,
  TableBox,
} from '../../../components/ds';
import { day } from '../../../lib/format';
import { STANDING } from '../../../lib/rate-agreements';
import { coreApi, requireSeller } from '../../../lib/session';

export const metadata: Metadata = { title: 'Rate agreements' };

export default async function AgreementsPage() {
  const seller = await requireSeller('/agreements');
  const { data } = await coreApi(seller.token).GET('/v1/orgs/{orgId}/supplier-agreements', {
    params: { path: { orgId: seller.org.id } },
  });
  const agreements = data?.agreements ?? [];
  return (
    <Page>
      <HubHead
        title="Rate agreements"
        lede="Rates the businesses you supply agreed with you. Each version is yours to confirm; once confirmed, their orders at those rates come to you as any order."
      />
      {agreements.length === 0 ? (
        <EmptyState title="No agreements yet">
          A business you joined proposes one; it shows here for you to confirm.
        </EmptyState>
      ) : (
        <ListCard id="agreements" title="Agreements">
          <TableBox label="Agreements" className="border-0">
            <table className={TABLE.table}>
              <caption className={TABLE.caption}>Agreements</caption>
              <thead>
                <tr>
                  <th scope="col" className={TABLE.th}>
                    Agreement
                  </th>
                  <th scope="col" className={TABLE.th}>
                    State
                  </th>
                </tr>
              </thead>
              <tbody>
                {agreements.map((a) => (
                  <tr key={a.id}>
                    <td className={TABLE.td}>
                      <Link href={`/agreements/${a.id}`} className={ROW_LINK}>
                        {a.name}
                      </Link>
                      <span className={CELL_SUB}>
                        {a.partyName ?? 'A business'}
                        {a.inForce
                          ? ` · version ${a.inForce.version} until ${day(a.inForce.terms.validUntil)}`
                          : ''}
                      </span>
                    </td>
                    <td className={TABLE.td}>
                      <StateBadge tone={STANDING[a.standing].tone}>
                        {STANDING[a.standing].label}
                      </StateBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableBox>
        </ListCard>
      )}
    </Page>
  );
}
