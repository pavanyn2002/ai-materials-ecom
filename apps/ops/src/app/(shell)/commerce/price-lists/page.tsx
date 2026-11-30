// Seller price lists (materials-orders.md §5): an anchor seller's prices per city, and for
// commerce managers one item added or changed at a time, or many from a CSV.
// In the admin's look (TF-UI-40): the seller and city chooser in the list card's toolbar, the
// one-item form and the upload side by side in admin cards on a wide screen.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, HINT, ListCard, OpsHead, Page, ROW_LINK } from '../../../../components/ds';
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
import { rupees, rupeesInput } from '../../../../lib/money';
import { moment } from '../../../../lib/orders';
import { ORG_ID, PRICE_UNITS, priceCsv, VARIANT_ID } from '../../../../lib/price-list';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { sellerOptions as sellers } from '../seller-options';
import { savePriceItem } from './actions';
import { CsvUpload } from './csv-upload';

export const metadata: Metadata = { title: 'Seller price lists' };

const PAGE = '/commerce/price-lists';

type PriceItems =
  CoreApiPaths['/admin/commerce/price-list']['get']['responses'][200]['content']['application/json']['items'];
type PriceItem = PriceItems[number];

/** The seller's picker (or their organisation id) and the city, as a GET form. */
function Chooser({
  options,
  sellerOrgId,
  city,
}: {
  options: SelectOption[] | null;
  sellerOrgId: string;
  city: string;
}) {
  return (
    <form
      method="get"
      aria-label="Choose a seller and city"
      className="flex w-full flex-wrap items-start gap-3"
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
      <Input
        label="City"
        name="city"
        defaultValue={city}
        placeholder="Bengaluru"
        hint="Leave empty to see every city"
        fieldClassName="w-full sm:w-56"
      />
      {/* Level with the fields, under their labels, from a tablet up. */}
      <Button type="submit" className="sm:mt-6.5">
        Show list
      </Button>
    </form>
  );
}

function PriceTable({
  items,
  name,
  sellerOrgId,
  canManage,
}: {
  items: PriceItems;
  name: string;
  sellerOrgId: string;
  canManage: boolean;
}) {
  return (
    <TableScroll label={`Price list of ${name}: ${items.length} items`}>
      <table>
        <caption>
          Price list of {name}: {items.length} items
        </caption>
        <thead>
          <tr>
            <th scope="col">Variant</th>
            <th scope="col">City</th>
            <th scope="col" data-align="end">
              Price per unit
            </th>
            <th scope="col">Unit</th>
            <th scope="col" data-align="end">
              Minimum
            </th>
            <th scope="col">Status</th>
            <th scope="col">Updated</th>
            {canManage && (
              <th scope="col">
                <span className="sr-only">Change</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td>
                <code className={CODE}>{item.variantId}</code>
              </td>
              <td>{item.city}</td>
              <td data-align="end">{rupees(item.pricePaise)}</td>
              <td>{item.unit}</td>
              <td data-align="end">{item.minQuantity}</td>
              <td>
                <Badge tone={item.status === 'active' ? 'success' : 'neutral'}>
                  {item.status === 'active' ? 'Active' : 'Withdrawn'}
                </Badge>
              </td>
              <td>{moment(item.updatedAt)}</td>
              {canManage && (
                <td>
                  <Link
                    href={`${withQuery(PAGE, { sellerOrgId, city: item.city, edit: item.variantId })}#one-item`}
                    className={ROW_LINK}
                  >
                    Change
                    <span className="sr-only">
                      {' '}
                      {item.variantId} in {item.city}
                    </span>
                  </Link>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

/** One variant's price in the chosen city: a new one, or the one the list's "Change" opened. */
function OneItemForm({
  sellerOrgId,
  city,
  editing,
}: {
  sellerOrgId: string;
  city: string;
  editing: PriceItem | undefined;
}) {
  return (
    <Card
      title={editing ? 'Change one item' : 'Add or change one item'}
      description={`For ${city}. Saving an existing variant replaces its price.`}
    >
      <form
        id="one-item"
        action={savePriceItem}
        className="flex min-w-0 scroll-mt-6 flex-col gap-4"
        key={editing?.id ?? 'new'}
      >
        <input type="hidden" name="sellerOrgId" value={sellerOrgId} />
        <input type="hidden" name="city" value={city} />
        <Input
          label="Variant id"
          name="variantId"
          defaultValue={editing?.variantId}
          placeholder="var_…"
          required
          pattern="var_[0-9A-HJKMNP-TV-Z]{26}"
          hint="The catalogue variant id, not the SKU"
        />
        <Input
          label="Price per unit, rupees excluding GST"
          name="price"
          defaultValue={editing ? rupeesInput(editing.pricePaise) : undefined}
          inputMode="decimal"
          required
          placeholder="450.00"
        />
        <Select
          label="Unit (GST unit code)"
          name="unit"
          defaultValue={editing?.unit ?? 'NOS'}
          options={PRICE_UNITS.map((u) => ({ value: u, label: u }))}
        />
        <Input
          label="Minimum quantity"
          name="minQuantity"
          type="number"
          min={1}
          max={100000}
          step={1}
          defaultValue={String(editing?.minQuantity ?? 1)}
        />
        <Select
          label="Status"
          name="status"
          defaultValue={editing?.status ?? 'active'}
          options={[
            { value: 'active', label: 'Active: can be ordered' },
            { value: 'withdrawn', label: 'Withdrawn: not offered' },
          ]}
        />
        <div>
          <Button type="submit">Save price</Button>
        </div>
      </form>
    </Card>
  );
}

export default async function PriceListsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'commerce:read')) notFound();
  const query = await searchParams;
  const sellerOrgId = one(query.sellerOrgId)?.trim() ?? '';
  const city = one(query.city)?.trim() ?? '';
  const edit = one(query.edit) ?? '';
  const chosen = ORG_ID.test(sellerOrgId);
  const [options, list] = await Promise.all([
    sellers(staff),
    chosen
      ? coreApi(staff.token).GET('/admin/commerce/price-list', {
          params: { query: { sellerOrgId, ...(city.length >= 2 ? { city } : {}) } },
        })
      : Promise.resolve(null),
  ]);
  const items = list?.data?.items ?? [];
  const canManage = can(staff, 'commerce:manage');
  const placeChosen = chosen && city.length >= 2;
  const editing = VARIANT_ID.test(edit) ? items.find((i) => i.variantId === edit) : undefined;
  const sellerName = options?.find((o) => o.value === sellerOrgId)?.label;

  return (
    <Page>
      <OpsHead
        title="Seller price lists"
        lede="Anchor sellers’ prices per city, per unit excluding GST, delivery to site included. Placed orders keep the prices they were placed at."
      />
      <Flash
        notice={one(query.notice)}
        error={one(query.error) ?? (list?.error ? errorCode(list.error) : undefined)}
      />
      <ListCard toolbar={<Chooser options={options} sellerOrgId={sellerOrgId} city={city} />}>
        {!chosen ? (
          <EmptyState
            title="Choose a seller"
            body="Pick an anchor seller to see and load its prices."
          />
        ) : items.length === 0 ? (
          <EmptyState
            title="No prices yet"
            body={
              placeChosen
                ? `Nothing priced in ${city}. Add items below.`
                : 'Nothing priced for this seller yet.'
            }
          />
        ) : (
          <PriceTable
            items={items}
            name={sellerName ?? sellerOrgId}
            sellerOrgId={sellerOrgId}
            canManage={canManage}
          />
        )}
      </ListCard>

      {chosen && canManage && !placeChosen && (
        <p className={HINT}>Enter a city above to add or change this seller’s prices there.</p>
      )}
      {placeChosen && canManage && (
        <div className="grid min-w-0 grid-cols-1 items-start gap-6 xl:grid-cols-2">
          <OneItemForm sellerOrgId={sellerOrgId} city={city} editing={editing} />
          <Card
            title="Upload many"
            description={`Paste or read a CSV for ${city}; every line is checked before anything is sent.`}
          >
            <CsvUpload
              sellerOrgId={sellerOrgId}
              city={city}
              currentCsv={priceCsv(
                items.filter((i) => i.city.toLowerCase() === city.toLowerCase()),
              )}
            />
          </Card>
        </div>
      )}
    </Page>
  );
}
