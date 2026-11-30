// Distribution (supply-chain.md §4, S6, S7): the brands that authorised this business, as a
// distributor or a dealer; for each brand it distributes, the dealers it serves (only its own,
// with its own prices) and its B2B price list per dealer tier. Members read; owners save lists.
// In the app's look (TF-UI-40): the authorisations in a white list card, then one panel per brand
// distributed with its dealers and a fold per tier's price list.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Badge,
  CELL_MAIN,
  CELL_SUB,
  Disclosure,
  Done,
  EmptyState,
  FIELD,
  FORM,
  HUB_CONTROL,
  HubHead,
  ListCard,
  Muted,
  NotDone,
  Page,
  Panel,
  SUB_TITLE,
  TABLE,
  TEXT_LINK,
  TableBox,
  cn,
  hubCta,
} from '../../../components/ds';
import { b2bPriceLists, heldAuthorisations, servedDealers } from '../../../lib/api';
import { day } from '../../../lib/format';
import { errorText, noticeText } from '../../../lib/messages';
import { requireSeller } from '../../../lib/session';
import {
  listLines,
  percent,
  ROLE,
  stateName,
  tierName,
  tiersFor,
  type B2bListView,
  type HeldView,
  type ServedDealerView,
} from '../../../lib/supply';
import { saveB2bList } from './actions';

export const metadata: Metadata = { title: 'Distribution' };

type Search = Promise<Record<string, string | undefined>>;

function Held({ held }: { held: HeldView[] }) {
  return (
    <ListCard id="held" title="Your authorisations">
      <TableBox label="Brands that authorised you">
        <table className={TABLE.table}>
          <caption className={TABLE.caption}>Brands that authorised you</caption>
          <thead>
            <tr>
              <th scope="col" className={TABLE.th}>
                Brand
              </th>
              <th scope="col" className={TABLE.th}>
                As
              </th>
              <th scope="col" className={TABLE.th}>
                States
              </th>
              <th scope="col" className={TABLE.th}>
                Since
              </th>
            </tr>
          </thead>
          <tbody>
            {held.map((h) => (
              <tr key={h.id}>
                <td className={TABLE.td}>
                  <span className={CELL_MAIN}>{h.brandName}</span>
                </td>
                <td className={TABLE.td}>
                  <Badge tone="success">Authorised {ROLE[h.role].toLowerCase()}</Badge>
                  {h.tier ? <span className={CELL_SUB}>{tierName(h.tier)} tier</span> : null}
                </td>
                <td className={TABLE.td}>{h.stateCodes.map(stateName).join(', ')}</td>
                <td className={cn(TABLE.td, 'whitespace-nowrap')}>{day(h.since)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableBox>
    </ListCard>
  );
}

function Dealers({ dealers }: { dealers: ServedDealerView[] }) {
  if (dealers.length === 0) {
    return <Muted>The brand has not authorised a dealer in your states yet.</Muted>;
  }
  return (
    <TableBox label="Dealers you serve">
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>Dealers you serve</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              Dealer
            </th>
            <th scope="col" className={TABLE.th}>
              Tier
            </th>
            <th scope="col" className={TABLE.th}>
              States
            </th>
            <th scope="col" className={TABLE.th}>
              Your price
            </th>
          </tr>
        </thead>
        <tbody>
          {dealers.map((d) => (
            <tr key={`${d.dealer.orgId}:${d.tier}`}>
              <td className={cn(TABLE.td, 'min-w-48')}>
                <span className={CELL_MAIN}>{d.dealer.legalName}</span>
                <span className={cn(CELL_SUB, 'font-mono')}>GSTIN {d.dealer.gstin ?? 'none'}</span>
              </td>
              <td className={TABLE.td}>{d.tier ? tierName(d.tier) : 'None'}</td>
              <td className={TABLE.td}>{d.stateCodes.map(stateName).join(', ')}</td>
              <td className={TABLE.td}>
                {d.priceList?.brandDiscountBps != null
                  ? `${percent(d.priceList.brandDiscountBps)} off`
                  : d.priceList
                    ? 'Named products only'
                    : 'List price'}
                {d.priceList && d.priceList.products.length > 0 ? (
                  <span className={CELL_SUB}>
                    {d.priceList.products.length} products priced on their own
                  </span>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableBox>
  );
}

function PriceList({
  brandId,
  tier,
  list,
  owner,
}: {
  brandId: string;
  tier: string | null;
  list: B2bListView | undefined;
  owner: boolean;
}) {
  const title = tier ? `${tierName(tier)} tier` : 'A new tier';
  const off = list?.brandDiscountBps != null ? `: ${percent(list.brandDiscountBps)} off` : '';
  return (
    <Disclosure open={tier !== null} summary={`${title}${off}`}>
      {owner ? (
        <form action={saveB2bList} className={FORM}>
          <input type="hidden" name="brandId" value={brandId} />
          {tier ? (
            <input type="hidden" name="tier" value={tier} />
          ) : (
            <label className={FIELD}>
              <span>Tier</span>
              <input
                name="tier"
                required
                maxLength={32}
                placeholder="gold"
                className={HUB_CONTROL}
              />
            </label>
          )}
          <label className={FIELD}>
            <span>Off the whole brand (%), {title}</span>
            <input
              name="brandPercent"
              inputMode="decimal"
              defaultValue={
                list?.brandDiscountBps != null ? String(list.brandDiscountBps / 100) : ''
              }
              className={HUB_CONTROL}
            />
          </label>
          <label className={FIELD}>
            <span>Products of their own, {title}: page, percentage</span>
            <textarea
              name="lines"
              rows={3}
              defaultValue={listLines(list)}
              placeholder="grey-floor-tile, 20"
              className={HUB_CONTROL}
            />
          </label>
          <div>
            <button type="submit" className={hubCta('brand', 'sm')}>
              Save the {title.toLowerCase()} list
            </button>
          </div>
        </form>
      ) : (
        <Muted>Only the business’s owners change price lists.</Muted>
      )}
    </Disclosure>
  );
}

function Distributed({
  held,
  dealers,
  lists,
  owner,
}: {
  held: HeldView;
  dealers: ServedDealerView[];
  lists: B2bListView[];
  owner: boolean;
}) {
  const own = dealers.filter((x) => x.brandId === held.brandId);
  const tiers = tiersFor(held.brandId, dealers, lists);
  return (
    <Panel id={held.brandId} title={`${held.brandName}: dealers and prices`}>
      <Dealers dealers={own} />
      <h3 className={SUB_TITLE}>B2B price lists</h3>
      <Muted>
        A dealer pays your offer price less its tier’s discount: a product’s own, else the whole
        brand’s. Saved lists apply to carts at once; placed orders keep their price.
      </Muted>
      {tiers.map((tier) => (
        <PriceList
          key={tier}
          brandId={held.brandId}
          tier={tier}
          list={lists.find((l) => l.brandId === held.brandId && l.tier === tier)}
          owner={owner}
        />
      ))}
      {owner ? (
        <PriceList brandId={held.brandId} tier={null} list={undefined} owner={owner} />
      ) : null}
    </Panel>
  );
}

export default async function DistributionPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const seller = await requireSeller('/distribution');
  const owner = seller.isOwner;
  const held = await heldAuthorisations(seller).catch(() => null);
  const distributes = (held ?? []).filter((h) => h.role === 'distributor');
  const [dealers, lists] = await Promise.all([
    distributes.length > 0 ? servedDealers(seller).catch(() => []) : Promise.resolve([]),
    distributes.length > 0 && owner ? b2bPriceLists(seller).catch(() => []) : Promise.resolve([]),
  ]);
  return (
    <Page>
      <HubHead
        title="Distribution"
        lede="Brands that authorised you to distribute or deal in their goods. As a distributor you set what each tier of dealer pays; dealers order from you on the marketplace, with your GSTIN and theirs on the invoice."
      />
      <Done text={noticeText(params.notice)} />
      <NotDone text={errorText(params.error)} />
      {held === null ? (
        <NotDone text="Your authorisations are unavailable for a moment; refresh to try again." />
      ) : held.length === 0 ? (
        <EmptyState title="No brand has authorised you">
          A brand authorises you by your GSTIN. Making goods yourself? Claim your brand under{' '}
          <Link href="/brands" className={TEXT_LINK}>
            Your brands
          </Link>
          .
        </EmptyState>
      ) : (
        <>
          <Held held={held} />
          {distributes.map((d) => (
            <Distributed key={d.brandId} held={d} dealers={dealers} lists={lists} owner={owner} />
          ))}
        </>
      )}
    </Page>
  );
}
