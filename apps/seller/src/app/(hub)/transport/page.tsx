// Transport options (docs/design/buyer-transport.md T2; TD-30): the ways the supplier offers to
// bring its goods and at what rates. Where buyers choose (a setting per buying business), a buyer
// of a supplier whose card is in force picks one at checkout: our courier for parcels, the
// supplier's own delivery, a truck of a class it sends, or a store pickup, each with its price and
// earliest day. Who may change it is core-api's (`org:orders:manage`).
import type { Metadata } from 'next';
import {
  CHECK,
  CHECK_BOX,
  Done,
  FIELDSET,
  FORM,
  FIELD_ROW,
  Field,
  HINT,
  HUB_CONTROL,
  HubHead,
  LEGEND,
  Muted,
  NotDone,
  Page,
  Panel,
  hubCta,
} from '../../../components/ds';
import { errorText, noticeText } from '../../../lib/messages';
import { coreApi, requireSeller } from '../../../lib/session';
import {
  BAND_TEXT,
  BANDS,
  cardText,
  rupeesOf,
  TRUCK_TEXT,
  TRUCKS,
  type TransportCard,
} from '../../../lib/transport';
import { saveTransportCard } from './actions';

export const metadata: Metadata = { title: 'Transport options' };

type Search = Promise<{ notice?: string; error?: string }>;

/** One row of prices per distance, in rupees before GST; empty is not offered that far. */
function RateFields({ prefix, rates }: { prefix: string; rates: TransportCard['ownRates'] }) {
  return (
    <div className={FIELD_ROW}>
      {BANDS.map((band) => (
        <Field key={band} label={`${BAND_TEXT[band]} (₹)`}>
          <input
            className={HUB_CONTROL}
            name={`${prefix}.${band}`}
            inputMode="decimal"
            defaultValue={rupeesOf(rates?.[band] ?? null)}
          />
        </Field>
      ))}
    </div>
  );
}

function Tick({ name, label, on }: { name: string; label: string; on: boolean }) {
  return (
    <label className={CHECK}>
      <input className={CHECK_BOX} type="checkbox" name={name} defaultChecked={on} />
      <span>{label}</span>
    </label>
  );
}

export default async function TransportPage({ searchParams }: { searchParams: Search }) {
  const query = await searchParams;
  const seller = await requireSeller('/transport');
  const { data } = await coreApi(seller.token).GET('/v1/orgs/{orgId}/transport-card', {
    params: { path: { orgId: seller.org.id } },
  });
  const truckOf = (truck: (typeof TRUCKS)[number]) =>
    data?.trucks.find((t) => t.vehicleClass === truck) ?? null;
  return (
    <Page>
      <HubHead
        title="Transport options"
        lede="Say how you can bring your goods and at what price. Buyers choose one at checkout and see its price with GST and the earliest day you can come."
      />
      <Done text={noticeText(query.notice)} />
      <NotDone text={errorText(query.error)} />
      {data ? (
        <Panel id="transport-card" title="Your transport options">
          <Muted>{cardText(data)}</Muted>
          <form action={saveTransportCard} className={FORM}>
            <input type="hidden" name="version" value={data.version} />
            <Tick name="active" label="Let buyers choose how my goods come" on={data.active} />
            <fieldset className={FIELDSET}>
              <legend className={LEGEND}>Ways you offer</legend>
              <Tick
                name="courier"
                label="Our courier, for parcels (priced by the courier)"
                on={data.courier}
              />
              <Tick name="pickup" label="Collection at my store (free)" on={data.pickup} />
            </fieldset>
            <fieldset className={FIELDSET}>
              <legend className={LEGEND}>Your own delivery</legend>
              <Tick name="own" label="I deliver myself" on={data.ownRates !== null} />
              <RateFields prefix="own" rates={data.ownRates} />
            </fieldset>
            {TRUCKS.map((truck) => {
              const offered = truckOf(truck);
              return (
                <fieldset key={truck} className={FIELDSET}>
                  <legend className={LEGEND}>{TRUCK_TEXT[truck]}</legend>
                  <Tick
                    name={`truck.${truck}`}
                    label="I send this vehicle for one order at a time"
                    on={offered !== null}
                  />
                  <RateFields prefix={`rate.${truck}`} rates={offered?.rates ?? null} />
                </fieldset>
              );
            })}
            <p className={HINT}>
              Prices are per trip before GST. Leave a distance empty if you do not go that far. Each
              truck is checked against the order’s weight, volume and longest piece with your
              vehicles’ capacities before a buyer can choose it.
            </p>
            <div className={FIELD_ROW}>
              <Field label="Working days to arrange a vehicle" hint="After the goods are ready.">
                <input
                  className={HUB_CONTROL}
                  name="prepDays"
                  type="number"
                  min={0}
                  max={7}
                  defaultValue={data.prepDays}
                  required
                />
              </Field>
              <Field label="Deliveries from (hour)">
                <input
                  className={HUB_CONTROL}
                  name="windowFrom"
                  type="number"
                  min={0}
                  max={22}
                  defaultValue={data.windowFrom}
                  required
                />
              </Field>
              <Field label="Deliveries until (hour)">
                <input
                  className={HUB_CONTROL}
                  name="windowTo"
                  type="number"
                  min={1}
                  max={23}
                  defaultValue={data.windowTo}
                  required
                />
              </Field>
            </div>
            <p className={HINT}>
              The buyer pays the freight with the order; a change to how an order comes needs your
              agreement on the order, and the freight paid stays as it was.
            </p>
            <button type="submit" className={hubCta('brand', 'md')}>
              Save
            </button>
          </form>
        </Panel>
      ) : (
        <NotDone text="Transport options are unavailable for a moment; refresh to try again." />
      )}
    </Page>
  );
}
