// Price levels (docs/design/price-levels.md §6; TD-28): the seller's own ladders, for one
// of its products or a whole brand it sells. Each slab gives a discount from a quantity on the line
// and from what the buyer bought from the seller lately; the buyer's cart takes the best slab met,
// or their trade price where that is better, never both. Members read; owners save and delete.
import type { Metadata } from 'next';
import {
  CELL_MAIN,
  CELL_SUB,
  Disclosure,
  Done,
  EmptyState,
  FIELD,
  FORM,
  HINT,
  HUB_CONTROL,
  HubHead,
  ListCard,
  Muted,
  NotDone,
  Page,
  Panel,
  TABLE,
  TableBox,
  cn,
  hubCta,
} from '../../../components/ds';
import { errorText, noticeText } from '../../../lib/messages';
import {
  ladderTitle,
  slabLines,
  slabText,
  targetOf,
  type LadderView,
  type PriceLevelsView,
} from '../../../lib/price-levels';
import { coreApi, requireSeller } from '../../../lib/session';
import { deleteLadder, saveLadder } from './actions';

export const metadata: Metadata = { title: 'Price levels' };

type Search = Promise<{ notice?: string; error?: string }>;

const SLAB_HELP =
  'One slab a line: name, from quantity, from spend in ₹ (0 for any buyer), percent off. For example “Bulk 100+, 100, 0, 5” or “Regular buyer, 1, 2,00,000, 3”.';

function Ladders({ data }: { data: PriceLevelsView }) {
  return (
    <ListCard id="ladders" title="Your price levels">
      <TableBox label="Your price levels">
        <table className={TABLE.table}>
          <caption className={TABLE.caption}>Your price levels</caption>
          <thead>
            <tr>
              <th scope="col" className={TABLE.th}>
                For
              </th>
              <th scope="col" className={TABLE.th}>
                Slabs
              </th>
            </tr>
          </thead>
          <tbody>
            {data.ladders.map((l) => (
              <tr key={l.id}>
                <td className={cn(TABLE.td, 'min-w-48')}>
                  <span className={CELL_MAIN}>{ladderTitle(l)}</span>
                  <span className={CELL_SUB}>
                    {l.scope === 'product' ? 'This product only' : 'Every product of the brand'}
                  </span>
                </td>
                <td className={TABLE.td}>
                  {l.slabs.map((s) => (
                    <span key={s.name} className="block">
                      {slabText(s, data.settings.spendDays)}
                    </span>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableBox>
    </ListCard>
  );
}

function LadderForm({ ladder }: { ladder: LadderView }) {
  return (
    <Disclosure summary={`Change ${ladderTitle(ladder)}`}>
      <form action={saveLadder} className={FORM}>
        <input type="hidden" name="target" value={targetOf(ladder)} />
        <input type="hidden" name="version" value={ladder.version} />
        <label className={FIELD}>
          <span>Slabs</span>
          <textarea
            name="slabs"
            rows={4}
            required
            defaultValue={slabLines(ladder)}
            className={HUB_CONTROL}
          />
        </label>
        <div>
          <button type="submit" className={hubCta('brand', 'sm')}>
            Save the slabs
          </button>
        </div>
      </form>
      <form action={deleteLadder} className="mt-3">
        <input type="hidden" name="ladderId" value={ladder.id} />
        <input type="hidden" name="version" value={ladder.version} />
        <button type="submit" className={hubCta('danger', 'sm')}>
          Delete this ladder
        </button>
      </form>
    </Disclosure>
  );
}

function NewLadder({ data }: { data: PriceLevelsView }) {
  const taken = new Set(data.ladders.map(targetOf));
  const products = data.offered.products.filter((p) => !taken.has(`product:${p.productId}`));
  const brands = data.offered.brands.filter(
    (b) => !data.ladders.some((l) => l.scope === 'brand' && l.brand?.toLowerCase() === b.key),
  );
  if (products.length === 0 && brands.length === 0) {
    return <Muted>Every product and brand you offer has a ladder; change one above.</Muted>;
  }
  return (
    <form action={saveLadder} className={FORM}>
      <input type="hidden" name="version" value="0" />
      <label className={FIELD}>
        <span>For</span>
        <select name="target" required defaultValue="" className={HUB_CONTROL}>
          <option value="" disabled>
            Choose a product or a brand
          </option>
          {brands.length > 0 ? (
            <optgroup label="A whole brand">
              {brands.map((b) => (
                <option key={b.key} value={`brand:${b.name}`}>
                  All of {b.name}
                </option>
              ))}
            </optgroup>
          ) : null}
          {products.length > 0 ? (
            <optgroup label="One product">
              {products.map((p) => (
                <option key={p.productId} value={`product:${p.productId}`}>
                  {p.title} ({p.brand})
                </option>
              ))}
            </optgroup>
          ) : null}
        </select>
      </label>
      <label className={FIELD}>
        <span>Slabs</span>
        <textarea
          name="slabs"
          rows={4}
          required
          placeholder={'Bulk 100+, 100, 0, 5\nRegular buyer, 1, 2,00,000, 3'}
          className={HUB_CONTROL}
        />
      </label>
      <div>
        <button type="submit" className={hubCta('brand', 'md')}>
          Add the ladder
        </button>
      </div>
    </form>
  );
}

export default async function PriceLevelsPage({ searchParams }: { searchParams: Search }) {
  const query = await searchParams;
  const seller = await requireSeller('/price-levels');
  const { data } = await coreApi(seller.token).GET('/v1/orgs/{orgId}/price-levels', {
    params: { path: { orgId: seller.org.id } },
  });
  return (
    <Page>
      <HubHead
        title="Price levels"
        lede="Better prices for more: a discount from a quantity on the order line, from what the buyer bought from you lately, or both. A buyer pays the best slab they meet, or their trade price where that is better, never both."
      />
      <Done text={noticeText(query.notice)} />
      <NotDone text={errorText(query.error)} />
      {!data ? (
        <NotDone text="Your price levels are unavailable for a moment; refresh to try again." />
      ) : (
        <>
          {data.settings.enabled ? null : (
            <NotDone text="Price levels are switched off for now: carts are at your offer prices, and ladders cannot be changed." />
          )}
          {data.ladders.length === 0 ? (
            <EmptyState title="No price levels yet">
              Add a ladder for one product, or for every product of a brand you sell.
            </EmptyState>
          ) : (
            <Ladders data={data} />
          )}
          {seller.isOwner ? (
            <Panel id="set" title="Set a ladder">
              <p className={HINT}>
                {SLAB_HELP} A product’s own ladder replaces its brand’s. Spend counts what the buyer
                bought from you in the last {data.settings.spendDays} days, before GST. At most{' '}
                {data.settings.maxSlabs} slabs, each at most {data.settings.maxDiscountBps / 100}%
                off. Saved ladders price carts at once; placed orders keep their price.
              </p>
              {data.ladders.map((l) => (
                <LadderForm key={l.id} ladder={l} />
              ))}
              <NewLadder data={data} />
            </Panel>
          ) : (
            <Muted>Only the business’s owners change price levels.</Muted>
          )}
        </>
      )}
    </Page>
  );
}
