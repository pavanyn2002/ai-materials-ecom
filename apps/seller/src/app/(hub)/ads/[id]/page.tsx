// One sponsored campaign of the seller's (sponsored-placement.md §3, §7;
// offers-marketing-screens.md): what it advertises, bids on and spent today, our team's note, and
// for an owner its edit form. A draft changes in full; once sent for review its offers, words and
// categories stay, and its name, daily budget, bids and last day change (its start only while in
// review); an ended one is read only. In the look of Seller Hub's record pages (TF-UI-40).
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  Actions,
  Done,
  FIELD_ROW,
  FORM,
  Facts,
  Field,
  HINT,
  HUB_CONTROL,
  HubHead,
  NotDone,
  Page,
  Panel,
  StateBadge,
  hubCta,
} from '../../../../components/ds';
import { CampaignFieldset } from '../../../../components/marketing-forms';
import { categories, offers } from '../../../../lib/api';
import { calendarDay, count, rupees } from '../../../../lib/format';
import { campaignValues } from '../../../../lib/marketing';
import { errorText, noticeText } from '../../../../lib/messages';
import { CAMPAIGN_ID } from '../../../../lib/paths';
import { coreApi, requireSeller } from '../../../../lib/session';
import type { AdCampaignView } from '../../../../lib/types';
import { updateCampaign } from '../actions';

export const metadata: Metadata = { title: 'Sponsored campaign' };

type Params = Promise<{ id: string }>;
type Search = Promise<Record<string, string | undefined>>;

const STATUS: Record<AdCampaignView['status'], { label: string; tone: string }> = {
  draft: { label: 'Draft', tone: 'todo' },
  review: { label: 'In review', tone: 'waiting' },
  active: { label: 'Running', tone: 'safe' },
  paused: { label: 'Paused', tone: 'waiting' },
  suspended: { label: 'Stopped by us', tone: 'problem' },
  ended: { label: 'Ended', tone: 'done' },
};

/** A campaign past its draft: the fields core-api still lets it change. */
function RunningForm({ campaign }: { campaign: AdCampaignView }) {
  const values = campaignValues(campaign);
  const inReview = campaign.status === 'review';
  return (
    <Panel id="edit" title="Change it">
      <form action={updateCampaign} className={FORM}>
        <input type="hidden" name="id" value={campaign.id} />
        <input type="hidden" name="version" value={campaign.version} />
        <p className={HINT}>
          Its products, keywords and categories stay as approved. A new bid applies to all its
          keywords, or to all its categories.
        </p>
        <Field label="Campaign name">
          <input
            name="name"
            required
            minLength={3}
            maxLength={80}
            defaultValue={values.name}
            className={HUB_CONTROL}
          />
        </Field>
        <div className={FIELD_ROW}>
          {campaign.keywords.length > 0 ? (
            <Field label="Bid per click for its keywords, ₹">
              <input
                name="keywordBid"
                inputMode="decimal"
                defaultValue={values.keywordBid}
                className={HUB_CONTROL}
              />
            </Field>
          ) : null}
          {campaign.categories.length > 0 ? (
            <Field label="Bid per click for its categories, ₹">
              <input
                name="categoryBid"
                inputMode="decimal"
                defaultValue={values.categoryBid}
                className={HUB_CONTROL}
              />
            </Field>
          ) : null}
          <Field label="Daily budget, ₹" hint="At least your highest bid.">
            <input
              name="budget"
              inputMode="decimal"
              required
              defaultValue={values.budget}
              className={HUB_CONTROL}
            />
          </Field>
        </div>
        <div className={FIELD_ROW}>
          {inReview ? (
            <Field label="Starts on">
              <input
                name="starts"
                type="date"
                required
                defaultValue={values.starts}
                className={HUB_CONTROL}
              />
            </Field>
          ) : (
            <input type="hidden" name="starts" value={values.starts} />
          )}
          <Field label="Last day (optional)">
            <input name="ends" type="date" defaultValue={values.ends} className={HUB_CONTROL} />
          </Field>
        </div>
        <Actions>
          <button type="submit" className={hubCta('brand')}>
            Save the changes
          </button>
        </Actions>
      </form>
    </Panel>
  );
}

export default async function CampaignPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const { id } = await params;
  if (!CAMPAIGN_ID.test(id)) notFound();
  const query = await searchParams;
  const seller = await requireSeller(`/ads/${id}`);
  const [res, listed, allowed] = await Promise.all([
    coreApi(seller.token).GET('/v1/orgs/{orgId}/ads/campaigns/{id}', {
      params: { path: { orgId: seller.org.id, id } },
    }),
    offers(seller),
    categories(seller),
  ]);
  if (res.response.status === 404 || res.response.status === 403) notFound();
  if (!res.data) throw new Error(`ad campaign: HTTP ${res.response.status}`);
  const campaign = res.data;
  const titleOf = new Map(listed.map((o) => [o.id, `${o.title} (${o.sku})`]));
  const nameOf = new Map(allowed.map((c) => [c.categoryId, c.name ?? c.categoryId]));
  const approved = allowed.filter((c) => c.status === 'approved');
  const bids = [
    ...campaign.keywords.map((k) => `“${k.keyword}” ${rupees(k.bidPaise)}`),
    ...campaign.categories.map(
      (c) => `${nameOf.get(c.categoryId) ?? 'a category'} ${rupees(c.bidPaise)}`,
    ),
  ];

  return (
    <Page>
      <HubHead
        back={{ href: '/ads', label: 'Sponsored ads' }}
        title={campaign.name}
        lede={`From ${calendarDay(campaign.startsOn)}${campaign.endsOn ? ` to ${calendarDay(campaign.endsOn)}` : ''} · ${rupees(campaign.dailyBudgetPaise)} a day`}
      />
      <Done text={noticeText(query.notice)} />
      <NotDone text={errorText(query.error)} />
      <Panel id="about" title="About it">
        <StateBadge tone={STATUS[campaign.status].tone}>{STATUS[campaign.status].label}</StateBadge>
        <Facts
          items={[
            {
              key: 'offers',
              label: 'Advertises',
              value: campaign.offerIds.map((o) => titleOf.get(o) ?? o).join(', '),
            },
            { key: 'bids', label: 'Bids', value: bids.join(', ') || 'None' },
            {
              key: 'today',
              label: 'Today',
              value: `${rupees(campaign.today.spentPaise)} of ${rupees(campaign.today.budgetPaise)} · ${count(campaign.today.clicks)} clicks`,
            },
            ...(campaign.reviewNote
              ? [{ key: 'note', label: 'Our note', value: campaign.reviewNote }]
              : []),
            ...(campaign.suspendedReason
              ? [{ key: 'stopped', label: 'Stopped because', value: campaign.suspendedReason }]
              : []),
          ]}
        />
      </Panel>

      {!seller.isOwner || campaign.status === 'ended' ? null : campaign.status === 'draft' ? (
        <Panel id="edit" title="Change the draft">
          <form action={updateCampaign} className={FORM}>
            <input type="hidden" name="id" value={campaign.id} />
            <input type="hidden" name="version" value={campaign.version} />
            <CampaignFieldset
              listed={listed}
              approved={approved}
              values={campaignValues(campaign)}
            />
            <Actions>
              <button type="submit" className={hubCta('brand')}>
                Save the draft
              </button>
            </Actions>
          </form>
        </Panel>
      ) : (
        <RunningForm campaign={campaign} />
      )}
    </Page>
  );
}
