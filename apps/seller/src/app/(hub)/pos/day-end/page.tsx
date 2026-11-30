// The counter's day-end (seller-pos.md §4.2): a day's bills and their totals, how they were paid,
// returns, the cash that should be in the drawer, credit given and settled, what sold, the lines
// to check, and numbers a tablet holds that have not synced yet. In the app's look (TF-UI-40):
// the day and shop over the figures, the payments and what sold as tables in white cards.
import type { Metadata } from 'next';
import {
  Figures,
  HUB_CONTROL,
  HubHead,
  Muted,
  NotDone,
  Page,
  Panel,
  ROW_LINK,
  Surface,
  TABLE,
  TOOLBAR_FIELD,
  TableBox,
  cn,
  hubCta,
} from '../../../../components/ds';
import { PrintButton } from '../../../../components/print-button';
import { locations } from '../../../../lib/api';
import { count, day, rupees } from '../../../../lib/format';
import { dateOf, flagName, tenderName, today } from '../../../../lib/pos-report';
import { coreApi, requireSeller } from '../../../../lib/session';
import { PosNav } from '../pos-nav';

export const metadata: Metadata = { title: 'Day-end' };

type Search = Promise<{ date?: string; locationId?: string }>;

async function read(token: string, orgId: string, date: string, locationId?: string) {
  const { data } = await coreApi(token).GET('/v1/orgs/{orgId}/pos/day-end', {
    params: { path: { orgId }, query: { date, ...(locationId ? { locationId } : {}) } },
  });
  return data;
}

type DayEnd = NonNullable<Awaited<ReturnType<typeof read>>>;
type Place = Awaited<ReturnType<typeof locations>>[number];

/** A table's visible caption: its name over the rows. */
// i18n-ignore: class names
const CAPTION = 'font-heading text-ink caption-top px-4 py-3 text-left text-base font-semibold';

function DayAndShop({
  date,
  locationId,
  places,
}: {
  date: string;
  locationId: string | undefined;
  places: readonly Place[];
}) {
  return (
    <Surface>
      <form
        method="get"
        aria-label="Day and shop"
        className="flex min-w-0 flex-wrap items-end gap-3"
      >
        <label className={TOOLBAR_FIELD}>
          <span>Day</span>
          <input
            type="date"
            name="date"
            defaultValue={date}
            max={today()}
            className={HUB_CONTROL}
          />
        </label>
        <label className={TOOLBAR_FIELD}>
          <span>Shop</span>
          <select name="locationId" defaultValue={locationId ?? ''} className={HUB_CONTROL}>
            <option value="">Every shop</option>
            {places.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={hubCta('outline')}>
          Show
        </button>
      </form>
    </Surface>
  );
}

function Payments({ d }: { d: DayEnd }) {
  const end = cn(TABLE.th, 'text-right');
  return (
    <TableBox label="Payments">
      <table className={TABLE.table}>
        <caption className={CAPTION}>Payments</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              Method
            </th>
            <th scope="col" className={end}>
              Taken
            </th>
            <th scope="col" className={end}>
              Refunded
            </th>
            <th scope="col" className={end}>
              Credit settled
            </th>
          </tr>
        </thead>
        <tbody>
          {d.tenders.map((t) => (
            <tr key={t.method}>
              <th scope="row" className={TABLE.rowHead}>
                {tenderName(t.method)}
              </th>
              <td className={cn(TABLE.td, TABLE.num)}>{rupees(t.amountPaise)}</td>
              <td className={cn(TABLE.td, TABLE.num)}>
                {rupees(d.returns.refunds.find((r) => r.method === t.method)?.amountPaise ?? '0')}
              </td>
              <td className={cn(TABLE.td, TABLE.num)}>
                {rupees(d.creditSettled.find((s) => s.method === t.method)?.amountPaise ?? '0')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableBox>
  );
}

function WhatSold({ d }: { d: DayEnd }) {
  const end = cn(TABLE.th, 'text-right');
  return (
    <TableBox label="What sold">
      <table className={TABLE.table}>
        <caption className={CAPTION}>What sold</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              Item
            </th>
            <th scope="col" className={end}>
              Quantity
            </th>
            <th scope="col" className={end}>
              With GST
            </th>
          </tr>
        </thead>
        <tbody>
          {d.items.map((i) => (
            <tr key={`${i.sku}:${i.unit}`}>
              <td className={TABLE.td}>{i.description}</td>
              <td className={cn(TABLE.td, TABLE.num)}>
                {count(i.quantity)} {i.unit}
              </td>
              <td className={cn(TABLE.td, TABLE.num)}>{rupees(i.totalPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableBox>
  );
}

function ToCheck({ d }: { d: DayEnd }) {
  return (
    <Panel id="pos-flagged" title="To check">
      <ul className="flex flex-col divide-y divide-border text-sm">
        {d.flagged.map((f) => (
          <li key={f.billId} className="py-2 text-ink">
            <a href={`/pos/bills/${f.billId}`} className={ROW_LINK}>
              {f.number}
            </a>
            : {f.flags.map(flagName).join('; ')}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Day({ d }: { d: DayEnd }) {
  return (
    <>
      <Figures
        label="The day"
        items={[
          { key: 'bills', label: 'Bills', value: count(d.bills.count) },
          { key: 'sales', label: 'Sales with GST', value: rupees(d.totalPaise) },
          { key: 'cash', label: 'Cash in the drawer', value: rupees(d.cashInDrawerPaise) },
          { key: 'credit', label: 'Credit given', value: rupees(d.creditGivenPaise) },
        ]}
      />
      {d.bills.first ? (
        <p className="text-sm text-ink">
          Bills {d.bills.first} to {d.bills.last}. Taxable {rupees(d.taxablePaise)}, CGST{' '}
          {rupees(d.cgstPaise)}, SGST {rupees(d.sgstPaise)}.
        </p>
      ) : (
        <Muted>No bills on this day.</Muted>
      )}
      {d.unsynced.length > 0 ? (
        <NotDone
          text={`Not synced yet: ${d.unsynced.flatMap((u) => u.numbers).join(', ')}. Bring those tablets online.`}
        />
      ) : null}
      <div className="flex min-w-0 flex-col gap-3">
        <Payments d={d} />
        <p className="text-sm text-ink">
          {count(d.returns.count)} return{d.returns.count === 1 ? '' : 's'},{' '}
          {rupees(d.returns.totalPaise)} credited.
        </p>
      </div>
      {d.items.length > 0 ? <WhatSold d={d} /> : null}
      {d.flagged.length > 0 ? <ToCheck d={d} /> : null}
    </>
  );
}

export default async function DayEndPage({ searchParams }: { searchParams: Search }) {
  const query = await searchParams;
  const date = dateOf(query.date) ?? today();
  const seller = await requireSeller(`/pos/day-end?date=${date}`);
  const places = await locations(seller);
  const locationId = places.some((p) => p.id === query.locationId) ? query.locationId : undefined;
  const d = await read(seller.token, seller.org.id, date, locationId);

  return (
    <Page>
      <HubHead
        title="Day-end"
        lede={`What the counter billed on ${day(`${date}T00:00:00+05:30`)}, and what should be in the drawer.`}
      >
        <PrintButton />
        <PosNav current="/pos/day-end" />
      </HubHead>
      <DayAndShop date={date} locationId={locationId} places={places} />
      {!d ? (
        <NotDone text="The day-end is unavailable for a moment; refresh to try again." />
      ) : (
        <Day d={d} />
      )}
    </Page>
  );
}
