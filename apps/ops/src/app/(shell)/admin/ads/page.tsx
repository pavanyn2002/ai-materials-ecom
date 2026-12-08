// Sponsored campaigns (sponsored-placement.md §3, §7): every seller's campaign not ended, those
// waiting for review first, with what it bids on and its spend today. ads:read sees them;
// ads:manage approves or rejects one in review and suspends, reinstates or ends one at once.
// In the admin's look (TF-UI-40): the head with the campaigns waiting, the campaigns in a list
// card, each one's moves as small forms in its row.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ListCard, OPS_CONTROL, OpsHead, Page, cn } from '../../../../components/ds';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Select,
  ErrorState,
  TableScroll,
  type Tone,
} from '../../../../components/kit';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { errorCode } from '../../../../lib/messages';
import { rupees } from '../../../../lib/money';
import { NameOrId } from '../../../../components/person';
import { partyNames } from '../../../../lib/party-names';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { issueAdStatements, moveCampaign, voidCampaignDay } from './actions';

export const metadata: Metadata = { title: 'Sponsored campaigns' };

type Listed = CoreApiPaths['/admin/ads/campaigns']['get']['responses'][200]['content'];
type Campaign = Listed['application/json']['campaigns'][number];
type Status = Campaign['status'];

const STATUSES: Record<Status, { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  review: { label: 'Waiting for review', tone: 'warning' },
  active: { label: 'Running', tone: 'success' },
  paused: { label: 'Paused by the seller', tone: 'info' },
  suspended: { label: 'Suspended', tone: 'danger' },
  ended: { label: 'Ended', tone: 'neutral' },
};

/** The moves Ops have from each state, and whether each needs a note for the seller. */
const MOVES: Record<Status, { move: string; label: string; note: boolean }[]> = {
  draft: [],
  review: [
    { move: 'approve', label: 'Approve', note: false },
    { move: 'reject', label: 'Reject', note: true },
  ],
  active: [{ move: 'suspend', label: 'Suspend', note: true }],
  paused: [{ move: 'suspend', label: 'Suspend', note: true }],
  suspended: [
    { move: 'reinstate', label: 'Reinstate', note: false },
    { move: 'end', label: 'End', note: false },
  ],
  ended: [],
};

function bids(c: Campaign): string {
  const words = c.keywords.map((k) => `“${k.keyword}” ${rupees(k.bidPaise)}`);
  const places = c.categories.map((k) => `category ${k.categoryId} ${rupees(k.bidPaise)}`);
  return [...words, ...places].join(', ');
}

function Moves({ campaign }: { campaign: Campaign }) {
  if (MOVES[campaign.status].length === 0) return null;
  return (
    <div className="flex min-w-60 flex-col items-start gap-2">
      {MOVES[campaign.status].map((m) => (
        <form
          key={m.move}
          action={moveCampaign}
          className="flex w-full flex-wrap items-center gap-2"
        >
          <input type="hidden" name="id" value={campaign.id} />
          <input type="hidden" name="move" value={m.move} />
          <input type="hidden" name="version" value={campaign.version} />
          {m.note ? (
            <input
              name="note"
              required
              maxLength={500}
              aria-label={`Why, for ${campaign.name}`}
              placeholder="Why, for the seller"
              className={cn(OPS_CONTROL, 'min-h-8 sm:w-56')}
            />
          ) : null}
          <Button type="submit" variant="secondary" size="sm">
            {m.label} {campaign.name}
          </Button>
        </form>
      ))}
    </div>
  );
}

/** A disputed day's clicks voided: which campaign, which day (IST), and why. */
function VoidDayForm({
  campaigns,
  parties,
}: {
  campaigns: readonly Campaign[];
  /** Businesses' legal names by org id, where the viewer may read them; else the ids show. */
  parties: ReadonlyMap<string, string>;
}) {
  return (
    <Card
      title="Void a disputed day"
      description="The campaign’s counted clicks that day are no longer charged and leave the month’s invoice. A month already invoiced cannot change."
    >
      <form action={voidCampaignDay} className="grid gap-3 sm:grid-cols-2">
        <Select
          label="Campaign"
          name="id"
          required
          options={campaigns.map((c) => ({
            value: c.id,
            label: `${c.name} (${parties.get(c.sellerOrgId) ?? c.sellerOrgId})`,
          }))}
        />
        <Input label="Day" name="day" type="date" required />
        <Input
          label="Why"
          name="reason"
          required
          minLength={3}
          maxLength={500}
          fieldClassName="sm:col-span-2"
        />
        <div className="sm:col-span-2">
          <Button type="submit" variant="danger">
            Void the day’s clicks
          </Button>
        </div>
      </form>
    </Card>
  );
}

export default async function AdsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'ads:read')) notFound();
  const query = await searchParams;
  // Businesses by legal name where the viewer may read the network (FI-15); the read never
  // rejects, and the ids show instead.
  const [{ data, error }, parties] = await Promise.all([
    coreApi(staff.token).GET('/admin/ads/campaigns'),
    partyNames(staff),
  ]);
  const campaigns = data?.campaigns ?? [];
  const manage = can(staff, 'ads:manage');
  const waiting = campaigns.filter((c) => c.status === 'review').length;
  return (
    <Page>
      <OpsHead
        title="Sponsored campaigns"
        lede="Sellers’ ads above search results and collections, labelled Sponsored. A campaign runs only once approved; suspending one stops its ads within a minute and no click on it is charged after."
        counts={data ? [{ key: 'waiting', value: waiting, label: 'waiting' }] : undefined}
      />
      <Flash
        notice={one(query.notice)}
        error={one(query.error) ?? (error ? errorCode(error) : undefined)}
      />
      <ListCard>
        {!data ? (
          <div className="p-5">
            <ErrorState
              title="Campaigns did not load"
              body="Nothing was changed. Refresh to try again."
            />
          </div>
        ) : campaigns.length === 0 ? (
          <EmptyState title="No campaigns" body="Sellers write them in Seller Hub." />
        ) : (
          <TableScroll label="Sponsored campaigns">
            <table>
              <caption>Sponsored campaigns</caption>
              <thead>
                <tr>
                  {['Campaign', 'Seller', 'Bids', 'Today', 'Status', 'Change'].map((h) => (
                    <th key={h} scope="col">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {campaigns.map((c) => (
                  <tr key={c.id}>
                    <td className="font-semibold">{c.name}</td>
                    <td>
                      <NameOrId id={c.sellerOrgId} name={parties.get(c.sellerOrgId)} />
                    </td>
                    <td>{bids(c)}</td>
                    <td className="whitespace-nowrap">
                      {rupees(c.today.spentPaise)} of {rupees(c.today.budgetPaise)}
                    </td>
                    <td>
                      <Badge tone={STATUSES[c.status].tone}>{STATUSES[c.status].label}</Badge>
                    </td>
                    <td>{manage ? <Moves campaign={c} /> : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
      {manage && campaigns.length > 0 && <VoidDayForm campaigns={campaigns} parties={parties} />}
      {can(staff, 'ads:invoices:issue') && (
        <Card
          title="Ad invoices"
          description="Each month’s clicks are invoiced with 18% GST on the 1st and taken from the seller’s payouts. Issue the invoices due now if the monthly run failed; nothing is issued twice."
        >
          <form action={issueAdStatements}>
            <Button type="submit" variant="secondary">
              Issue the invoices due
            </Button>
          </form>
        </Card>
      )}
    </Page>
  );
}
