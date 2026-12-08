// One shipment (docs/design/logistics.md §2 to §4; ops-logistics-finance.md, FS-04): its state,
// reference, carrier and promise, its freight as quoted (L1), its e-way bill (L3), both addresses,
// its parcels, its proof of delivery (L6) and the carrier's tracking; and, for staff who manage
// logistics, the steps its state allows: book (a dialog), cancel before pickup (a dialog that says
// what happens), ask the carrier now. Another city's shipment is not found.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, HINT, OpsHead, Page, RECORD_COLUMN, ROW_LINK } from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, Button, Card, TableScroll } from '../../../../../components/kit';
import { NameOrId } from '../../../../../components/person';
import { Facts, TimelineCard } from '../../../../../components/order-parts';
import { DialogLink } from '../../../../../components/route-dialog';
import {
  BOOK_DIALOG,
  BookDialog,
  CANCEL_DIALOG,
  CancelDialog,
} from '../../../../../components/shipments';
import { dialogHref, openDialog } from '../../../../../lib/dialog';
import {
  kilograms,
  REFERENCE_KIND,
  referenceHref,
  SHIPMENT_ID,
  SHIPMENTS,
  shipmentActions,
  shipmentHref,
  sizeMm,
} from '../../../../../lib/logistics';
import {
  SHIPMENT_STATUS,
  trackingSteps,
  VEHICLE,
  type Shipment,
} from '../../../../../lib/marketplace';
import { gstRate, rupees } from '../../../../../lib/money';
import { calendarDay, moment } from '../../../../../lib/orders';
import { partyNames } from '../../../../../lib/party-names';
import { can, coreApi, requireStaff } from '../../../../../lib/server';
import { bookShipment, cancelShipment, pollShipment } from '../actions';

export const metadata: Metadata = { title: 'Shipment' };

function AddressCard({
  title,
  address,
}: {
  title: string;
  address: Shipment['delivery'] | Shipment['pickup'];
}) {
  const extra = 'floor' in address ? address : null;
  return (
    <Card title={title}>
      <Facts
        rows={[
          ['Name', address.name],
          ['Address', [address.line1, address.line2, address.city].filter(Boolean).join(', ')],
          ['State and PIN', `${address.state} ${address.pincode}`],
          ['Contact', `${address.contactName}, ${address.contactPhone}`],
          ...(extra
            ? ([
                ['Floor', extra.floor],
                ['Note', extra.note],
              ] as [string, string | null][])
            : []),
        ]}
      />
    </Card>
  );
}

function Parcels({ parcels }: { parcels: Shipment['parcels'] }) {
  return (
    <TableScroll label={`Parcels: ${parcels.length}`}>
      <table>
        <caption>Parcels: {parcels.length}</caption>
        <thead>
          <tr>
            <th scope="col">Variant</th>
            <th scope="col" data-align="end">
              Parcels
            </th>
            <th scope="col">Each</th>
            <th scope="col">From</th>
          </tr>
        </thead>
        <tbody>
          {parcels.map((p) => (
            <tr key={p.variantId}>
              <td>
                <code className={CODE}>{p.variantId}</code>
              </td>
              <td data-align="end">{p.count}</td>
              <td>
                {kilograms(p.weightGrams)}, {sizeMm(p)}
              </td>
              <td>{p.source === 'variant' ? 'The variant' : 'Its category’s default'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

export default async function ShipmentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'logistics:read')) notFound();
  const { id } = await params;
  if (!SHIPMENT_ID.test(id)) notFound();
  const query = await searchParams;
  // Businesses by legal name where the viewer may read the network (FI-15); the read never
  // rejects, and the ids show instead.
  const [res, parties] = await Promise.all([
    coreApi(staff.token).GET('/admin/logistics/shipments/{id}', {
      params: { path: { id } },
    }),
    partyNames(staff),
  ]);
  if (res.response.status === 404) notFound();
  if (!res.data) throw new Error(`shipment: HTTP ${res.response.status}`);
  const s = res.data;
  const status = SHIPMENT_STATUS[s.status];
  const steps = can(staff, 'logistics:manage') ? shipmentActions(s.status) : [];
  const path = shipmentHref(s.id);
  const open = openDialog(query);
  const closeHref = dialogHref(path, query);
  const refHref = referenceHref(s.referenceKind, s.referenceId);
  return (
    <Page>
      <OpsHead
        back={{ href: SHIPMENTS, label: 'Shipments' }}
        title={
          <>
            Shipment <code className="font-mono">{s.id}</code>
          </>
        }
        eyebrow={<Badge tone={status.tone}>{status.label}</Badge>}
        meta={
          <>
            {s.pickupPincode} to {s.deliveryPincode} · promised {calendarDay(s.promisedDate)}
          </>
        }
        actions={
          steps.length > 0 ? (
            <>
              {steps.includes('book') ? (
                <DialogLink href={dialogHref(path, query, BOOK_DIALOG)} dialog={BOOK_DIALOG}>
                  Book the pickup
                </DialogLink>
              ) : null}
              {steps.includes('poll') ? (
                <form action={pollShipment}>
                  <input type="hidden" name="shipmentId" value={s.id} />
                  <Button type="submit" variant="secondary">
                    Ask the carrier now
                  </Button>
                </form>
              ) : null}
              {steps.includes('cancel') ? (
                <DialogLink
                  href={dialogHref(path, query, CANCEL_DIALOG)}
                  dialog={CANCEL_DIALOG}
                  tone="outline"
                >
                  Cancel
                </DialogLink>
              ) : null}
            </>
          ) : undefined
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <div className={RECORD_COLUMN}>
        <Card title="The shipment">
          <Facts
            rows={[
              [
                'For',
                <span key="r">
                  {REFERENCE_KIND[s.referenceKind]}{' '}
                  {refHref ? (
                    <Link href={refHref} className={ROW_LINK}>
                      <code className={CODE}>{s.referenceId}</code>
                    </Link>
                  ) : (
                    <code className={CODE}>{s.referenceId}</code>
                  )}
                </span>,
              ],
              ['Seller', <NameOrId key="o" id={s.sellerOrgId} name={parties.get(s.sellerOrgId)} />],
              ['Carrier', `${s.provider}${s.awb ? `, AWB ${s.awb}` : ''}`],
              ['Vehicle', s.vehicleClass ? VEHICLE[s.vehicleClass] : null],
              ['Ready', `${calendarDay(s.readyDate)} (${s.leadDays} lead days)`],
              ['Pickup day', calendarDay(s.pickupDate)],
              ['Promised', `${calendarDay(s.promisedDate)} (${s.transitDays} days in transit)`],
              [
                'Weight',
                `${kilograms(s.weightGrams)}; billed ${kilograms(s.chargeableWeightGrams)}`,
              ],
              ['Consignment value', rupees(s.declaredValuePaise)],
              [
                'E-way bill',
                s.ewayBillNumber
                  ? `${s.ewayBillNumber}${s.ewayBillValidUntil ? `, valid until ${moment(s.ewayBillValidUntil)}` : ''}`
                  : null,
              ],
              ['Booked', s.bookedAt ? moment(s.bookedAt) : null],
              ['Picked up', s.pickedUpAt ? moment(s.pickedUpAt) : null],
              ['Delivered', s.deliveredAt ? moment(s.deliveredAt) : null],
              ['Returned', s.returnedAt ? moment(s.returnedAt) : null],
              [
                'Cancelled',
                s.cancelledAt ? `${moment(s.cancelledAt)}: ${s.cancelReason ?? ''}` : null,
              ],
              ['Carrier’s note', s.failureNote],
            ]}
          />
        </Card>
        <Card title="Freight, as quoted">
          <Facts
            rows={[
              ['Carrier’s rate', rupees(s.freight.carrierRatePaise)],
              ['Margin', gstRate(s.freight.marginBps)],
              ['Freight', rupees(s.freight.freightPaise)],
              [`GST at ${gstRate(s.freight.gstRateBps)}`, rupees(s.freight.gstPaise)],
              ['Total', rupees(s.freight.totalPaise)],
            ]}
          />
          <p className={HINT}>Fixed when quoted; nothing changes it afterwards.</p>
        </Card>
        {s.proof ? (
          <Card title="Proof of delivery">
            <Facts
              rows={[
                ['How', s.proof.method === 'otp' ? 'The receiver’s OTP' : 'A photo'],
                ['Received by', s.proof.receivedBy],
                ['OTP checked', s.proof.otpVerified ? 'Yes' : 'No'],
                [
                  'Photos',
                  s.proof.photos.length === 0
                    ? null
                    : s.proof.photos.map((p, i) =>
                        p.url ? (
                          <a key={p.id} href={p.url} className={ROW_LINK} rel="noreferrer">
                            Photo {i + 1}{' '}
                          </a>
                        ) : (
                          <span key={p.id}>Photo {i + 1} (not ready) </span>
                        ),
                      ),
                ],
              ]}
            />
          </Card>
        ) : null}
        <AddressCard title="Pickup" address={s.pickup} />
        <AddressCard title="Delivery" address={s.delivery} />
        <Card title="Parcels">
          <Parcels parcels={s.parcels} />
        </Card>
        {s.timeline.length > 0 ? (
          <TimelineCard title="Tracking" steps={trackingSteps(s.timeline)} />
        ) : (
          <p className={HINT}>No word from the carrier yet.</p>
        )}
      </div>
      {open === BOOK_DIALOG && steps.includes('book') && (
        <BookDialog shipment={s} action={bookShipment} closeHref={closeHref} />
      )}
      {open === CANCEL_DIALOG && steps.includes('cancel') && (
        <CancelDialog shipment={s} action={cancelShipment} closeHref={closeHref} />
      )}
    </Page>
  );
}
