// Warranty claims on the seller's goods (warranties.md §3, §4, W4): those to answer first (48 hours
// from filing), then replacements under way (14 days), then declined and closed ones. Each row is
// the product, its state in words and its deadlines, marked when one has passed; it opens the
// claim, where the seller answers. In the app's look (TF-UI-40): each group a white list card, an
// overdue row washed in red with the word "Overdue" beside its deadline.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  CELL_LATE,
  CELL_SUB,
  EmptyState,
  HubHead,
  ListCard,
  NotDone,
  Page,
  ROW_LINK,
  StateBadge,
  TABLE,
  TEXT_LINK,
  TableBox,
} from '../../../components/ds';
import { CoreApiUnavailable, warrantyClaims } from '../../../lib/api';
import { moment } from '../../../lib/format';
import { requireSeller } from '../../../lib/session';
import {
  CLAIM_STATUS,
  claimDeadlines,
  groupClaims,
  isOverdue,
  type WarrantyClaimSummary,
} from '../../../lib/warranty-claims';

export const metadata: Metadata = { title: 'Warranty claims' };

type Group = ReturnType<typeof groupClaims>[number];

/** The deadlines that still count, or the last one met, as the row shows them. */
function Deadlines({ claim, now }: { claim: WarrantyClaimSummary; now: Date }) {
  const live = claim.status === 'open' || claim.status === 'in_progress';
  if (!live) return <span className={CELL_SUB}>{moment(claim.updatedAt)}</span>;
  return (
    <>
      {claimDeadlines(claim, now)
        .filter((d) => claim.status === 'open' || d.key === 'resolve')
        .map((d) => (
          <span key={d.key} className={d.overdue ? CELL_LATE : CELL_SUB}>
            {d.label} {moment(d.at)}
            {d.overdue ? (
              <>
                {' '}
                <StateBadge tone="problem">Overdue</StateBadge>
              </>
            ) : null}
          </span>
        ))}
    </>
  );
}

function ClaimGroup({ group, now }: { group: Group; now: Date }) {
  return (
    <ListCard
      id={`claims-${group.key}`}
      title={
        <>
          {group.label} <span className="font-normal text-ink-muted">({group.claims.length})</span>
        </>
      }
    >
      <TableBox label={group.label} className="border-0">
        <table className={TABLE.table}>
          <caption className={TABLE.caption}>{group.label}</caption>
          <thead>
            <tr>
              <th scope="col" className={TABLE.th}>
                Product
              </th>
              <th scope="col" className={TABLE.th}>
                State
              </th>
              <th scope="col" className={TABLE.th}>
                Deadline
              </th>
            </tr>
          </thead>
          <tbody>
            {group.claims.map((claim) => {
              const status = CLAIM_STATUS[claim.status];
              return (
                <tr
                  key={claim.id}
                  data-tone={isOverdue(claim, now) ? 'problem' : undefined}
                  className="data-[tone=problem]:bg-danger-bg"
                >
                  <td className={TABLE.td}>
                    <Link href={`/warranty-claims/${claim.id}`} className={ROW_LINK}>
                      {claim.title}
                    </Link>
                    <span className={CELL_SUB}>Filed {moment(claim.createdAt)}</span>
                  </td>
                  <td className={TABLE.td}>
                    <StateBadge tone={status.tone}>{status.label}</StateBadge>
                  </td>
                  <td className={TABLE.td}>
                    <Deadlines claim={claim} now={now} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableBox>
    </ListCard>
  );
}

export default async function WarrantyClaimsPage() {
  const seller = await requireSeller('/warranty-claims');
  const claims = await warrantyClaims(seller).catch((error: unknown) => {
    if (error instanceof CoreApiUnavailable) return null;
    throw error;
  });
  const now = new Date();
  const groups = claims ? groupClaims(claims) : [];
  return (
    <Page>
      <HubHead
        title="Warranty claims"
        lede="A customer claims on a product still under its warranty. Answer within 48 hours: accept and the goods are collected and replaced from the same listing, with no refund; or decline with your reason. A replacement is due within 14 days."
      />
      {claims === null ? (
        <NotDone text="Warranty claims are unavailable for a moment; refresh to try again." />
      ) : claims.length === 0 ? (
        <EmptyState title="No warranty claims">
          When a customer claims on a product you sold, it shows here and we tell your owners. See
          also{' '}
          <Link href="/returns" className={TEXT_LINK}>
            returns and claims
          </Link>{' '}
          within the return window.
        </EmptyState>
      ) : null}
      {groups.map((group) => (
        <ClaimGroup key={group.key} group={group} now={now} />
      ))}
    </Page>
  );
}
