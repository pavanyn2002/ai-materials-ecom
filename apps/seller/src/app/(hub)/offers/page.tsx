// Offers and stock (seller-hub.md §4.2, offers.md §4): every offer with its price, MRP and stock,
// filtered by pickup address, running low, a count to take again, or a SKU or name. Tables first;
// a row opens the offer. An offer our team took down says so on its row
// (marketplace-operations.md M2). Each tracked count says how buyers see it: counted on a date, or
// to count again because it is stale or was never taken (offers.md §3.1, TD-08b). In the app's
// look (TF-UI-40): the head with its figures, then the offers in a list card with the filters
// over the table. An owner confirms a count to take again from its row in one tap (TD-08c).
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Alert,
  CELL_MAIN,
  CELL_SUB,
  CHECK,
  CHECK_BOX,
  CODE,
  Done,
  EmptyState,
  Figures,
  HINT,
  HUB_CONTROL,
  HubHead,
  ListCard,
  NotDone,
  Page,
  ROW_LINK,
  StateBadge,
  TABLE,
  TEXT_LINK,
  TOOLBAR_FIELD,
  TableBox,
  cn,
  hubCta,
} from '../../../components/ds';
import { AlertIcon } from '../../../components/icons';
import { locations, offers } from '../../../lib/api';
import { count, day, plural, rupees } from '../../../lib/format';
import { errorText, noticeText } from '../../../lib/messages';
import {
  filterOffers,
  freshnessState,
  needsCount,
  onSale,
  stockState,
  toCountAgain,
  UNIT_WORDS,
} from '../../../lib/offers';
import { LOCATION_ID } from '../../../lib/paths';
import { requireSeller } from '../../../lib/session';
import { runtimeBrand } from '../../../lib/brand';
import { ConfirmCountForm, adjustable, type ListNarrowing } from './stock-forms';

export const metadata: Metadata = { title: 'Offers and stock' };

type Search = Promise<Record<string, string | undefined>>;
type Offer = Awaited<ReturnType<typeof offers>>[number];
type Place = Awaited<ReturnType<typeof locations>>[number];

/** A figure's cell: right-aligned, its digits lined up. */
// i18n-ignore: class names
const NUM_CELL = cn(TABLE.td, TABLE.num);

/** What the list is narrowed to, as the URL says it. */
interface Narrowed {
  locationId: string | undefined;
  q: string;
  low: boolean;
  /** Only counts to take again (TD-08b). */
  toCount: boolean;
}

/** The filters over the table: an address, a SKU or name, running low and to count again only. */
function OfferFilters({
  places,
  narrowed: { locationId, q, low, toCount },
  filtered,
}: {
  places: readonly Place[];
  narrowed: Narrowed;
  filtered: boolean;
}) {
  return (
    <form
      method="get"
      aria-label="Filter offers"
      className="flex w-full min-w-0 flex-wrap items-end gap-3"
    >
      <label className={TOOLBAR_FIELD}>
        <span>Pickup address</span>
        <select name="location" defaultValue={locationId ?? ''} className={HUB_CONTROL}>
          <option value="">Every address</option>
          {places.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} · {p.name}
            </option>
          ))}
        </select>
      </label>
      <label className={TOOLBAR_FIELD}>
        <span>SKU or product</span>
        <input
          name="q"
          type="search"
          defaultValue={q}
          maxLength={60}
          autoComplete="off"
          className={HUB_CONTROL}
        />
      </label>
      <label className={cn(CHECK, 'min-h-10 items-center')}>
        <input type="checkbox" name="low" value="1" defaultChecked={low} className={CHECK_BOX} />
        <span>Running low only</span>
      </label>
      <label className={cn(CHECK, 'min-h-10 items-center')}>
        <input
          type="checkbox"
          name="count"
          value="1"
          defaultChecked={toCount}
          className={CHECK_BOX}
        />
        <span>To count again only</span>
      </label>
      <button type="submit" className={hubCta('outline')}>
        Show
      </button>
      {filtered ? (
        <Link href="/offers" className={hubCta('ghost')}>
          Clear
        </Link>
      ) : null}
    </form>
  );
}

/** What a "Count again" row's one-tap confirmation needs; null for a member. */
interface Confirming {
  shownAt: string;
  list: ListNarrowing;
}

function OfferRow({ offer, confirming }: { offer: Offer; confirming: Confirming | null }) {
  const stock = stockState(offer);
  const fresh = freshnessState(offer);
  return (
    <tr>
      <td className={TABLE.td}>
        <Link href={`/offers/${offer.id}`} className={ROW_LINK}>
          {offer.title || offer.sku}
        </Link>
        <span className={CELL_SUB}>
          <code className={CODE}>{offer.sku}</code>
          {offer.status === 'withdrawn' ? ' · withdrawn' : ''}
        </span>
        {offer.blocked ? (
          <span className={cn(CELL_SUB, 'mt-1')}>
            <StateBadge tone="problem">Taken down</StateBadge> {day(offer.blocked.at)}:{' '}
            {offer.blocked.reason}
          </span>
        ) : null}
      </td>
      <td className={TABLE.td}>
        <span className={CELL_MAIN}>{offer.locationCode ?? 'City-wide'}</span>
        <span className={CELL_SUB}>{offer.city}</span>
      </td>
      <td className={NUM_CELL}>
        <span className={CELL_MAIN}>{rupees(offer.pricePaise)}</span>
        <span className={CELL_SUB}>
          a {UNIT_WORDS[offer.unit]}
          {offer.mrpPaise ? ` · MRP ${rupees(offer.mrpPaise)}` : ''}
        </span>
      </td>
      <td className={NUM_CELL}>
        <span className={CELL_MAIN}>
          {offer.stock.tracked ? count(offer.stock.available ?? 0) : '—'}
        </span>
        <span className={cn(CELL_SUB, 'mt-1')}>
          <StateBadge tone={stock.tone}>{stock.label}</StateBadge>
        </span>
        {fresh ? (
          <span data-slot="stock-count" className={cn(CELL_SUB, 'mt-1')}>
            <StateBadge tone={fresh.tone}>{fresh.label}</StateBadge>
          </span>
        ) : null}
        {confirming && needsCount(offer) ? (
          <ConfirmCountForm
            offer={offer}
            shownAt={confirming.shownAt}
            list={confirming.list}
            className="mt-2 flex justify-end"
          />
        ) : null}
      </td>
      <td className={NUM_CELL}>{offer.leadDays === 0 ? 'Same day' : `${offer.leadDays} d`}</td>
    </tr>
  );
}

function OffersTable({
  shown,
  isOwner,
  confirming,
}: {
  shown: readonly Offer[];
  isOwner: boolean;
  confirming: Confirming;
}) {
  return (
    <TableBox label="Your offers">
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>Your offers</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              Product
            </th>
            <th scope="col" className={TABLE.th}>
              Ships from
            </th>
            <th scope="col" className={cn(TABLE.th, 'text-right')}>
              Price
            </th>
            <th scope="col" className={cn(TABLE.th, 'text-right')}>
              Stock
            </th>
            <th scope="col" className={cn(TABLE.th, 'text-right')}>
              Dispatch
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map((offer) => (
            <OfferRow
              key={offer.id}
              offer={offer}
              confirming={adjustable(offer, isOwner) ? confirming : null}
            />
          ))}
        </tbody>
      </table>
    </TableBox>
  );
}

export default async function OffersPage({ searchParams }: { searchParams: Search }) {
  const brand = await runtimeBrand();
  const params = await searchParams;
  const seller = await requireSeller('/offers');
  // TD-08c: when the list read the offers, taken before the read, so a count confirmed from a row
  // is kept out by any sale or newer count recorded since.
  const shownAt = new Date().toISOString();
  const [listed, places] = await Promise.all([offers(seller), locations(seller)]);
  const locationId =
    params.location && LOCATION_ID.test(params.location) ? params.location : undefined;
  const narrowed: Narrowed = {
    locationId,
    q: (params.q ?? '').slice(0, 60),
    low: params.low === '1',
    toCount: params.count === '1',
  };
  const { q, low, toCount } = narrowed;
  // TD-08b: the offers to count again are those buyers meet, at the open addresses (the same set
  // as readiness's `stock_unconfirmed`, whose link lands here).
  const open = new Set(places.filter((p) => p.status === 'active').map((p) => p.id));
  const shown = filterOffers(listed, { locationId, low, countAt: toCount ? open : undefined, q });
  const filtered = Boolean(locationId ?? (low || toCount || q));
  const selling = listed.filter(onSale).length;
  const takenDown = listed.filter((o) => o.blocked !== null).length;
  const tracked = listed.filter((o) => o.stock.tracked).length;
  const lowCount = listed.filter((o) => o.lowStock).length;
  const countAgain = listed.filter((o) => toCountAgain(o, open)).length;

  return (
    <Page>
      <HubHead
        title="Offers and stock"
        lede="Your price, MRP and stock for each product at each pickup address. Prices are a unit, without GST."
      >
        {seller.isOwner && listed.length > 0 ? (
          <Link href="/offers/sync" className={hubCta('outline', 'sm')}>
            Change offers from a file
          </Link>
        ) : null}
      </HubHead>
      <Done text={noticeText(params.notice)} />
      <NotDone text={errorText(params.error)} />
      <Figures
        label="Your offers"
        items={[
          { key: 'on-sale', label: 'On sale', value: count(selling) },
          { key: 'tracked', label: 'Stock tracked', value: count(tracked) },
          { key: 'low', label: 'Running low', value: count(lowCount) },
          { key: 'count', label: 'To count again', value: count(countAgain) },
        ]}
      />

      {takenDown > 0 ? (
        <Alert tone="warning" role="note" icon={<AlertIcon />}>
          <strong>
            {takenDown === 1
              ? 'One offer is taken down by our team.'
              : `${plural(takenDown, 'offer')} are taken down by our team.`}
          </strong>{' '}
          Off sale until we restore {takenDown === 1 ? 'it' : 'them'}, whatever you set; open{' '}
          {takenDown === 1 ? 'it' : 'one'} to see why, or{' '}
          <a href={`mailto:${brand.email.supportAddress}`} className={TEXT_LINK}>
            write to us
          </a>
          .
        </Alert>
      ) : null}

      {listed.length === 0 ? (
        <EmptyState
          title="No offers yet"
          action={
            <Link className={hubCta('brand')} href="/listings/upload">
              Upload your range
            </Link>
          }
        >
          List your range from a category’s template: one row per product and pickup address.
        </EmptyState>
      ) : (
        <ListCard
          toolbar={<OfferFilters places={places} narrowed={narrowed} filtered={filtered} />}
        >
          {shown.length === 0 ? (
            <p className={cn(HINT, 'px-5 py-4')}>
              No offer matches. Clear the filter to see them all.
            </p>
          ) : (
            <OffersTable
              shown={shown}
              isOwner={seller.isOwner}
              confirming={{ shownAt, list: { location: locationId, q, low, count: toCount } }}
            />
          )}
        </ListCard>
      )}
    </Page>
  );
}
