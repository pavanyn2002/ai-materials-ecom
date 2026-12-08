// One seller offer for Ops (docs/design/offers.md §3.1, §5; offers-marketing-screens.md): its
// stock movements, newest first (what changed the count, from where, before and after), and the
// buy box for its product in a city: the winner, the others in order, and every offer left out
// with why. Read only, for commerce:read. In the admin's record look (TF-UI-31): the facts
// and movements in the main column, the buy box beside them.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  Facts,
  OpsHead,
  Page,
  RECORD_COLUMN,
  RECORD_LAYOUT,
  ROW_LINK,
} from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  TableScroll,
} from '../../../../../components/kit';
import { errorCode, withQuery } from '../../../../../lib/messages';
import { rupees } from '../../../../../lib/money';
import {
  buyBoxQuery,
  EXCLUSION_WORDS,
  MOVEMENT_SOURCES,
  MOVEMENT_WORDS,
  quantityText,
  signed,
  stockText,
  wordFor,
} from '../../../../../lib/offers';
import { moment } from '../../../../../lib/orders';
import { ORG_ID } from '../../../../../lib/price-list';
import { NameOrId } from '../../../../../components/person';
import { partyNames } from '../../../../../lib/party-names';
import { can, coreApi, requireStaff } from '../../../../../lib/server';

export const metadata: Metadata = { title: 'Seller offer' };

const OFFER_ID = /^cpi_[0-9A-HJKMNP-TV-Z]{26}$/;

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P]['get'] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;
type Movement = Json<'/admin/commerce/offers/{offerId}/movements'>['movements'][number];
type BuyBox = Json<'/admin/commerce/buy-box'>;
type Ranked = NonNullable<BuyBox['winner']>;

function Movements({ movements }: { movements: readonly Movement[] }) {
  if (movements.length === 0) {
    return <EmptyState title="No movements yet" body="Stock changes show here as they happen." />;
  }
  return (
    <TableScroll label={`Stock movements: ${movements.length}`}>
      <table>
        <caption>Stock movements: {movements.length}</caption>
        <thead>
          <tr>
            <th scope="col">When</th>
            <th scope="col">What</th>
            <th scope="col" data-align="end">
              On hand
            </th>
            <th scope="col" data-align="end">
              Held
            </th>
            <th scope="col">Note</th>
          </tr>
        </thead>
        <tbody>
          {movements.map((m) => (
            <tr key={m.id}>
              <td className="whitespace-nowrap">{moment(m.createdAt)}</td>
              <td>
                {wordFor(MOVEMENT_WORDS, m.kind)}{' '}
                <span className="text-ink-muted">({wordFor(MOVEMENT_SOURCES, m.source)})</span>
              </td>
              <td data-align="end" className="whitespace-nowrap">
                {signed(m.onHandDelta)} → {m.onHandAfter}
              </td>
              <td data-align="end" className="whitespace-nowrap">
                {signed(m.reservedDelta)} → {m.reservedAfter}
              </td>
              <td>
                {m.superseded ? (
                  <Badge tone="warning">
                    Older count of {m.superseded.proposedOnHand}, not applied
                  </Badge>
                ) : (
                  (m.reason ?? '—')
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

function RankedRow({
  o,
  rank,
  mine,
  parties,
}: {
  o: Ranked;
  rank: string;
  mine: boolean;
  parties: ReadonlyMap<string, string>;
}) {
  return (
    <tr>
      <td>{mine ? <Badge tone="info">{rank}, this offer</Badge> : rank}</td>
      <td>
        <NameOrId id={o.sellerOrgId} name={parties.get(o.sellerOrgId)} />
      </td>
      <td data-align="end">{rupees(o.pricePaise)}</td>
      <td data-align="end">{o.deliveryDays}</td>
      <td data-align="end">{o.available ?? 'Not tracked'}</td>
      <td data-align="end">{(o.ratingTenths / 10).toFixed(1)}</td>
    </tr>
  );
}

function BuyBoxTable({
  box,
  offerId,
  parties,
}: {
  box: BuyBox;
  offerId: string;
  /** Businesses' legal names by org id, where the viewer may read them; else the ids show. */
  parties: ReadonlyMap<string, string>;
}) {
  const ranked = [...(box.winner ? [box.winner] : []), ...box.others];
  return (
    <>
      {ranked.length === 0 ? (
        <EmptyState
          title="No offer can serve this"
          body="Every offer is left out; see why below."
        />
      ) : (
        <TableScroll label={`Offers in the buy box: ${ranked.length}`}>
          <table>
            <caption>Offers in the buy box: {ranked.length}</caption>
            <thead>
              <tr>
                <th scope="col">Place</th>
                <th scope="col">Seller</th>
                <th scope="col" data-align="end">
                  Price
                </th>
                <th scope="col" data-align="end">
                  Days
                </th>
                <th scope="col" data-align="end">
                  Stock
                </th>
                <th scope="col" data-align="end">
                  Rating
                </th>
              </tr>
            </thead>
            <tbody>
              {ranked.map((o, i) => (
                <RankedRow
                  key={o.offerId}
                  o={o}
                  rank={i === 0 && box.winner ? 'Winner' : `${i + 1}`}
                  mine={o.offerId === offerId}
                  parties={parties}
                />
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      {box.excluded.length > 0 && (
        <TableScroll label={`Left out: ${box.excluded.length}`}>
          <table>
            <caption>Left out: {box.excluded.length}</caption>
            <thead>
              <tr>
                <th scope="col">Seller</th>
                <th scope="col" data-align="end">
                  Price
                </th>
                <th scope="col">Why</th>
              </tr>
            </thead>
            <tbody>
              {box.excluded.map((e) => (
                <tr key={e.offerId}>
                  <td>
                    <NameOrId id={e.sellerOrgId} name={parties.get(e.sellerOrgId)} />
                    {e.offerId === offerId ? ' (this offer)' : ''}
                  </td>
                  <td data-align="end">{rupees(e.pricePaise)}</td>
                  <td>{e.reasons.map((r) => wordFor(EXCLUSION_WORDS, r)).join('; ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </>
  );
}

export default async function OfferPage({
  params,
  searchParams,
}: {
  params: Promise<{ offerId: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'commerce:read')) notFound();
  const { offerId } = await params;
  const query = await searchParams;
  const sellerOrgId = one(query.sellerOrgId)?.trim() ?? '';
  if (!OFFER_ID.test(offerId) || !ORG_ID.test(sellerOrgId)) notFound();
  const api = coreApi(staff.token);
  // Businesses by legal name where the viewer may read the network (FI-15); the read never
  // rejects, and the ids show instead.
  const [listed, moved, parties] = await Promise.all([
    api.GET('/admin/commerce/offers', { params: { query: { sellerOrgId } } }),
    api.GET('/admin/commerce/offers/{offerId}/movements', { params: { path: { offerId } } }),
    partyNames(staff),
  ]);
  if (moved.error?.error.code === 'NOT_FOUND') notFound();
  const offer = listed.data?.offers.find((o) => o.id === offerId);
  if (listed.data && !offer) notFound();
  const asked = offer ? buyBoxQuery(query, offer.city) : null;
  const box =
    offer && asked
      ? await api.GET('/admin/commerce/buy-box', {
          params: { query: { variantId: offer.variantId, ...asked } },
        })
      : null;
  const back = withQuery('/commerce/offers', { sellerOrgId });

  return (
    <Page>
      <OpsHead
        back={{ href: back, label: 'Seller offers and stock' }}
        title={offer ? offer.title : 'Offer'}
        lede={
          offer ? `${offer.sku} · ${offer.locationCode ?? 'Price list'}, ${offer.city}` : undefined
        }
      />
      <Flash
        notice={one(query.notice)}
        error={
          one(query.error) ??
          (listed.error
            ? errorCode(listed.error)
            : moved.error
              ? errorCode(moved.error)
              : undefined)
        }
      />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          {offer && (
            <Card title="The offer">
              <Facts
                items={[
                  {
                    key: 'price',
                    label: 'Price per unit',
                    value: `${rupees(offer.pricePaise)} / ${offer.unit}`,
                  },
                  {
                    key: 'mrp',
                    label: 'MRP',
                    value: offer.mrpPaise ? rupees(offer.mrpPaise) : '—',
                  },
                  { key: 'stock', label: 'Stock', value: stockText(offer.stock) },
                  {
                    key: 'per-order',
                    label: 'Per order',
                    value: quantityText(offer.minQuantity, offer.maxQuantity),
                  },
                  { key: 'lead', label: 'Lead days', value: offer.leadDays },
                  {
                    key: 'status',
                    label: 'Status',
                    value: offer.blocked
                      ? `Taken down: ${offer.blocked.reason}`
                      : offer.status === 'active'
                        ? 'Active'
                        : 'Withdrawn',
                  },
                ]}
              />
            </Card>
          )}
          <Card
            flush
            title="Stock movements"
            description="Newest first. Each one says what it changed and from where."
          >
            {moved.data ? (
              <Movements movements={moved.data.movements} />
            ) : (
              <div className="p-5">
                <ErrorState title="Movements did not load" body="Refresh to try again." />
              </div>
            )}
          </Card>
        </div>
        <div className={RECORD_COLUMN}>
          {offer && asked && (
            <Card
              title="Buy box"
              description="Who wins this product in a city, by price, delivery, rating and stock, and who is left out and why."
            >
              <form method="get" aria-label="Ask the buy box" className="grid gap-3 sm:grid-cols-3">
                <input type="hidden" name="sellerOrgId" value={sellerOrgId} />
                <Input
                  label="City"
                  name="city"
                  defaultValue={asked.city}
                  required
                  minLength={2}
                  maxLength={100}
                />
                <Input
                  label="PIN code"
                  name="pincode"
                  defaultValue={asked.pincode ?? ''}
                  inputMode="numeric"
                  pattern="[1-9][0-9]{5}"
                />
                <Input
                  label="Quantity"
                  name="quantity"
                  type="number"
                  min={1}
                  defaultValue={asked.quantity}
                />
                <div className="sm:col-span-3">
                  <Button type="submit" variant="secondary" size="sm">
                    Ask again
                  </Button>
                </div>
              </form>
              {box?.data ? (
                <BuyBoxTable box={box.data} offerId={offerId} parties={parties} />
              ) : (
                <ErrorState
                  title="The buy box did not load"
                  body="Nothing was changed. Refresh to try again."
                />
              )}
            </Card>
          )}
          <p className="text-sm">
            <Link href={back} className={ROW_LINK}>
              Back to the seller’s offers
            </Link>
          </p>
        </div>
      </div>
    </Page>
  );
}
