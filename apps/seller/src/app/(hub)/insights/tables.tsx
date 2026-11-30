// The insights page's tables (seller-analytics.md §1): each product with its funnel and, for
// owners, its sales; each live offer's price against the lowest other seller of the item in its
// city (Q4, never naming them); the sales lost for want of stock (A5, Q5); and where the orders
// went (Q6). In the app's look (TF-UI-40): each a list card, its table scrolling in its own box on
// a phone.
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  CELL_MAIN,
  CELL_SUB,
  CODE,
  HINT,
  ListCard,
  ROW_LINK,
  StateBadge,
  TABLE,
  TableBox,
  cn,
} from '../../../components/ds';
import { count, rupees } from '../../../lib/format';
import { areaKey, percentText, priceStanding, stateName } from '../../../lib/insights';
import { OFFER_ID } from '../../../lib/paths';
import type { InsightSalesView, InsightsView } from '../../../lib/types';
import type { Sales } from './summary';

function Empty({ children }: { children: ReactNode }) {
  return <p className={cn(HINT, 'px-5 py-4')}>{children}</p>;
}

/** An offer's name, opening the offer when Seller Hub has a page for it. */
function OfferName({ offerId, name }: { offerId: string; name: string }) {
  return OFFER_ID.test(offerId) ? (
    <Link href={`/offers/${offerId}`} className={ROW_LINK}>
      {name}
    </Link>
  ) : (
    <span className={CELL_MAIN}>{name}</span>
  );
}

/** A header cell; `end` for a figure's column. */
function Th({ end = false, children }: { end?: boolean; children: ReactNode }) {
  return (
    <th scope="col" className={cn(TABLE.th, end && 'text-right')}>
      {children}
    </th>
  );
}

function Num({ children }: { children: ReactNode }) {
  return <td className={cn(TABLE.td, TABLE.num)}>{children}</td>;
}

function SalesCell({
  sales,
  row,
}: {
  sales: InsightSalesView | null;
  row: InsightSalesView['products'][number] | undefined;
}) {
  if (!sales) return <Num>—</Num>;
  const net = row?.netPaise ?? '0';
  const gross = row?.grossPaise ?? '0';
  return (
    <Num>
      {rupees(net)}
      {gross !== net ? <span className={CELL_SUB}>{rupees(gross)} ordered</span> : null}
    </Num>
  );
}

/** The money turned away: a loss, in the danger colour as well as its words. */
// i18n-ignore: class names
const LOST = 'font-semibold text-danger-fg';

const PRODUCT_COLUMNS = ['Page views', 'Offer shown', 'Carted', 'Orders', 'Units', 'Returns'];

/** Each product it sold or offered, most ordered first (the API's top 200). */
export function Products({ counts, sales }: { counts: InsightsView; sales: Sales }) {
  const owner = sales !== undefined;
  const salesOf = new Map((sales?.products ?? []).map((p) => [p.productId, p]));
  return (
    <ListCard id="products" title="Your products">
      {counts.products.length === 0 ? (
        <Empty>
          None of your products was listed, viewed or ordered in these days. Each product you sell
          shows here with its views, carts and orders once shoppers meet it.
        </Empty>
      ) : (
        <TableBox label="Your products">
          <table className={TABLE.table}>
            <caption className={TABLE.caption}>Your products, most ordered first</caption>
            <thead>
              <tr>
                <Th>Product</Th>
                {PRODUCT_COLUMNS.map((h) => (
                  <Th key={h} end>
                    {h}
                  </Th>
                ))}
                <Th end>Conversion</Th>
                {owner ? <Th end>Net sales</Th> : null}
              </tr>
            </thead>
            <tbody>
              {counts.products.map((p) => (
                <tr key={p.productId}>
                  <td className={cn(TABLE.td, 'min-w-48')}>
                    <span className={CELL_MAIN}>{p.title ?? 'A product no longer listed'}</span>
                  </td>
                  <Num>{count(p.viewed)}</Num>
                  <Num>{count(p.shown)}</Num>
                  <Num>{count(p.carted)}</Num>
                  <Num>{count(p.orders)}</Num>
                  <Num>{count(p.units)}</Num>
                  <Num>{count(p.returns)}</Num>
                  <Num>{percentText(p.conversionBps) ?? '—'}</Num>
                  {owner ? <SalesCell sales={sales} row={salesOf.get(p.productId)} /> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </TableBox>
      )}
    </ListCard>
  );
}

/** Each live offer against the lowest other live price for the item in its city, before GST. */
export function Prices({ prices }: { prices: InsightsView['prices'] }) {
  return (
    <ListCard
      id="prices"
      title="Your prices against other sellers"
      lede="Your live offers now, against the lowest price another seller asks for the same item in the same city. Prices are a unit, before GST; other sellers are never named."
    >
      {prices.length === 0 ? (
        <Empty>
          None of your offers is on sale right now, so there is no price to compare. Each live offer
          shows here once it is.
        </Empty>
      ) : (
        <TableBox label="Your prices against other sellers">
          <table className={TABLE.table}>
            <caption className={TABLE.caption}>
              Your prices, furthest above the lowest first
            </caption>
            <thead>
              <tr>
                <Th>Item</Th>
                <Th>City</Th>
                <Th end>Your price</Th>
                <Th end>Lowest other</Th>
                <Th end>Others</Th>
                <Th>Standing</Th>
              </tr>
            </thead>
            <tbody>
              {prices.map((p) => {
                const standing = priceStanding(p);
                return (
                  <tr key={p.offerId}>
                    <td className={cn(TABLE.td, 'min-w-48')}>
                      <OfferName offerId={p.offerId} name={p.title ?? p.sku ?? 'Your offer'} />
                      {p.sku ? (
                        <span className={CELL_SUB}>
                          <code className={CODE}>{p.sku}</code>
                        </span>
                      ) : null}
                    </td>
                    <td className={TABLE.td}>{p.city}</td>
                    <Num>{rupees(p.pricePaise)}</Num>
                    <Num>{p.lowestOtherPaise ? rupees(p.lowestOtherPaise) : '—'}</Num>
                    <Num>{count(p.otherSellers)}</Num>
                    <td className={cn(TABLE.td, 'min-w-48')}>
                      <StateBadge tone={standing.tone} wrap>
                        {standing.text}
                      </StateBadge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableBox>
      )}
    </ListCard>
  );
}

/** Views out of stock and shoppers refused at checkout, with their value for owners (A5). */
export function LostSales({ lost, sales }: { lost: InsightsView['lostSales']; sales: Sales }) {
  return (
    <ListCard
      id="lost"
      title="Sales lost to stock"
      lede="Views of your offer when it lacked the stock, and shoppers turned away at checkout for want of it, once per shopper, offer and day."
    >
      {sales && lost.length > 0 ? (
        <p className="border-b border-border px-5 py-3 text-sm text-ink">
          <strong className={LOST}>{rupees(sales.totals.lostPaise)}</strong> of sales turned away,
          at today’s prices before GST
        </p>
      ) : null}
      {lost.length === 0 ? (
        <Empty>
          No sale was lost for want of stock in these days. Views of an offer out of stock, and
          shoppers refused at checkout, show here.
        </Empty>
      ) : (
        <TableBox label="Sales lost to stock">
          <table className={TABLE.table}>
            <caption className={TABLE.caption}>Sales lost to stock, most units first</caption>
            <thead>
              <tr>
                <Th>Offer</Th>
                <Th end>Views out of stock</Th>
                <Th end>Shoppers refused</Th>
                <Th end>Units refused</Th>
                <Th end>Stock now</Th>
              </tr>
            </thead>
            <tbody>
              {lost.map((l) => (
                <LostRow key={l.offerId} lost={l} />
              ))}
            </tbody>
          </table>
        </TableBox>
      )}
    </ListCard>
  );
}

function LostRow({ lost: l }: { lost: InsightsView['lostSales'][number] }) {
  const out = l.availableNow !== null && l.availableNow <= 0;
  return (
    <tr>
      <td className={cn(TABLE.td, 'min-w-48')}>
        <OfferName offerId={l.offerId} name={l.title ?? l.sku ?? 'Your offer'} />
        {l.sku || l.city ? (
          <span className={CELL_SUB}>
            {l.sku ? <code className={CODE}>{l.sku}</code> : null}
            {l.sku && l.city ? ' · ' : null}
            {l.city}
          </span>
        ) : null}
      </td>
      <Num>{count(l.stockoutViews)}</Num>
      <Num>{count(l.refusedShoppers)}</Num>
      <Num>{count(l.refusedUnits)}</Num>
      <Num>
        {l.availableNow === null ? (
          <span className="text-ink-muted">Not tracked</span>
        ) : out ? (
          <StateBadge tone="problem">Out of stock</StateBadge>
        ) : (
          count(l.availableNow)
        )}
      </Num>
    </tr>
  );
}

/** Where the period's orders were delivered: state and city (Q6), with gross sales for owners. */
export function Areas({ areas, sales }: { areas: InsightsView['areas']; sales: Sales }) {
  const owner = sales !== undefined;
  const grossOf = new Map((sales?.areas ?? []).map((a) => [areaKey(a), a.grossPaise]));
  return (
    <ListCard id="areas" title="Where your orders went">
      {areas.length === 0 ? (
        <Empty>
          No orders were paid in these days. The states and cities your orders are delivered to show
          here.
        </Empty>
      ) : (
        <TableBox label="Where your orders went">
          <table className={TABLE.table}>
            <caption className={TABLE.caption}>Orders by delivery state and city</caption>
            <thead>
              <tr>
                <Th>State</Th>
                <Th>City</Th>
                <Th end>Orders</Th>
                <Th end>Units</Th>
                {owner ? <Th end>Goods with GST</Th> : null}
              </tr>
            </thead>
            <tbody>
              {areas.map((a) => (
                <tr key={areaKey(a)}>
                  <td className={TABLE.td}>{stateName(a.stateCode)}</td>
                  <td className={TABLE.td}>{a.city}</td>
                  <Num>{count(a.orders)}</Num>
                  <Num>{count(a.units)}</Num>
                  {owner ? <Num>{sales ? rupees(grossOf.get(areaKey(a)) ?? '0') : '—'}</Num> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </TableBox>
      )}
    </ListCard>
  );
}
