// The seller's own promotions (seller-promotions.md §6): discounts and coupons it funds on its own
// offers. Its discount comes off its invoice before GST, so it is paid on the lower price, and
// {Brand}'s promotions then apply on top. Owners write and run them; members read them. In
// the app's look (TF-UI-40): the promotions in a list card, a new one's form in a panel under it.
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
import { PromotionFieldset } from '../../../components/marketing-forms';
import { offers, promotions } from '../../../lib/api';
import { count, day, rupees } from '../../../lib/format';
import { errorText, noticeText } from '../../../lib/messages';
import { requireSeller } from '../../../lib/session';
import type { SellerPromotionView } from '../../../lib/types';
import { createPromotion, movePromotion } from './actions';

export const metadata: Metadata = { title: 'Promotions' };

type Search = Promise<Record<string, string | undefined>>;

const STATUS: Record<SellerPromotionView['status'], { label: string; tone: string }> = {
  draft: { label: 'Draft', tone: 'todo' },
  active: { label: 'Running', tone: 'safe' },
  paused: { label: 'Paused', tone: 'waiting' },
  ended: { label: 'Ended', tone: 'done' },
};

/** What a promotion takes off, in words. */
const benefitText = (p: SellerPromotionView) =>
  p.benefit.kind === 'percent'
    ? `${p.benefit.bps / 100}% off${p.benefit.capPaise ? `, at most ${rupees(p.benefit.capPaise)}` : ''}`
    : `${rupees(p.benefit.paise)} off`;

/** The moves an owner has from each state (promotions.md §3). */
const MOVES: Record<SellerPromotionView['status'], { move: string; label: string }[]> = {
  draft: [
    { move: 'activate', label: 'Start' },
    { move: 'end', label: 'Discard' },
  ],
  active: [
    { move: 'pause', label: 'Pause' },
    { move: 'end', label: 'End' },
  ],
  paused: [
    { move: 'resume', label: 'Resume' },
    { move: 'end', label: 'End' },
  ],
  ended: [],
};

const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

/** A new promotion's form: automatic, a percentage, from today, once a buyer. */
const NEW_PROMOTION = {
  name: '',
  kind: 'automatic',
  code: '',
  benefitKind: 'percent',
  percent: '',
  cap: '',
  amount: '',
  minimum: '',
  starts: '',
  ends: '',
  budget: '',
  perCustomer: 1,
  totalUses: '',
  offerIds: [] as string[],
};

function PromotionsTable({
  mine,
  owner,
  titleOf,
}: {
  mine: readonly SellerPromotionView[];
  owner: boolean;
  titleOf: ReadonlyMap<string, string>;
}) {
  return (
    <TableBox label="Your promotions">
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>Your promotions</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              Promotion
            </th>
            <th scope="col" className={TABLE.th}>
              Covers
            </th>
            <th scope="col" className={TABLE.th}>
              Dates
            </th>
            <th scope="col" className={cn(TABLE.th, 'text-right')}>
              Given away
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
          {mine.map((p) => (
            <tr key={p.id}>
              <td className={TABLE.td}>
                <span className={CELL_MAIN}>
                  <Link href={`/promotions/${p.id}`} className={ROW_LINK}>
                    {p.name}
                  </Link>
                </span>
                <span className={CELL_SUB}>
                  {p.kind === 'coupon' ? `Coupon ${p.code}` : 'Automatic'} · {benefitText(p)}
                  {p.minGoodsPaise !== '0' ? ` on ${rupees(p.minGoodsPaise)} or more` : ''}
                </span>
              </td>
              <td className={cn(TABLE.td, 'min-w-48')}>
                {p.offerIds.length === 0
                  ? 'All your offers'
                  : p.offerIds.map((id) => titleOf.get(id) ?? id).join(', ')}
              </td>
              <td className={cn(TABLE.td, 'whitespace-nowrap')}>
                {day(p.startsAt)} to {day(new Date(Date.parse(p.endsAt) - 1))}
              </td>
              <td className={cn(TABLE.td, TABLE.num)}>
                <span className={CELL_MAIN}>
                  {rupees(BigInt(p.spentPaise) + BigInt(p.reservedPaise))}
                </span>
                <span className={CELL_SUB}>
                  of {rupees(p.budgetPaise)} · {count(p.uses)} uses
                </span>
              </td>
              <td className={TABLE.td}>
                <StateBadge tone={STATUS[p.status].tone}>
                  {p.status === 'active' ? <CheckIcon /> : <ClockIcon />}
                  {STATUS[p.status].label}
                </StateBadge>
              </td>
              {owner ? (
                <td className={TABLE.td}>
                  <MoveButtons
                    action={movePromotion}
                    id={p.id}
                    version={p.version}
                    name={p.name}
                    moves={MOVES[p.status]}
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

function NewPromotion({
  codePrefix,
  listed,
}: {
  codePrefix: string;
  listed: Awaited<ReturnType<typeof offers>>;
}) {
  return (
    <Panel id="new" title="New promotion">
      <form action={createPromotion} className={FORM}>
        <PromotionFieldset
          codePrefix={codePrefix}
          listed={listed}
          values={{ ...NEW_PROMOTION, starts: today() }}
        />
        <Actions>
          <button type="submit" className={hubCta('brand')}>
            Save the promotion
          </button>
        </Actions>
      </form>
    </Panel>
  );
}

export default async function PromotionsPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const seller = await requireSeller('/promotions');
  const [{ codePrefix, promotions: mine }, listed] = await Promise.all([
    promotions(seller),
    offers(seller),
  ]);
  const owner = seller.isOwner;
  const titleOf = new Map(listed.map((o) => [o.id, `${o.title} (${o.sku})`]));
  const running = mine.filter((p) => p.status === 'active').length;

  return (
    <Page>
      <HubHead
        title="Promotions"
        lede="Your own discounts and coupons on your offers. They come off your invoice before GST, so you are paid on the lower price and your TDS and TCS follow it; our own offers apply on top and do not change what you are paid."
      />
      <Done text={noticeText(params.notice)} />
      <NotDone text={errorText(params.error)} />
      <Figures
        label="Your promotions"
        items={[{ key: 'running', label: 'Running', value: count(running) }]}
      />

      {mine.length === 0 ? (
        <EmptyState title="No promotion yet">
          Take a percentage or an amount off your offers, for everyone or with a code.
        </EmptyState>
      ) : (
        <ListCard>
          <PromotionsTable mine={mine} owner={owner} titleOf={titleOf} />
        </ListCard>
      )}

      {owner ? <NewPromotion codePrefix={codePrefix} listed={listed} /> : null}
    </Page>
  );
}
