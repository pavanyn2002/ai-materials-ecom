// One RFQ as the seller sees it (rfqs.md R2–R4): the site's city and pincode (never the buyer's
// name or address), the items asked for, the seller's bid with its state, and the bid form: per
// item one of its own offers, a price per unit before GST and a day to deliver by; an item left
// without an offer is not bid on. Owners bid and withdraw (Q4); members see the form disabled.
// In the app's look (TF-UI-40): a record page, the items and the bid form in the main column and
// the bid's state beside it.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  Actions,
  Done,
  FIELD,
  FIELDSET,
  FIELD_ERROR,
  FIELD_ROW,
  HINT,
  HUB_CONTROL,
  HubHead,
  LEGEND,
  Muted,
  NotDone,
  Page,
  Panel,
  RECORD_COLUMN,
  RECORD_LAYOUT,
  StateBadge,
  TABLE,
  TableBox,
  cn,
  hubCta,
} from '../../../../components/ds';
import { offers, rfq as rfqOf } from '../../../../lib/api';
import { day, moment, rupees } from '../../../../lib/format';
import { errorText, noticeText } from '../../../../lib/messages';
import { RFQ_ID } from '../../../../lib/paths';
import {
  bidDefaults,
  bidStateText,
  canWithdrawBid,
  istToday,
  MAX_BID_NOTE,
  offerLabel,
  offersForLine,
  problemsFrom,
  quantityText,
  rfqStateText,
  validityBounds,
} from '../../../../lib/rfqs';
import { requireSeller } from '../../../../lib/session';
import type { SellerRfqView } from '../../../../lib/types';
import { submitBid, withdrawBid } from '../actions';

export const metadata: Metadata = { title: 'RFQ' };

type Params = Promise<{ id: string }>;
type Search = Promise<Record<string, string | undefined>>;
type Offer = Awaited<ReturnType<typeof offers>>[number];
type RfqLine = SellerRfqView['lines'][number];
type BidStart = ReturnType<typeof bidDefaults>;

/** One item of the bid: which offer answers it, at what price, by when. */
function LineFields({
  line,
  choices,
  start,
  problem,
  today,
  wantedBy,
}: {
  line: RfqLine;
  choices: readonly Offer[];
  start: ReturnType<BidStart['lines']['get']>;
  problem: string | undefined;
  today: string;
  wantedBy: string;
}) {
  const hint = `line-${line.lineNo}-hint`;
  return (
    <div className="rounded-xl border border-border bg-surface-sunken p-4">
      <fieldset className={FIELDSET} aria-describedby={hint}>
        <legend className={LEGEND}>
          {line.lineNo}. {line.description} · {quantityText(line)}
        </legend>
        {problem ? (
          <p className={FIELD_ERROR} role="alert" id={hint}>
            {problem}
          </p>
        ) : (
          <p className={HINT} id={hint}>
            {choices.length === 0
              ? line.variantId
                ? 'You have no offer on sale for this product.'
                : 'You have no offer on sale to answer this.'
              : line.variantId
                ? 'Your offers of this product.'
                : 'Any of your offers in its category.'}
          </p>
        )}
        <div className={FIELD_ROW}>
          <label className={FIELD}>
            <span>Your offer</span>
            <select
              name={`offer-${line.lineNo}`}
              defaultValue={start?.offerId ?? ''}
              className={HUB_CONTROL}
            >
              <option value="">Not bidding on this</option>
              {choices.map((o) => (
                <option key={o.id} value={o.id}>
                  {offerLabel(o)}
                </option>
              ))}
            </select>
          </label>
          <label className={FIELD}>
            <span>Price per unit, before GST (₹)</span>
            <input
              name={`price-${line.lineNo}`}
              inputMode="decimal"
              autoComplete="off"
              defaultValue={start?.price ?? ''}
              className={HUB_CONTROL}
            />
          </label>
          <label className={FIELD}>
            <span>Deliver by</span>
            <input
              type="date"
              name={`delivery-${line.lineNo}`}
              min={today}
              defaultValue={start?.deliveryBy ?? wantedBy}
              className={HUB_CONTROL}
            />
          </label>
        </div>
      </fieldset>
    </div>
  );
}

/** The bid form: each item, how long the bid stands, a note, and the button. */
function BidForm({
  rfq,
  mine,
  isOwner,
  query,
  now,
}: {
  rfq: SellerRfqView;
  mine: readonly Offer[];
  isOwner: boolean;
  query: Record<string, string | undefined>;
  now: Date;
}) {
  const defaults = bidDefaults(rfq, now);
  const problems = problemsFrom(query.problems);
  const validity = validityBounds(now);
  const today = istToday(now);
  return (
    <form action={submitBid}>
      <input type="hidden" name="rfqId" value={rfq.id} />
      <fieldset className="flex min-w-0 flex-col gap-4" disabled={!isOwner}>
        <legend className="sr-only">Bid</legend>
        {isOwner ? (
          <p className={HINT}>
            Prices are per unit, before GST. Leave an item’s offer empty not to bid on it. Sending
            again replaces your bid.
          </p>
        ) : (
          <Muted>Only the business’s owners bid, as a bid sets prices. Ask an owner to bid.</Muted>
        )}
        {rfq.lines.map((line) => (
          <LineFields
            key={line.lineNo}
            line={line}
            choices={offersForLine(line, mine)}
            start={defaults.lines.get(line.lineNo)}
            problem={problems.get(line.lineNo)}
            today={today}
            wantedBy={rfq.wantedBy}
          />
        ))}
        <label className={cn(FIELD, 'w-full sm:max-w-sm')}>
          <span>Valid until (IST)</span>
          <input
            type="datetime-local"
            name="validUntil"
            min={validity.min}
            max={validity.max}
            defaultValue={defaults.validUntil}
            required
            className={HUB_CONTROL}
          />
          <span className={HINT}>The buyer can choose your bid until then; at most 60 days.</span>
        </label>
        <label className={FIELD}>
          <span>Note for the buyer (optional)</span>
          <textarea
            name="note"
            maxLength={MAX_BID_NOTE}
            defaultValue={defaults.note}
            rows={3}
            className={HUB_CONTROL}
          />
        </label>
        <Actions>
          <button type="submit" className={hubCta('brand', 'lg')}>
            {rfq.bid ? 'Replace your bid' : 'Send your bid'}
          </button>
        </Actions>
      </fieldset>
    </form>
  );
}

/** A closed RFQ: each item and what the seller bid on it. */
function BidLines({ rfq, mine }: { rfq: SellerRfqView; mine: readonly Offer[] }) {
  const bidLines = new Map((rfq.bid?.lines ?? []).map((l) => [l.lineNo, l]));
  const offerTitle = new Map(mine.map((o) => [o.id, o.title || o.sku]));
  return (
    <TableBox label="Items asked for, and your bid on each">
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>Items asked for, and your bid on each</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              Item
            </th>
            <th scope="col" className={TABLE.th}>
              Quantity
            </th>
            <th scope="col" className={TABLE.th}>
              Your offer
            </th>
            <th scope="col" className={cn(TABLE.th, 'text-right')}>
              Per unit, before GST
            </th>
            <th scope="col" className={TABLE.th}>
              Deliver by
            </th>
          </tr>
        </thead>
        <tbody>
          {rfq.lines.map((line) => {
            const bid = bidLines.get(line.lineNo);
            return (
              <tr key={line.lineNo}>
                <td className={TABLE.td}>{line.description}</td>
                <td className={TABLE.td}>{quantityText(line)}</td>
                <td className={TABLE.td}>
                  {bid ? (offerTitle.get(bid.offerId) ?? bid.offerId) : 'Not bid'}
                </td>
                <td className={cn(TABLE.td, TABLE.num)}>
                  {bid ? rupees(bid.unitPricePaise) : '—'}
                </td>
                <td className={TABLE.td}>{bid ? day(bid.deliveryBy) : '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableBox>
  );
}

export default async function RfqPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const { id } = await params;
  if (!RFQ_ID.test(id)) notFound();
  const query = await searchParams;
  const seller = await requireSeller(`/rfqs/${id}`);
  const [rfq, mine] = await Promise.all([rfqOf(seller, id), offers(seller)]);
  if (!rfq) notFound();
  const now = new Date();
  const state = rfqStateText(rfq);
  const bidState = bidStateText(rfq);

  return (
    <Page>
      <HubHead
        back={{ href: '/rfqs', label: 'RFQs' }}
        title={`RFQ for ${rfq.city} ${rfq.pincode}`}
        meta={
          <>
            <StateBadge tone={state.tone}>{state.label}</StateBadge> Wanted by {day(rfq.wantedBy)}
            {rfq.open ? ` · bids close ${moment(rfq.closesAt)}` : ''}
          </>
        }
        lede={rfq.note ? `The buyer’s note: ${rfq.note}` : undefined}
      />
      <Done text={noticeText(query.notice)} />
      <NotDone text={errorText(query.error)} />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <Panel id="lines" title="Items asked for">
            {rfq.open ? (
              <BidForm rfq={rfq} mine={mine} isOwner={seller.isOwner} query={query} now={now} />
            ) : (
              <BidLines rfq={rfq} mine={mine} />
            )}
          </Panel>
        </div>
        <aside className={RECORD_COLUMN} aria-label="Your bid">
          <Panel id="bid" title="Your bid">
            <p className="flex flex-wrap items-center gap-2">
              <StateBadge tone={bidState.tone}>{bidState.label}</StateBadge>
              {rfq.bid ? (
                <span className={HINT}>
                  Valid until {moment(rfq.bid.validUntil)} · last changed{' '}
                  {moment(rfq.bid.updatedAt)}
                </span>
              ) : null}
            </p>
            {rfq.bid && seller.isOwner && canWithdrawBid(rfq) ? (
              <form action={withdrawBid} className="flex flex-wrap items-center gap-3">
                <input type="hidden" name="rfqId" value={rfq.id} />
                <button type="submit" className={hubCta('outline', 'sm')}>
                  Withdraw the bid
                </button>
                <span className={HINT}>The buyer can no longer choose it.</span>
              </form>
            ) : null}
          </Panel>
        </aside>
      </div>
    </Page>
  );
}
