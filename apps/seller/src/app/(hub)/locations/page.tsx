// Pickup addresses (seller-hub.md §4.2): the warehouses and shops the seller ships from, each with
// the code its file rows name and the city its offers deliver in (offers.md Q2). In the app's look
// (TF-UI-40): the head with its figure, the addresses in a white list card (a row's changes open
// in place), then the form that adds one.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Badge,
  CELL_FORM,
  CELL_MAIN,
  CELL_SUB,
  CODE,
  Done,
  EmptyState,
  FIELD,
  FIELD_ROW,
  FORM,
  Figures,
  HINT,
  HUB_CONTROL,
  HubHead,
  ListCard,
  Muted,
  NotDone,
  Page,
  Panel,
  SUMMARY_CTA,
  Surface,
  TABLE,
  TEXT_LINK,
  TableBox,
  cn,
  hubCta,
} from '../../../components/ds';
import { CheckIcon, ClockIcon } from '../../../components/icons';
import { locations, network, offers } from '../../../lib/api';
import { count } from '../../../lib/format';
import { errorText, noticeText } from '../../../lib/messages';
import { requireSeller } from '../../../lib/session';
import type { LocationView } from '../../../lib/types';
import { addLocation, changeLocation, setLocationStatus } from './actions';

export const metadata: Metadata = { title: 'Pickup addresses' };

type Search = Promise<Record<string, string | undefined>>;

/** Who hands goods to the carrier, and their number: blank, or the place's saved contact. */
function ContactFields({ place }: { place?: LocationView }) {
  return (
    <div className={FIELD_ROW}>
      <label className={FIELD}>
        <span>Who hands goods to the carrier</span>
        <input
          name="contactName"
          maxLength={100}
          defaultValue={place?.pickupContact?.name ?? ''}
          className={HUB_CONTROL}
        />
      </label>
      <label className={FIELD}>
        <span>Their mobile number</span>
        <input
          name="contactPhone"
          type="tel"
          inputMode="tel"
          maxLength={14}
          defaultValue={place?.pickupContact?.phone ?? ''}
          className={HUB_CONTROL}
        />
      </label>
    </div>
  );
}

/** An owner's changes to one address: close or reopen it, or rename or move it in its city. */
function ChangeCell({ place }: { place: LocationView }) {
  const open = place.status === 'active';
  return (
    <td className={TABLE.td}>
      <form action={setLocationStatus}>
        <input type="hidden" name="locationId" value={place.id} />
        <input type="hidden" name="status" value={open ? 'closed' : 'active'} />
        <button type="submit" className={cn(hubCta('outline', 'sm'), 'whitespace-nowrap')}>
          {open ? `Close ${place.code}` : `Reopen ${place.code}`}
        </button>
      </form>
      <details className="mt-2">
        <summary className={cn(SUMMARY_CTA, 'whitespace-nowrap')}>
          Rename or move within {place.city}
        </summary>
        <form action={changeLocation} className={CELL_FORM}>
          <input type="hidden" name="locationId" value={place.id} />
          <label className={FIELD}>
            <span>Name</span>
            <input
              name="name"
              defaultValue={place.name}
              required
              maxLength={100}
              className={HUB_CONTROL}
            />
          </label>
          <label className={FIELD}>
            <span>Building and street</span>
            <input
              name="line1"
              defaultValue={place.line1}
              required
              maxLength={200}
              className={HUB_CONTROL}
            />
          </label>
          <label className={FIELD}>
            <span>Area (optional)</span>
            <input
              name="line2"
              defaultValue={place.line2 ?? ''}
              maxLength={200}
              className={HUB_CONTROL}
            />
          </label>
          <label className={FIELD}>
            <span>PIN code</span>
            <input
              name="pincode"
              defaultValue={place.pincode}
              required
              inputMode="numeric"
              maxLength={6}
              className={HUB_CONTROL}
            />
          </label>
          <ContactFields place={place} />
          <button type="submit" className={cn(hubCta('brand', 'sm'), 'self-start')}>
            Save {place.code}
          </button>
        </form>
      </details>
    </td>
  );
}

function Places({
  places,
  offersAt,
  owner,
}: {
  places: readonly LocationView[];
  offersAt: (id: string) => number;
  owner: boolean;
}) {
  return (
    <ListCard>
      <TableBox label="Pickup addresses">
        <table className={TABLE.table}>
          <caption className={TABLE.caption}>Pickup addresses</caption>
          <thead>
            <tr>
              <th scope="col" className={TABLE.th}>
                Code
              </th>
              <th scope="col" className={TABLE.th}>
                Address
              </th>
              <th scope="col" className={TABLE.th}>
                State
              </th>
              <th scope="col" className={cn(TABLE.th, 'text-right')}>
                Offers
              </th>
              {owner ? (
                <th scope="col" className={TABLE.th}>
                  Change
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {places.map((place) => (
              <tr key={place.id}>
                <td className={TABLE.td}>
                  <code className={cn(CODE, 'block w-fit')}>{place.code}</code>
                  <span className={CELL_SUB}>{place.name}</span>
                </td>
                <td className={cn(TABLE.td, 'min-w-56')}>
                  <span className={CELL_MAIN}>{place.line1}</span>
                  <span className={CELL_SUB}>
                    {[place.line2, `${place.city}, ${place.stateCode} ${place.pincode}`]
                      .filter(Boolean)
                      .join(', ')}
                  </span>
                  <span className={CELL_SUB}>
                    {place.pickupContact
                      ? `Pickup: ${place.pickupContact.name}, ${place.pickupContact.phone}`
                      : 'No pickup contact: buyers cannot order from here yet'}
                  </span>
                </td>
                <td className={TABLE.td}>
                  <Badge tone={place.status === 'active' ? 'success' : 'neutral'}>
                    {place.status === 'active' ? <CheckIcon /> : <ClockIcon />}
                    {place.status === 'active' ? 'Open' : 'Closed'}
                  </Badge>
                </td>
                <td className={cn(TABLE.td, TABLE.num)}>{count(offersAt(place.id))}</td>
                {owner ? <ChangeCell place={place} /> : null}
              </tr>
            ))}
          </tbody>
        </table>
      </TableBox>
    </ListCard>
  );
}

function AddPlace() {
  return (
    <Panel id="add" title="Add a pickup address">
      <form action={addLocation} className={FORM}>
        <div className={FIELD_ROW}>
          <label className={FIELD}>
            <span>Code</span>
            <input
              name="code"
              required
              maxLength={20}
              pattern="[A-Za-z0-9][A-Za-z0-9\-]{0,19}"
              placeholder="BLR-1"
              autoCapitalize="characters"
              className={HUB_CONTROL}
            />
            <small className={HINT}>Your upload rows name it; it cannot change later.</small>
          </label>
          <label className={FIELD}>
            <span>Name</span>
            <input
              name="name"
              required
              maxLength={100}
              placeholder="Hosur Road warehouse"
              className={HUB_CONTROL}
            />
          </label>
        </div>
        <label className={FIELD}>
          <span>Building and street</span>
          <input name="line1" required maxLength={200} className={HUB_CONTROL} />
        </label>
        <label className={FIELD}>
          <span>Area (optional)</span>
          <input name="line2" maxLength={200} className={HUB_CONTROL} />
        </label>
        <div className={FIELD_ROW}>
          <label className={FIELD}>
            <span>City</span>
            <input name="city" required maxLength={100} className={HUB_CONTROL} />
            <small className={HINT}>Fixed: a new city is a new address.</small>
          </label>
          <label className={FIELD}>
            <span>State code</span>
            <input
              name="stateCode"
              required
              maxLength={2}
              placeholder="KA"
              autoCapitalize="characters"
              className={HUB_CONTROL}
            />
          </label>
          <label className={FIELD}>
            <span>PIN code</span>
            <input
              name="pincode"
              required
              inputMode="numeric"
              maxLength={6}
              className={HUB_CONTROL}
            />
          </label>
        </div>
        <ContactFields />
        <Muted>
          The carrier calls this person to collect an order. Buyers cannot order from an address
          without one.
        </Muted>
        <div>
          <button type="submit" className={hubCta('brand')}>
            Add the address
          </button>
        </div>
      </form>
    </Panel>
  );
}

export default async function LocationsPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const seller = await requireSeller('/locations');
  const [view, places, listed] = await Promise.all([
    network(seller),
    locations(seller),
    offers(seller),
  ]);
  const offersAt = (id: string) => listed.filter((o) => o.locationId === id).length;
  const owner = seller.isOwner;

  return (
    <Page>
      <HubHead
        title="Pickup addresses"
        lede="Where you ship from. Each has a short code your upload rows name; its city is where its offers deliver until courier coverage arrives."
      />
      <Done text={noticeText(params.notice)} />
      <NotDone text={errorText(params.error)} />
      <Figures
        label="Your pickup addresses"
        items={[
          {
            key: 'open',
            label: 'Open',
            value: count(places.filter((p) => p.status === 'active').length),
          },
        ]}
      />

      {!view ? (
        <Surface>
          <p className="text-sm leading-relaxed text-ink">
            Save your{' '}
            <Link href="/onboarding#business" className={TEXT_LINK}>
              business details
            </Link>{' '}
            first; then add where you ship from.
          </p>
        </Surface>
      ) : places.length === 0 ? (
        <EmptyState title="No pickup address yet">
          Add the warehouse or shop your goods leave from.
        </EmptyState>
      ) : (
        <Places places={places} offersAt={offersAt} owner={owner} />
      )}

      {owner && view ? <AddPlace /> : null}
    </Page>
  );
}
