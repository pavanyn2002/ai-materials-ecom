// Product proposals (marketplace-operations.md §2, §3, M4; seller-hub.md Q6): products the seller
// stocks that our catalogue lacks, each with our answer. A proposal starts here or from an upload
// row that matched no product; our catalogue team adds it as a draft, completes and publishes it,
// and the seller lists it then. Owners propose and withdraw (Q4). In the app's look (TF-UI-40):
// the head with its figures, the form in a panel, then the proposals in a white list card.
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  Badge,
  CELL_MAIN,
  CELL_SUB,
  CODE,
  Done,
  EmptyState,
  FORM,
  Figures,
  HINT,
  HubHead,
  ListCard,
  Muted,
  NotDone,
  Page,
  Panel,
  TABLE,
  TEXT_LINK,
  TONE_BADGE,
  TableBox,
  cn,
  hubCta,
} from '../../../../components/ds';
import { AlertIcon, CheckIcon, ClockIcon, ShieldIcon } from '../../../../components/icons';
import { ProposalFields } from '../../../../components/proposal-fields';
import { catalogueTree, hubSettings, proposals } from '../../../../lib/api';
import { categoryRows } from '../../../../lib/categories';
import { count, day } from '../../../../lib/format';
import { errorText, noticeText } from '../../../../lib/messages';
import { canWithdraw, photosText, PROPOSAL_STATUS } from '../../../../lib/proposals';
import { requireSeller } from '../../../../lib/session';
import type { ProposalStatus } from '../../../../lib/types';
import { proposeProduct, withdrawProposal } from './actions';

export const metadata: Metadata = { title: 'Product proposals' };

type Search = Promise<Record<string, string | undefined>>;
type Proposal = Awaited<ReturnType<typeof proposals>>[number];

const ICON: Record<ProposalStatus, ReactNode> = {
  open: <ClockIcon />,
  accepted: <CheckIcon />,
  rejected: <ShieldIcon />,
  withdrawn: <AlertIcon />,
};

function ProposalRow({
  p,
  category,
  owner,
}: {
  p: Proposal;
  category: string | undefined;
  owner: boolean;
}) {
  const shown = PROPOSAL_STATUS[p.status];
  const photos = photosText(p);
  return (
    <tr>
      <td className={cn(TABLE.td, 'min-w-56')}>
        <span className={CELL_MAIN}>{p.title}</span>
        <span className={CELL_SUB}>
          {p.brand} · {p.model}
          {category ? ` · ${category}` : ''}
          {p.gtin ? (
            <>
              {' · '}
              <code className={CODE}>{p.gtin}</code>
            </>
          ) : null}
        </span>
        {photos ? <span className={CELL_SUB}>{photos}</span> : null}
      </td>
      <td className={cn(TABLE.td, 'whitespace-nowrap')}>{day(p.createdAt)}</td>
      <td className={cn(TABLE.td, 'min-w-48')}>
        <Badge tone={TONE_BADGE[shown.tone]}>
          {ICON[p.status]} {shown.label}
        </Badge>
        <span className={cn(CELL_SUB, 'mt-1')}>{shown.detail}</span>
      </td>
      <td className={cn(TABLE.td, 'min-w-48')}>
        {p.decisionNote ? (
          <>
            <span className={CELL_MAIN}>{p.decisionNote}</span>
            {p.decidedAt ? <span className={CELL_SUB}>{day(p.decidedAt)}</span> : null}
          </>
        ) : (
          <span className={HINT}>—</span>
        )}
      </td>
      {owner ? (
        <td className={TABLE.td}>
          {canWithdraw(p) ? (
            <form action={withdrawProposal}>
              <input type="hidden" name="proposalId" value={p.id} />
              <button type="submit" className={hubCta('ghost', 'sm')}>
                Withdraw<span className="sr-only"> {p.title}</span>
              </button>
            </form>
          ) : null}
        </td>
      ) : null}
    </tr>
  );
}

function Mine({
  mine,
  categoryName,
  owner,
}: {
  mine: readonly Proposal[];
  categoryName: ReadonlyMap<string, string | null>;
  owner: boolean;
}) {
  const columns = ['Product', 'Proposed', 'State', 'Our note', ...(owner ? ['Change'] : [])];
  return (
    <TableBox label="Your product proposals, newest first">
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>Your product proposals, newest first</caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c} scope="col" className={TABLE.th}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {mine.map((p) => (
            <ProposalRow
              key={p.id}
              p={p}
              category={(p.categoryId && categoryName.get(p.categoryId)) || undefined}
              owner={owner}
            />
          ))}
        </tbody>
      </table>
    </TableBox>
  );
}

export default async function ProposalsPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const seller = await requireSeller('/listings/proposals');
  const [mine, tree, settings] = await Promise.all([
    proposals(seller),
    catalogueTree(),
    hubSettings(),
  ]);
  const choices = categoryRows(tree, []).map(({ id, name, depth }) => ({ id, name, depth }));
  const categoryName = new Map(tree.map((c) => [c.id, c.name]));
  const open = mine.filter((p) => p.status === 'open').length;
  const added = mine.filter((p) => p.status === 'accepted').length;

  return (
    <Page>
      <HubHead
        back={{ href: '/listings/upload', label: 'Bulk upload' }}
        title="Product proposals"
        lede="Products you stock that our catalogue lacks. Our catalogue team adds each one it accepts as a draft, completes and publishes it; then you list it like any other."
      />
      <Done text={noticeText(params.notice)} />
      <NotDone text={errorText(params.error)} />
      <Figures
        label="Your proposals in numbers"
        items={[
          { key: 'open', label: 'With us', value: count(open) },
          { key: 'added', label: 'Added', value: count(added) },
        ]}
      />

      <Panel id="propose" title="Propose a product">
        {seller.isOwner ? (
          <form action={proposeProduct} className={FORM}>
            <Muted>
              Check the bulk upload first: a row that finds no product can be proposed from its
              line, with its brand and model filled in. Have the maker’s brochure or photos?{' '}
              <Link href="/listings/extract" className={TEXT_LINK}>
                Fill in from a brochure
              </Link>
              .
            </Muted>
            <ProposalFields categories={choices} maxPhotos={settings.proposalPhotos} />
            <div>
              <button type="submit" className={hubCta('brand')}>
                Propose the product
              </button>
            </div>
          </form>
        ) : (
          <Muted>Only the business’s owners propose products.</Muted>
        )}
      </Panel>

      {mine.length === 0 ? (
        <section aria-labelledby="mine-title" className="flex flex-col gap-3">
          <h2 id="mine-title" className="font-heading text-lg font-semibold text-ink sm:text-xl">
            Your proposals
          </h2>
          <EmptyState level={3} title="No proposals yet">
            When an upload finds no product for a row, propose it from the report, or above.
          </EmptyState>
        </section>
      ) : (
        <ListCard id="mine" title="Your proposals">
          <Mine mine={mine} categoryName={categoryName} owner={seller.isOwner} />
        </ListCard>
      )}
    </Page>
  );
}
