// The seller's sponsored ads (sponsored-placement.md §3, §7): campaigns that place its own products
// above search results and collections, labelled "Sponsored", paid per click at the second price
// within a daily budget, reviewed by our team before they run; and the monthly ad invoices, taken
// from the seller's payouts. Owners write and run campaigns; members read them. In the app's look
// (TF-UI-40): the campaigns and the invoices in list cards, a new campaign's form in a panel.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Actions,
  CELL_MAIN,
  CELL_SUB,
  Done,
  EmptyState,
  FORM,
  Figures,
  HubHead,
  ListCard,
  MoveButtons,
  NotDone,
  Page,
  Panel,
  ROW_LINK,
  StateBadge,
  TABLE,
  TableBox,
  cn,
  hubCta,
} from '../../../components/ds';
import { CheckIcon, ClockIcon } from '../../../components/icons';
import { CampaignFieldset } from '../../../components/marketing-forms';
import { adCampaigns, adStatements, categories, offers } from '../../../lib/api';
import { count, monthName, rupees } from '../../../lib/format';
import { errorText, noticeText } from '../../../lib/messages';
import { requireSeller } from '../../../lib/session';
import type { AdCampaignView } from '../../../lib/types';
import { createCampaign, moveCampaign } from './actions';

export const metadata: Metadata = { title: 'Sponsored ads' };

type Search = Promise<Record<string, string | undefined>>;

const STATUS: Record<AdCampaignView['status'], { label: string; tone: string }> = {
  draft: { label: 'Draft', tone: 'todo' },
  review: { label: 'In review', tone: 'waiting' },
  active: { label: 'Running', tone: 'safe' },
  paused: { label: 'Paused', tone: 'waiting' },
  suspended: { label: 'Stopped by us', tone: 'problem' },
  ended: { label: 'Ended', tone: 'done' },
};

/** The moves an owner has from each state (sponsored-placement.md §3). */
const MOVES: Record<AdCampaignView['status'], { move: string; label: string }[]> = {
  draft: [
    { move: 'submit', label: 'Send for review' },
    { move: 'end', label: 'Discard' },
  ],
  review: [{ move: 'end', label: 'Withdraw' }],
  active: [
    { move: 'pause', label: 'Pause' },
    { move: 'end', label: 'End' },
  ],
  paused: [
    { move: 'resume', label: 'Resume' },
    { move: 'end', label: 'End' },
  ],
  suspended: [{ move: 'end', label: 'End' }],
  ended: [],
};

/** What the seller's payouts have given for an invoice; not known while Payments is away. */
const takenText = (paise: string | null) => (paise === null ? 'Not known just now' : rupees(paise));

const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

/** A new campaign's form: empty, from today. */
const NEW_CAMPAIGN = {
  name: '',
  offerIds: [] as string[],
  keywords: '',
  keywordBid: '',
  categoryId: '',
  categoryBid: '',
  budget: '',
  starts: '',
  ends: '',
};

/** What a campaign bids on, in words. */
function bidsText(c: AdCampaignView, categoryName: (id: string) => string): string {
  const words = c.keywords.map((k) => `“${k.keyword}” ${rupees(k.bidPaise)}`);
  const places = c.categories.map((k) => `${categoryName(k.categoryId)} ${rupees(k.bidPaise)}`);
  return [...words, ...places].join(', ');
}

type Statement = NonNullable<Awaited<ReturnType<typeof adStatements>>>[number];
type Category = Awaited<ReturnType<typeof categories>>[number];
type Offer = Awaited<ReturnType<typeof offers>>[number];

function CampaignsTable({
  mine,
  owner,
  titleOf,
  categoryName,
}: {
  mine: readonly AdCampaignView[];
  owner: boolean;
  titleOf: ReadonlyMap<string, string>;
  categoryName: (id: string) => string;
}) {
  return (
    <TableBox label="Your campaigns">
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>Your campaigns</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              Campaign
            </th>
            <th scope="col" className={TABLE.th}>
              Advertises
            </th>
            <th scope="col" className={cn(TABLE.th, 'text-right')}>
              Today
            </th>
            <th scope="col" className={TABLE.th}>
              State
            </th>
            {owner ? (
              <th scope="col" className={TABLE.th}>
                Change
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {mine.map((c) => (
            <tr key={c.id}>
              <td className={cn(TABLE.td, 'min-w-48')}>
                <span className={CELL_MAIN}>
                  <Link href={`/ads/${c.id}`} className={ROW_LINK}>
                    {c.name}
                  </Link>
                </span>
                <span className={CELL_SUB}>{bidsText(c, categoryName)}</span>
                {c.reviewNote ? <span className={CELL_SUB}>Our note: {c.reviewNote}</span> : null}
                {c.suspendedReason ? (
                  <span className={CELL_SUB}>Stopped: {c.suspendedReason}</span>
                ) : null}
              </td>
              <td className={cn(TABLE.td, 'min-w-48')}>
                {c.offerIds.map((id) => titleOf.get(id) ?? id).join(', ')}
              </td>
              <td className={cn(TABLE.td, TABLE.num)}>
                <span className={CELL_MAIN}>{rupees(c.today.spentPaise)}</span>
                <span className={CELL_SUB}>
                  of {rupees(c.today.budgetPaise)} · {count(c.today.clicks)} clicks
                </span>
              </td>
              <td className={TABLE.td}>
                <StateBadge tone={STATUS[c.status].tone}>
                  {c.status === 'active' ? <CheckIcon /> : <ClockIcon />}
                  {STATUS[c.status].label}
                </StateBadge>
              </td>
              {owner ? (
                <td className={TABLE.td}>
                  <MoveButtons
                    action={moveCampaign}
                    id={c.id}
                    version={c.version}
                    name={c.name}
                    moves={MOVES[c.status]}
                  />
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </TableBox>
  );
}

function Invoices({ statements }: { statements: readonly Statement[] }) {
  return (
    <ListCard id="invoices" title="Ad invoices">
      <TableBox label="Ad invoices">
        <table className={TABLE.table}>
          <caption className={TABLE.caption}>Ad invoices</caption>
          <thead>
            <tr>
              <th scope="col" className={TABLE.th}>
                Month
              </th>
              <th scope="col" className={TABLE.th}>
                Invoice
              </th>
              <th scope="col" className={cn(TABLE.th, 'text-right')}>
                Total with GST
              </th>
              <th scope="col" className={cn(TABLE.th, 'text-right')}>
                Taken from payouts
              </th>
            </tr>
          </thead>
          <tbody>
            {statements.map((s) => (
              <tr key={s.id}>
                <td className={cn(TABLE.td, 'whitespace-nowrap')}>
                  {monthName(s.month)} · {count(s.clicks)} clicks
                </td>
                <td className={TABLE.td}>{s.invoiceNumber ?? 'Being issued'}</td>
                <td className={cn(TABLE.td, TABLE.num)}>{rupees(s.totalPaise)}</td>
                <td className={cn(TABLE.td, TABLE.num)}>{takenText(s.recoveredPaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableBox>
    </ListCard>
  );
}

function NewCampaign({
  listed,
  approved,
}: {
  listed: readonly Offer[];
  approved: readonly Category[];
}) {
  return (
    <Panel id="new" title="New campaign">
      <form action={createCampaign} className={FORM}>
        <CampaignFieldset
          listed={listed}
          approved={approved}
          values={{ ...NEW_CAMPAIGN, starts: today() }}
        />
        <Actions>
          <button type="submit" className={hubCta('brand')}>
            Save the campaign
          </button>
        </Actions>
      </form>
    </Panel>
  );
}

export default async function AdsPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const seller = await requireSeller('/ads');
  const [mine, listed, allowed, statements] = await Promise.all([
    adCampaigns(seller),
    offers(seller),
    categories(seller),
    adStatements(seller),
  ]);
  const owner = seller.isOwner;
  const titleOf = new Map(listed.map((o) => [o.id, `${o.title} (${o.sku})`]));
  const approved = allowed.filter((c) => c.status === 'approved');
  const nameOf = new Map(allowed.map((c) => [c.categoryId, c.name ?? c.categoryId]));
  const categoryName = (id: string) => nameOf.get(id) ?? 'a category';
  const running = mine.filter((c) => c.status === 'active').length;

  return (
    <Page>
      <HubHead
        title="Sponsored ads"
        lede="Show your own products above search results and collections, labelled Sponsored. You pay only for clicks we count, at most your bid and usually less, never more than your daily budget. Our team reviews each campaign before it runs. The month's clicks are invoiced with 18% GST and taken from your next payouts."
      />
      <Done text={noticeText(params.notice)} />
      <NotDone text={errorText(params.error)} />
      <Figures
        label="Your campaigns"
        items={[{ key: 'running', label: 'Running', value: count(running) }]}
      />

      {mine.length === 0 ? (
        <EmptyState title="No campaign yet">
          Bid on the words buyers search for, or on a category you sell in.
        </EmptyState>
      ) : (
        <ListCard>
          <CampaignsTable mine={mine} owner={owner} titleOf={titleOf} categoryName={categoryName} />
        </ListCard>
      )}

      {statements && statements.length > 0 ? <Invoices statements={statements} /> : null}

      {owner ? <NewCampaign listed={listed} approved={approved} /> : null}
    </Page>
  );
}
