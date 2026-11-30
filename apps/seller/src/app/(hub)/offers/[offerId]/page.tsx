// One offer (seller-hub.md §4.2): its quality with the fixes, the edit form for its whole state,
// and its latest stock movements (offers.md O3). Another seller's offer is not found. An offer our
// team took down says why first; the seller's own status cannot put it back on sale (M2). In
// the app's look (TF-UI-40): a record's page, the forms and the movements in the main column and
// the quality beside them from `xl`. Owners correct tracked stock by hand under "Adjust stock"
// (offers.md §3.1, TD-08c).
import { fetchPublicValues } from '@brand/config';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  Actions,
  Alert,
  CELL_SUB,
  CHECK,
  CHECK_BOX,
  CODE,
  Done,
  FIELD_ROW,
  FORM,
  Field,
  Figures,
  HINT,
  HUB_CONTROL,
  HubHead,
  ListCard,
  NotDone,
  Page,
  Panel,
  RECORD_COLUMN,
  RECORD_LAYOUT,
  TABLE,
  TEXT_LINK,
  TableBox,
  cn,
  hubCta,
} from '../../../../components/ds';
import { AlertIcon } from '../../../../components/icons';
import { QualityFixes, QualityMeter } from '../../../../components/meter';
import { hubSettings, listingFacts, offers } from '../../../../lib/api';
import { count, moment, rupees, rupeesField } from '../../../../lib/format';
import { errorText, noticeText } from '../../../../lib/messages';
import { PRICE_UNITS, stockState, takenDownText, UNIT_WORDS } from '../../../../lib/offers';
import { OFFER_ID } from '../../../../lib/paths';
import { listingQuality } from '../../../../lib/quality';
import { coreApi, requireSeller } from '../../../../lib/session';
import type { MovementView } from '../../../../lib/types';
import { citiesText, nextDayCitiesFrom, sampleSummary } from '../../../../lib/samples';
import { saveOffer, saveSample } from './actions';
import { AdjustPanel, adjustable } from '../stock-forms';
import { runtimeBrand } from '../../../../lib/brand';

export const metadata: Metadata = { title: 'Offer' };

type Params = Promise<{ offerId: string }>;
type Search = Promise<Record<string, string | undefined>>;

const MOVEMENT: Record<MovementView['kind'], string> = {
  set: 'Set',
  reserved: 'Held for a checkout',
  released: 'Hold released',
  sold: 'Sold',
  restocked: 'Back in stock',
  // offers.md §3.1 (TD-08a): reasoned adjustments.
  received: 'Received',
  damaged: 'Damaged',
  counted: 'Counted',
  // branch-transfers.md B4 to B7 (TD-21): units between the seller's own addresses.
  transfer_out: 'Sent to another address',
  transfer_in: 'Received from another address',
  transfer_cancelled: 'Transfer cancelled',
  transfer_reversed: 'Transfer reversed',
};
const SOURCE: Record<MovementView['source'], string> = {
  sync: 'upload',
  edit: 'edit',
  checkout: 'checkout',
  expiry: 'hold expired',
  cancellation: 'order cancelled',
  pos: 'counter sale',
  pos_return: 'counter return',
  api: 'your system (API)',
  tally: 'Tally import',
  transfer: 'branch transfer',
};
const signed = (n: number) => (n > 0 ? `+${count(n)}` : n < 0 ? `−${count(-n)}` : '0');

type Offer = Awaited<ReturnType<typeof offers>>[number];
type Sample = Parameters<typeof sampleSummary>[0];

/** The offer's whole state, one form (owners only, and not a city-wide price-list offer). */
function OfferForm({ offer }: { offer: Offer }) {
  return (
    <form action={saveOffer} className={FORM}>
      <input type="hidden" name="offerId" value={offer.id} />
      {/* offers.md §3.1: the count shown and when; saving it back keeps sales. */}
      <input
        type="hidden"
        name="stockShown"
        value={offer.stock.tracked ? String(offer.stock.onHand) : ''}
      />
      <input type="hidden" name="shownAt" value={new Date().toISOString()} />
      <div className={FIELD_ROW}>
        <Field label="Price a unit, without GST (₹)">
          <input
            name="price"
            inputMode="decimal"
            required
            defaultValue={rupeesField(offer.pricePaise)}
            className={HUB_CONTROL}
          />
        </Field>
        <Field label="MRP on your stock (₹)" hint="The price with GST may not be above it.">
          <input
            name="mrp"
            inputMode="decimal"
            defaultValue={rupeesField(offer.mrpPaise)}
            className={HUB_CONTROL}
          />
        </Field>
        <Field label="Unit">
          <select name="unit" defaultValue={offer.unit} className={HUB_CONTROL}>
            {PRICE_UNITS.map((unit) => (
              <option key={unit} value={unit}>
                {UNIT_WORDS[unit]} ({unit})
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className={FIELD_ROW}>
        <Field label="Units on hand" hint="Empty: not tracked, always available.">
          <input
            name="stock"
            inputMode="numeric"
            defaultValue={offer.stock.tracked ? String(offer.stock.onHand) : ''}
            className={HUB_CONTROL}
          />
        </Field>
        <Field label="Tell me at" hint="Units on hand; empty for no alert.">
          <input
            name="lowStockAt"
            inputMode="numeric"
            defaultValue={offer.lowStockThreshold === null ? '' : String(offer.lowStockThreshold)}
            className={HUB_CONTROL}
          />
        </Field>
        <Field label="Days to dispatch">
          <input
            name="leadDays"
            inputMode="numeric"
            defaultValue={String(offer.leadDays)}
            className={HUB_CONTROL}
          />
        </Field>
      </div>
      <div className={FIELD_ROW}>
        <Field label="Least a buyer orders">
          <input
            name="minQuantity"
            inputMode="numeric"
            defaultValue={String(offer.minQuantity)}
            className={HUB_CONTROL}
          />
        </Field>
        <Field label="Most a buyer orders">
          <input
            name="maxQuantity"
            inputMode="numeric"
            defaultValue={offer.maxQuantity === null ? '' : String(offer.maxQuantity)}
            className={HUB_CONTROL}
          />
        </Field>
        <Field
          label={offer.blocked ? 'Your status' : 'On sale'}
          hint={
            offer.blocked ? 'Taken down by our team: off sale whatever you choose here.' : undefined
          }
        >
          <select name="status" defaultValue={offer.status} className={HUB_CONTROL}>
            <option value="active">{offer.blocked ? 'Active' : 'On sale'}</option>
            <option value="withdrawn">Withdrawn</option>
          </select>
        </Field>
      </div>
      <Actions>
        <button type="submit" className={hubCta('brand')}>
          Save the offer
        </button>
      </Actions>
    </form>
  );
}

/** The offer's samples: price, stock, next-day delivery and whether they are offered now. */
function SampleForm({
  offer,
  sample,
  maxPaise,
  cities,
}: {
  offer: Offer;
  sample: Sample;
  maxPaise: number;
  cities: string;
}) {
  return (
    <form action={saveSample} className={FORM}>
      <input type="hidden" name="offerId" value={offer.id} />
      <div className={FIELD_ROW}>
        <Field
          label="Price a sample, without GST (₹)"
          hint={`Up to ${rupees(String(maxPaise))}. You are paid it like any order line.`}
        >
          <input
            name="samplePrice"
            inputMode="decimal"
            required
            defaultValue={rupeesField(sample?.pricePaise)}
            className={HUB_CONTROL}
          />
        </Field>
        <Field label="Samples on hand" hint="Each order takes one; a cancelled one comes back.">
          <input
            name="sampleStock"
            inputMode="numeric"
            required
            defaultValue={sample ? String(sample.stock) : '0'}
            className={HUB_CONTROL}
          />
        </Field>
      </div>
      <label className={CHECK}>
        <input
          type="checkbox"
          name="sampleNextDay"
          defaultChecked={sample?.nextDay ?? false}
          className={CHECK_BOX}
        />
        <span>I deliver samples the next working day in {cities}</span>
      </label>
      <label className={CHECK}>
        <input
          type="checkbox"
          name="sampleActive"
          defaultChecked={sample ? sample.status === 'active' : true}
          className={CHECK_BOX}
        />
        <span>Offer samples now</span>
      </label>
      <p className={HINT}>
        Buyers take up to 5 samples an order, delivered free and never returnable. When a buyer then
        orders the product, we refund their sample fee ourselves; you keep your sample price.
      </p>
      <Actions>
        <button type="submit" className={hubCta('brand')}>
          Save samples
        </button>
      </Actions>
    </form>
  );
}

/** The latest stock movements, newest first. */
function Movements({ movements }: { movements: readonly MovementView[] }) {
  return (
    <ListCard id="moves" title="Stock movements">
      {movements.length === 0 ? (
        <p className={cn(HINT, 'px-5 py-4')}>No stock has moved on this offer yet.</p>
      ) : (
        <TableBox label="The latest stock movements">
          <table className={TABLE.table}>
            <caption className={TABLE.caption}>The latest stock movements</caption>
            <thead>
              <tr>
                <th scope="col" className={TABLE.th}>
                  When
                </th>
                <th scope="col" className={TABLE.th}>
                  What
                </th>
                <th scope="col" className={cn(TABLE.th, 'text-right')}>
                  On hand
                </th>
                <th scope="col" className={cn(TABLE.th, 'text-right')}>
                  Held
                </th>
              </tr>
            </thead>
            <tbody>
              {movements.map((m) => (
                <tr key={m.id}>
                  <td className={cn(TABLE.td, 'whitespace-nowrap')}>{moment(m.createdAt)}</td>
                  <td className={TABLE.td}>
                    {MOVEMENT[m.kind]} <span className={CELL_SUB}>by {SOURCE[m.source]}</span>
                    {m.superseded ? (
                      <span className={CELL_SUB}>
                        Not applied: {count(m.superseded.proposedOnHand)} was counted before your
                        latest stock change
                      </span>
                    ) : null}
                    {m.reason ? <span className={CELL_SUB}>{m.reason}</span> : null}
                  </td>
                  <td className={cn(TABLE.td, TABLE.num)}>
                    {count(m.onHandAfter)} <span className={CELL_SUB}>{signed(m.onHandDelta)}</span>
                  </td>
                  <td className={cn(TABLE.td, TABLE.num)}>
                    {count(m.reservedAfter)}{' '}
                    <span className={CELL_SUB}>{signed(m.reservedDelta)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableBox>
      )}
    </ListCard>
  );
}

export default async function OfferPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const brand = await runtimeBrand();
  // R2-75: where next-day samples are promised (`commerce.samples.next_day_cities`).
  const nextDayCities = nextDayCitiesFrom(
    await fetchPublicValues(
      process.env.CORE_API_URL,
      (url, init) => fetch(url, init as RequestInit),
      AbortSignal.timeout(1_500),
    ),
  );
  const { offerId } = await params;
  if (!OFFER_ID.test(offerId)) notFound();
  const query = await searchParams;
  const seller = await requireSeller(`/offers/${offerId}`);
  // TD-08c: when this page read the offer, taken before the read, so a count confirmed from it is
  // kept out by any sale or newer count recorded since.
  const shownAt = new Date().toISOString();
  const [listed, facts, settings] = await Promise.all([
    offers(seller),
    listingFacts(seller).catch(() => []),
    hubSettings(),
  ]);
  const offer = listed.find((o) => o.id === offerId);
  if (!offer) notFound();
  const moves = await coreApi(seller.token).GET('/v1/orgs/{orgId}/offers/{offerId}/movements', {
    params: { path: { orgId: seller.org.id, offerId } },
  });
  const movements = (moves.data?.movements ?? []).slice(0, 20);
  // samples.md §4: this offer's samples, if it has any.
  const samples = await coreApi(seller.token).GET('/v1/orgs/{orgId}/samples', {
    params: { path: { orgId: seller.org.id } },
  });
  const sample = samples.data?.samples.find((s) => s.offerId === offerId) ?? null;
  const fact = facts.find((f) => f.variantId === offer.variantId);
  const quality = listingQuality(offer, fact);
  const stock = stockState(offer);
  const editable = seller.isOwner && offer.locationId !== null;
  const mail = `mailto:${brand.email.supportAddress}?subject=${encodeURIComponent(
    `Offer ${offer.sku} taken down`,
  )}`;

  return (
    <Page>
      <HubHead
        back={{ href: '/offers', label: 'Offers and stock' }}
        title={offer.title || offer.sku}
        lede={
          <>
            <code className={CODE}>{offer.sku}</code> · ships from{' '}
            {offer.locationCode ?? 'the whole city'}, {offer.city} · {rupees(offer.pricePaise)} a{' '}
            {UNIT_WORDS[offer.unit]}
          </>
        }
      />
      <Done text={noticeText(query.notice)} />
      <NotDone text={errorText(query.error)} />
      {offer.blocked ? (
        <Alert tone="danger" role="note" icon={<AlertIcon />}>
          {takenDownText(offer.blocked)}{' '}
          <a href={mail} className={TEXT_LINK}>
            Email us about this offer.
          </a>
        </Alert>
      ) : null}
      <Figures
        label="Its stock"
        items={[
          {
            key: 'stock',
            label: stock.label,
            value: offer.stock.tracked ? count(offer.stock.available ?? 0) : '—',
          },
          { key: 'held', label: 'Held for checkouts', value: count(offer.stock.reserved) },
        ]}
      />

      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <Panel id="edit" title="Price and stock">
            {editable ? (
              <OfferForm offer={offer} />
            ) : (
              <p className={HINT}>
                {offer.locationId === null
                  ? 'This is a city-wide price-list offer; our team keeps it for you.'
                  : 'Only the business’s owners change offers.'}
              </p>
            )}
          </Panel>
          {adjustable(offer, seller.isOwner) ? (
            <AdjustPanel offer={offer} shownAt={shownAt} />
          ) : null}
          <Panel id="samples" title="Samples" lede={sampleSummary(sample, nextDayCities)}>
            {editable ? (
              <SampleForm
                offer={offer}
                sample={sample}
                maxPaise={settings.sampleMaxPaise}
                cities={citiesText(nextDayCities)}
              />
            ) : null}
          </Panel>
          <Movements movements={movements} />
        </div>
        <div className={RECORD_COLUMN}>
          <Panel id="quality" title="Listing quality">
            <QualityMeter score={quality.score} band={quality.band} />
            {quality.deductions.length === 0 ? (
              <p className={HINT}>
                {quality.score === null ? 'Withdrawn offers are not scored.' : 'Nothing to fix.'}
              </p>
            ) : (
              <QualityFixes fixes={quality.deductions} />
            )}
          </Panel>
        </div>
      </div>
    </Page>
  );
}
