// Seller offers and stock (docs/design/offers.md §4): every seller's offers low on stock, or one
// seller's locations, offers and the file that loads them; for commerce managers, adding,
// closing and reopening locations and sending the file.
// In the admin's look (TF-UI-40): the seller chooser in a list card's toolbar, the
// locations, offers and file each in an admin card.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, ListCard, OpsHead, Page, ROW_LINK, Surface } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Select,
  TableScroll,
  type SelectOption,
} from '../../../../components/kit';
import { errorCode, withQuery } from '../../../../lib/messages';
import { rupees } from '../../../../lib/money';
import { offersCsv, quantityText, stockText } from '../../../../lib/offers';
import { ORG_ID } from '../../../../lib/price-list';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { sellerOptions } from '../seller-options';
import { addLocation, setLocationStatus } from './actions';
import { OfferSync } from './offer-sync';

export const metadata: Metadata = { title: 'Seller offers and stock' };

const PAGE = '/commerce/offers';

type Offers =
  CoreApiPaths['/admin/commerce/offers']['get']['responses'][200]['content']['application/json']['offers'];

type Locations =
  CoreApiPaths['/admin/commerce/locations']['get']['responses'][200]['content']['application/json']['locations'];

/** An offer's page: its stock movements and its buy box (offers.md §3, §5). */
const offerHref = (o: { id: string; sellerOrgId: string }) =>
  withQuery(`${PAGE}/${o.id}`, { sellerOrgId: o.sellerOrgId });

/** A table inside a padded card: its own hairline box. */
// i18n-ignore: class names
const BOXED = 'rounded-control border border-border';

/** The seller's picker (or their organisation id, for staff who cannot read Network). */
function SellerChooser({
  options,
  sellerOrgId,
  chosen,
}: {
  options: SelectOption[] | null;
  sellerOrgId: string;
  chosen: boolean;
}) {
  return (
    <form
      method="get"
      aria-label="Choose a seller"
      className="flex w-full flex-wrap items-end gap-3"
    >
      {options ? (
        <Select
          label="Seller"
          name="sellerOrgId"
          defaultValue={sellerOrgId}
          placeholder="Choose a seller"
          options={options}
          required
          fieldClassName="w-full sm:w-80"
        />
      ) : (
        <Input
          label="Seller organisation id"
          name="sellerOrgId"
          defaultValue={sellerOrgId}
          placeholder="org_…"
          required
          fieldClassName="w-full sm:w-80"
        />
      )}
      <Button type="submit">Show offers</Button>
      {chosen && (
        <Link href={PAGE} className={`self-center ${ROW_LINK}`}>
          Low stock across sellers
        </Link>
      )}
    </form>
  );
}

/** Every seller's offers at or below their low-stock level, when no seller is chosen. */
function LowStock({ offers, names }: { offers: Offers; names: Map<string, string> }) {
  if (offers.length === 0) {
    return (
      <EmptyState
        title="No offer is low on stock"
        body="Offers that track stock and fall to their low-stock level show here."
      />
    );
  }
  return (
    <TableScroll label={`Offers low on stock: ${offers.length}`}>
      <table>
        <caption>Offers low on stock: {offers.length}</caption>
        <thead>
          <tr>
            <th scope="col">Seller</th>
            <th scope="col">Product</th>
            <th scope="col">Location</th>
            <th scope="col">Stock</th>
            <th scope="col" data-align="end">
              Low at
            </th>
          </tr>
        </thead>
        <tbody>
          {offers.map((o) => (
            <tr key={o.id}>
              <td>
                <Link href={withQuery(PAGE, { sellerOrgId: o.sellerOrgId })} className={ROW_LINK}>
                  {names.get(o.sellerOrgId) ?? o.sellerOrgId}
                </Link>
              </td>
              <td>
                <Link href={offerHref(o)} className={ROW_LINK}>
                  {o.title}
                </Link>{' '}
                <code className={CODE}>{o.sku}</code>
              </td>
              <td>
                {o.locationCode ?? 'City-wide'}, {o.city}
              </td>
              <td>{stockText(o.stock)}</td>
              <td data-align="end">{o.lowStockThreshold}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

function OfferTable({ offers }: { offers: Offers }) {
  if (offers.length === 0) {
    return (
      <EmptyState
        title="No offers yet"
        body="Add a location, then load its offers from a file below."
      />
    );
  }
  return (
    <TableScroll label={`The seller’s offers: ${offers.length}`}>
      <table>
        <caption>The seller’s offers: {offers.length}</caption>
        <thead>
          <tr>
            <th scope="col">Product</th>
            <th scope="col">Location</th>
            <th scope="col" data-align="end">
              Price per unit
            </th>
            <th scope="col" data-align="end">
              MRP
            </th>
            <th scope="col">Stock</th>
            <th scope="col" data-align="end">
              Lead days
            </th>
            <th scope="col">Per order</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {offers.map((o) => (
            <tr key={o.id}>
              <td>
                <Link href={offerHref(o)} className={ROW_LINK}>
                  {o.title}
                </Link>{' '}
                <code className={CODE}>{o.sku}</code>
              </td>
              <td>
                {o.locationCode ?? 'Price list'}, {o.city}
              </td>
              <td data-align="end">
                {rupees(o.pricePaise)} / {o.unit}
              </td>
              <td data-align="end">{o.mrpPaise ? rupees(o.mrpPaise) : '—'}</td>
              <td>
                <div className="flex flex-col items-start gap-1">
                  <span>{stockText(o.stock)}</span>
                  {o.lowStock && <Badge tone="warning">Low (at {o.lowStockThreshold})</Badge>}
                </div>
              </td>
              <td data-align="end">{o.leadDays}</td>
              <td>{quantityText(o.minQuantity, o.maxQuantity)}</td>
              <td>
                <Badge tone={o.status === 'active' ? 'success' : 'neutral'}>
                  {o.status === 'active' ? 'Active' : 'Withdrawn'}
                </Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

function LocationTable({
  places,
  sellerOrgId,
  canManage,
}: {
  places: Locations;
  sellerOrgId: string;
  canManage: boolean;
}) {
  if (places.length === 0) {
    return <EmptyState title="No locations yet" body="Add the seller’s first location." />;
  }
  return (
    <TableScroll label={`The seller’s locations: ${places.length}`} className={BOXED}>
      <table>
        <caption>The seller’s locations: {places.length}</caption>
        <thead>
          <tr>
            <th scope="col">Code</th>
            <th scope="col">Name and address</th>
            <th scope="col">City</th>
            <th scope="col">Status</th>
            {canManage && (
              <th scope="col">
                <span className="sr-only">Change</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {places.map((l) => (
            <tr key={l.id}>
              <td>
                <code className={CODE}>{l.code}</code>
              </td>
              <td>
                {l.name}: {l.line1}
                {l.line2 ? `, ${l.line2}` : ''}, {l.pincode}
              </td>
              <td>{l.city}</td>
              <td>
                <Badge tone={l.status === 'active' ? 'success' : 'neutral'}>
                  {l.status === 'active' ? 'Open' : 'Closed'}
                </Badge>
              </td>
              {canManage && (
                <td>
                  <form action={setLocationStatus}>
                    <input type="hidden" name="sellerOrgId" value={sellerOrgId} />
                    <input type="hidden" name="locationId" value={l.id} />
                    <input
                      type="hidden"
                      name="status"
                      value={l.status === 'active' ? 'closed' : 'active'}
                    />
                    <Button type="submit" size="sm" variant="ghost">
                      {l.status === 'active' ? 'Close' : 'Reopen'}
                      <span className="sr-only"> {l.code}</span>
                    </Button>
                  </form>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

/** A new location: two fields a row from a tablet up, one on a phone. */
function AddLocationForm({ sellerOrgId }: { sellerOrgId: string }) {
  return (
    <form
      action={addLocation}
      className="grid grid-cols-1 items-start gap-4 border-t border-border pt-4 sm:grid-cols-2"
    >
      <input type="hidden" name="sellerOrgId" value={sellerOrgId} />
      <Input
        label="Code"
        name="code"
        required
        placeholder="BLR-1"
        hint="The file’s location_code; fixed once added"
      />
      <Input label="Name" name="name" required placeholder="Hosur Road warehouse" />
      <Input label="Address" name="line1" required />
      <Input label="Address, second line" name="line2" />
      <Input
        label="City"
        name="city"
        required
        hint="Fixed once added: it is where the offers deliver"
      />
      <Input label="State" name="stateCode" required placeholder="KA" hint="Two letters" />
      <Input label="PIN code" name="pincode" required inputMode="numeric" pattern="[1-9][0-9]{5}" />
      <div className="sm:col-span-2">
        <Button type="submit">Add location</Button>
      </div>
    </form>
  );
}

export default async function OffersPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'commerce:read')) notFound();
  const query = await searchParams;
  const sellerOrgId = one(query.sellerOrgId)?.trim() ?? '';
  const chosen = ORG_ID.test(sellerOrgId);
  const api = coreApi(staff.token);
  const [options, offers, locations] = await Promise.all([
    sellerOptions(staff),
    api.GET('/admin/commerce/offers', {
      params: { query: chosen ? { sellerOrgId } : { lowStock: 'true' } },
    }),
    chosen
      ? api.GET('/admin/commerce/locations', { params: { query: { sellerOrgId } } })
      : Promise.resolve(null),
  ]);
  const rows: Offers = offers.data?.offers ?? [];
  const places = locations?.data?.locations ?? [];
  const canManage = can(staff, 'commerce:manage');
  const names = new Map((options ?? []).map((o) => [o.value, o.label]));
  const failure = offers.error ?? locations?.error;
  const chooser = <SellerChooser options={options} sellerOrgId={sellerOrgId} chosen={chosen} />;

  return (
    <Page>
      <OpsHead
        title="Seller offers and stock"
        lede="Each seller’s locations and its offers there: price, MRP, stock and lead days. The buy box picks among them by price, delivery, rating and stock."
      />
      <Flash
        notice={one(query.notice)}
        error={one(query.error) ?? (failure ? errorCode(failure) : undefined)}
      />
      {chosen ? (
        <Surface>{chooser}</Surface>
      ) : (
        <ListCard toolbar={chooser}>
          <LowStock offers={rows} names={names} />
        </ListCard>
      )}

      {chosen && (
        <>
          <Card
            id="locations"
            title="Locations"
            description="Where the seller’s stock is. A location delivers within its own city until shipping by PIN code arrives."
            className="scroll-mt-6"
          >
            <LocationTable places={places} sellerOrgId={sellerOrgId} canManage={canManage} />
            {canManage && <AddLocationForm sellerOrgId={sellerOrgId} />}
          </Card>

          <ListCard id="offers" title="Offers">
            <OfferTable offers={rows} />
          </ListCard>

          {canManage && (
            <Card
              title="Load offers from a file"
              description="Check the file first: every row is reported, and only valid rows are applied."
            >
              <OfferSync sellerOrgId={sellerOrgId} currentCsv={offersCsv(rows)} />
            </Card>
          )}
        </>
      )}
    </Page>
  );
}
