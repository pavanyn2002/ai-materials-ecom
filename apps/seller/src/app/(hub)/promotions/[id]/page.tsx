// One of the seller's own promotions (seller-promotions.md §6, P7; offers-marketing-screens.md):
// what it gives, covers and has given away so far, and for an owner its edit form. A draft
// changes in full; a running or paused one only its name, a later last day and a larger budget,
// as core-api allows; an ended one is read only. In the look of Seller Hub's record pages
// (TF-UI-40): the facts in a panel, the form in a panel under them.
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
import { PromotionFieldset } from '../../../../components/marketing-forms';
import { offers, promotions } from '../../../../lib/api';
import { count, day, rupees } from '../../../../lib/format';
import { lastDayOf, promotionValues } from '../../../../lib/marketing';
import { errorText, noticeText } from '../../../../lib/messages';
import { PROMOTION_ID } from '../../../../lib/paths';
import { coreApi, requireSeller } from '../../../../lib/session';
import type { SellerPromotionView } from '../../../../lib/types';
import { updatePromotion } from '../actions';

export const metadata: Metadata = { title: 'Promotion' };

type Params = Promise<{ id: string }>;
type Search = Promise<Record<string, string | undefined>>;

const STATUS: Record<SellerPromotionView['status'], { label: string; tone: string }> = {
  draft: { label: 'Draft', tone: 'todo' },
  active: { label: 'Running', tone: 'safe' },
  paused: { label: 'Paused', tone: 'waiting' },
  ended: { label: 'Ended', tone: 'done' },
};

const benefitText = (p: SellerPromotionView) =>
  p.benefit.kind === 'percent'
    ? `${p.benefit.bps / 100}% off${p.benefit.capPaise ? `, at most ${rupees(p.benefit.capPaise)}` : ''}`
    : `${rupees(p.benefit.paise)} off`;

/** A running or paused promotion's form: only what core-api lets it change. */
function RunningForm({ promotion }: { promotion: SellerPromotionView }) {
  return (
    <Panel id="edit" title="Change it">
      <form action={updatePromotion} className={FORM}>
        <input type="hidden" name="id" value={promotion.id} />
        <input type="hidden" name="version" value={promotion.version} />
        <p className={HINT}>
          While it runs, only its name, a later last day and a larger budget can change. End it and
          write a new one to change anything else.
        </p>
        <div className={FIELD_ROW}>
          <Field label="Name buyers see">
            <input
              name="name"
              required
              minLength={3}
              maxLength={80}
              defaultValue={promotion.name}
              className={HUB_CONTROL}
            />
          </Field>
          <Field label="Last day">
            <input
              name="ends"
              type="date"
              required
              min={lastDayOf(promotion.endsAt)}
              defaultValue={lastDayOf(promotion.endsAt)}
              className={HUB_CONTROL}
            />
          </Field>
          <Field label="Budget, ₹" hint={`At least ${rupees(promotion.budgetPaise)}.`}>
            <input
              name="budget"
              inputMode="decimal"
              required
              defaultValue={promotionValues(promotion).budget}
              className={HUB_CONTROL}
            />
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

export default async function PromotionPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const { id } = await params;
  if (!PROMOTION_ID.test(id)) notFound();
  const query = await searchParams;
  const seller = await requireSeller(`/promotions/${id}`);
  const [res, listed, { codePrefix }] = await Promise.all([
    coreApi(seller.token).GET('/v1/orgs/{orgId}/promotions/{id}', {
      params: { path: { orgId: seller.org.id, id } },
    }),
    offers(seller),
    promotions(seller),
  ]);
  if (res.response.status === 404 || res.response.status === 403) notFound();
  if (!res.data) throw new Error(`promotion: HTTP ${res.response.status}`);
  const promotion = res.data;
  const titleOf = new Map(listed.map((o) => [o.id, `${o.title} (${o.sku})`]));
  const given = BigInt(promotion.spentPaise) + BigInt(promotion.reservedPaise);

  return (
    <Page>
      <HubHead
        back={{ href: '/promotions', label: 'Promotions' }}
        title={promotion.name}
        lede={`${promotion.kind === 'coupon' ? `Coupon ${promotion.code}` : 'Automatic'} · ${benefitText(promotion)}`}
      />
      <Done text={noticeText(query.notice)} />
      <NotDone text={errorText(query.error)} />
      <Panel id="about" title="About it">
        <StateBadge tone={STATUS[promotion.status].tone}>
          {STATUS[promotion.status].label}
        </StateBadge>
        <Facts
          items={[
            {
              key: 'dates',
              label: 'Dates',
              value: `${day(promotion.startsAt)} to ${day(new Date(Date.parse(promotion.endsAt) - 1))}`,
            },
            {
              key: 'covers',
              label: 'Covers',
              value:
                promotion.offerIds.length === 0
                  ? 'All your offers'
                  : promotion.offerIds.map((o) => titleOf.get(o) ?? o).join(', '),
            },
            {
              key: 'minimum',
              label: 'Least order',
              value: promotion.minGoodsPaise === '0' ? 'None' : rupees(promotion.minGoodsPaise),
            },
            {
              key: 'given',
              label: 'Given away',
              value: `${rupees(given)} of ${rupees(promotion.budgetPaise)}`,
            },
            {
              key: 'uses',
              label: 'Uses',
              value: `${count(promotion.uses)}${promotion.totalUses === null ? '' : ` of ${count(promotion.totalUses)}`} · ${count(promotion.perCustomer)} a buyer`,
            },
          ]}
        />
      </Panel>

      {!seller.isOwner || promotion.status === 'ended' ? null : promotion.status === 'draft' ? (
        <Panel id="edit" title="Change the draft">
          <form action={updatePromotion} className={FORM}>
            <input type="hidden" name="id" value={promotion.id} />
            <input type="hidden" name="version" value={promotion.version} />
            <PromotionFieldset
              codePrefix={codePrefix}
              listed={listed}
              values={promotionValues(promotion)}
            />
            <Actions>
              <button type="submit" className={hubCta('brand')}>
                Save the draft
              </button>
            </Actions>
          </form>
        </Panel>
      ) : (
        <RunningForm promotion={promotion} />
      )}
    </Page>
  );
}
