// Categories to sell in (seller-hub.md §3, S2): the live catalogue tree with each category's
// request and Ops' note. An approval covers the categories below it; asking happens per category.
// In the app's look (TF-UI-40): the head with its figures, the tree in a white list card, a row's
// request opening in place.
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  Badge,
  CELL_FORM,
  CELL_MAIN,
  CELL_SUB,
  Done,
  FIELD,
  Figures,
  HINT,
  HUB_CONTROL,
  HubHead,
  ListCard,
  Muted,
  NotDone,
  Page,
  SUMMARY_CTA,
  Surface,
  TABLE,
  TEXT_LINK,
  TONE_BADGE,
  TableBox,
  cn,
  hubCta,
} from '../../../components/ds';
import { AlertIcon, CheckIcon, ClockIcon, ShieldIcon } from '../../../components/icons';
import { catalogueTree, categories, network } from '../../../lib/api';
import { APPROVAL_STATUS, categoryRows } from '../../../lib/categories';
import { count, day } from '../../../lib/format';
import { errorText, noticeText } from '../../../lib/messages';
import { requireSeller } from '../../../lib/session';
import type { CategoryApprovalStatus } from '../../../lib/types';
import { askForCategory, withdrawCategory } from './actions';

export const metadata: Metadata = { title: 'Categories' };

type Search = Promise<Record<string, string | undefined>>;
type Row = ReturnType<typeof categoryRows>[number];

const ICON: Record<CategoryApprovalStatus, ReactNode> = {
  requested: <ClockIcon />,
  approved: <CheckIcon />,
  rejected: <ShieldIcon />,
  revoked: <ShieldIcon />,
  withdrawn: <AlertIcon />,
};

/** A category's indent under its parent, up to two steps. */
// i18n-ignore: class names
const INDENT = ['', 'pl-8', 'pl-12'] as const;

function State({ row }: { row: Row }) {
  const status = row.request?.status;
  if (status) {
    const shown = APPROVAL_STATUS[status];
    return (
      <Badge tone={TONE_BADGE[shown.tone]}>
        {ICON[status]} {shown.label}
      </Badge>
    );
  }
  return row.coveredBy ? (
    <Badge tone="success">
      <CheckIcon /> Approved above
    </Badge>
  ) : (
    <span className={HINT}>Not asked</span>
  );
}

/** An owner's change to one category: ask for it, or withdraw or stop selling in it. */
function Change({ row }: { row: Row }) {
  if (row.canAsk) {
    return (
      <details>
        <summary className={cn(SUMMARY_CTA, 'whitespace-nowrap')}>Ask for {row.name}</summary>
        <form action={askForCategory} className={CELL_FORM}>
          <input type="hidden" name="categoryId" value={row.id} />
          <label className={FIELD}>
            <span>What you stock (optional)</span>
            <textarea
              name="note"
              maxLength={500}
              placeholder="Brands and ranges, e.g. Kajaria and Somany floor tiles."
              className={cn(HUB_CONTROL, 'min-h-20')}
            />
          </label>
          <button type="submit" className={cn(hubCta('brand', 'sm'), 'self-start')}>
            Ask to sell in {row.name}
          </button>
        </form>
      </details>
    );
  }
  if (!row.canWithdraw) return null;
  return (
    <form action={withdrawCategory}>
      <input type="hidden" name="categoryId" value={row.id} />
      <button type="submit" className={cn(hubCta('ghost', 'sm'), 'whitespace-nowrap')}>
        {row.request?.status === 'approved'
          ? `Stop selling in ${row.name}`
          : `Withdraw ${row.name}`}
      </button>
    </form>
  );
}

function Tree({ rows, owner }: { rows: readonly Row[]; owner: boolean }) {
  return (
    <ListCard>
      <TableBox label="Categories and your requests">
        <table className={TABLE.table}>
          <caption className={TABLE.caption}>Categories and your requests</caption>
          <thead>
            <tr>
              <th scope="col" className={TABLE.th}>
                Category
              </th>
              <th scope="col" className={TABLE.th}>
                State
              </th>
              <th scope="col" className={TABLE.th}>
                Our note
              </th>
              {owner ? (
                <th scope="col" className={TABLE.th}>
                  Change
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={cn(TABLE.td, 'min-w-48', INDENT[Math.min(row.depth, 2)])}>
                  <span className={CELL_MAIN}>{row.name}</span>
                  {row.coveredBy ? (
                    <span className={CELL_SUB}>Covered by {row.coveredBy}</span>
                  ) : null}
                </td>
                <td className={TABLE.td}>
                  <State row={row} />
                </td>
                <td className={cn(TABLE.td, 'min-w-48')}>
                  {row.request?.decisionNote ? (
                    <>
                      <span className={CELL_MAIN}>{row.request.decisionNote}</span>
                      {row.request.decidedAt ? (
                        <span className={CELL_SUB}>{day(row.request.decidedAt)}</span>
                      ) : null}
                    </>
                  ) : (
                    <span className={HINT}>—</span>
                  )}
                </td>
                {owner ? (
                  <td className={TABLE.td}>
                    <Change row={row} />
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </TableBox>
    </ListCard>
  );
}

export default async function CategoriesPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const seller = await requireSeller('/categories');
  const [view, asked, tree] = await Promise.all([
    network(seller),
    categories(seller),
    catalogueTree(),
  ]);
  const rows = categoryRows(tree, asked);
  const approved = asked.filter((c) => c.status === 'approved').length;
  const waiting = asked.filter((c) => c.status === 'requested').length;
  const owner = seller.isOwner && view !== null;

  return (
    <Page>
      <HubHead
        title="Categories"
        lede="Ask to sell in the categories you stock; we approve each once we know your range. An approval covers every category below it."
      />
      <Done text={noticeText(params.notice)} />
      <NotDone text={errorText(params.error)} />
      <Figures
        label="Your categories"
        items={[
          { key: 'approved', label: 'Approved', value: count(approved) },
          { key: 'waiting', label: 'With us', value: count(waiting) },
        ]}
      />
      {!view ? (
        <Surface>
          <p className="text-sm leading-relaxed text-ink">
            Save your{' '}
            <Link href="/onboarding#business" className={TEXT_LINK}>
              business details
            </Link>{' '}
            first; then ask for categories.
          </p>
        </Surface>
      ) : null}

      <Tree rows={rows} owner={owner} />
      {rows.length === 0 ? (
        <Surface>
          <Muted>The catalogue has no open categories yet.</Muted>
        </Surface>
      ) : null}
    </Page>
  );
}
