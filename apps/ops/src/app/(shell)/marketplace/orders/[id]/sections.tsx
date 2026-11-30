// The read-only parts of a marketplace order as Ops see it (marketplace-orders.md §4): lines with
// the freight and totals, the delivery, documents and references, the scheduled release, and a
// shipment with the carrier's tracking.
// In the admin's look (TF-UI-40): each part a card of the kit, tables in the admin's look.
import Link from 'next/link';
import { CODE, HINT, ROW_LINK, cn } from '../../../../../components/ds';
import { Badge, Card, EmptyState, TableScroll } from '../../../../../components/kit';
import { Facts, fileLink, TimelineCard } from '../../../../../components/order-parts';
import { Person } from '../../../../../components/person';
import {
  counterPickupText,
  DELIVERY_MODE,
  pickupCodeView,
  SAMPLE_REFUND_CLOSED,
  SAMPLE_REFUND_STATUS,
  shipmentStatus,
  trackingSteps,
  VEHICLE,
  type SellerOrder,
  type Shipment,
} from '../../../../../lib/marketplace';
import { gstRate, rupees } from '../../../../../lib/money';
import { calendarDay, ewayBillText, moment } from '../../../../../lib/orders';
import type { Names } from '../../../../../lib/people';
import { PickupCodeForms } from './forms';

/** Short items side by side, wrapping (photos). */
// i18n-ignore: class names
const INLINE_LIST = 'flex flex-wrap gap-x-3 gap-y-1';

/** Items one under the other (invoices, payouts). */
// i18n-ignore: class names
const PLAIN_LIST = 'flex flex-col gap-1';

/** A release's sums: each term on the left, its amount on the right, the net under a rule. */
// i18n-ignore: class names
const TOTALS = 'grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 text-sm';

// i18n-ignore: class names
const TOTAL_TERM = 'text-ink-muted';

// i18n-ignore: class names
const TOTAL_VALUE = 'text-ink text-end tabular-nums';

// i18n-ignore: class names
const TOTAL_NET = 'border-border text-ink border-t pt-2 font-semibold tabular-nums';

/**
 * A sample order's fees (samples.md S5, S6): each line's state, from waiting for the product's
 * order to refunded to source by Payments, with the order that converted it. {Brand} funds it.
 */
export function SampleFeesCard({ order }: { order: SellerOrder }) {
  if (!order.sample) return null;
  return (
    <Card
      title="Sample fees"
      description="Never returnable. Each fee is refunded to the customer’s payment, by the platform, once their order of the product (paid within 90 days of the sample’s delivery) is delivered."
      flush
    >
      {order.sampleRefunds.length === 0 ? (
        <EmptyState
          title="Not delivered yet"
          body="Each sample's 90 days start when the samples are delivered."
        />
      ) : (
        <TableScroll label="Sample fees">
          <table>
            <caption>Sample fees</caption>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">State</th>
                <th scope="col">Window ends</th>
                <th scope="col">Product order</th>
                <th scope="col" data-align="end">
                  Fee
                </th>
              </tr>
            </thead>
            <tbody>
              {order.sampleRefunds.map((r) => {
                const state = SAMPLE_REFUND_STATUS[r.status];
                return (
                  <tr key={r.lineNo}>
                    <td>{r.lineNo}</td>
                    <td>
                      <Badge tone={state.tone}>{state.label}</Badge>
                      {r.refundedAt ? (
                        <span className="text-ink-muted"> on {moment(r.refundedAt)}</span>
                      ) : null}
                      {r.closedReason ? (
                        <span className="text-ink-muted">
                          {' '}
                          · {SAMPLE_REFUND_CLOSED[r.closedReason]}
                        </span>
                      ) : null}
                    </td>
                    <td>{moment(r.windowEndsAt)}</td>
                    <td>
                      {r.productOrderId ? (
                        <Link href={`/marketplace/orders/${r.productOrderId}`} className={ROW_LINK}>
                          <code className={CODE}>{r.productOrderId}</code>
                        </Link>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td data-align="end">
                      {rupees(r.amountPaise)}
                      {r.refundPaise && r.refundPaise !== r.amountPaise ? (
                        <span className="text-ink-muted"> ({rupees(r.refundPaise)} back)</span>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableScroll>
      )}
    </Card>
  );
}

export function LinesCard({ order }: { order: SellerOrder }) {
  const { money } = order;
  // A promotion (promotions.md P2, P3): the platform paid part of the order; the seller's order,
  // invoice and hold stay at the full price.
  const promoted = money.promotionPaise !== '0';
  return (
    <Card
      title="Lines"
      description={`Frozen at checkout, GST ${money.interstate ? 'as IGST (another state)' : 'as CGST and SGST (same state)'}. Freight goes to the platform at release.`}
      flush
    >
      <TableScroll label="Order lines">
        <table>
          <caption>Order lines</caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Product</th>
              <th scope="col" data-align="end">
                Quantity
              </th>
              <th scope="col" data-align="end">
                Unit price
              </th>
              <th scope="col" data-align="end">
                GST
              </th>
              <th scope="col" data-align="end">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {order.lines.map((line) => (
              <tr key={line.lineNo}>
                <td>{line.lineNo}</td>
                <td>
                  {line.description} {line.sample ? <Badge tone="info">Sample</Badge> : null}
                  <br />
                  <span className={HINT}>
                    <code className="font-mono text-xs">{line.sku}</code> · HSN {line.hsn}
                  </span>
                </td>
                <td data-align="end">
                  {line.quantity} {line.unit}
                </td>
                <td data-align="end">{rupees(line.unitPricePaise)}</td>
                <td data-align="end">
                  {rupees(line.gstPaise)}
                  <br />
                  <span className="text-ink-muted">{gstRate(line.gstRateBps)}</span>
                </td>
                <td data-align="end">{rupees(line.totalPaise)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={5}>
                Goods
              </th>
              <td data-align="end">{rupees(money.goodsPaise)}</td>
            </tr>
            <tr>
              <th scope="row" colSpan={5}>
                Freight with GST at {gstRate(money.freightGstRateBps)}
              </th>
              <td data-align="end">
                {rupees(BigInt(money.freightPaise) + BigInt(money.freightGstPaise))}
              </td>
            </tr>
            {promoted ? (
              <>
                <tr>
                  <th scope="row" colSpan={5}>
                    Order total
                  </th>
                  <td data-align="end">
                    <strong>{rupees(money.totalPaise)}</strong>
                  </td>
                </tr>
                <tr>
                  <th scope="row" colSpan={5}>
                    Paid by the platform for a promotion
                  </th>
                  <td data-align="end">{rupees(money.promotionPaise)}</td>
                </tr>
                <tr>
                  <th scope="row" colSpan={5}>
                    Paid by the customer
                  </th>
                  <td data-align="end">
                    {rupees(BigInt(money.totalPaise) - BigInt(money.promotionPaise))}
                  </td>
                </tr>
              </>
            ) : (
              <tr>
                <th scope="row" colSpan={5}>
                  Paid
                </th>
                <td data-align="end">
                  <strong>{rupees(money.totalPaise)}</strong>
                </td>
              </tr>
            )}
          </tfoot>
        </table>
      </TableScroll>
    </Card>
  );
}

export function DeliveryCard({ order }: { order: SellerOrder }) {
  const site = order.site;
  const address = site
    ? [site.line1, site.line2, site.floor && `Floor ${site.floor}`, `${site.city} ${site.pincode}`]
        .filter(Boolean)
        .join(', ')
    : `${order.city} ${order.pincode}`;
  return (
    <Card title="Delivery">
      <Facts
        rows={[
          ['Delivered', DELIVERY_MODE[order.deliveryMode]],
          [
            'From',
            order.location ? `${order.location.name} (${order.location.code})` : 'City-wide offer',
          ],
          ['To', order.deliveryMode === 'pickup' ? 'The buyer collects it' : address],
          ...(order.counterPickup
            ? [
                ['Pickup at the counter', counterPickupText(order.counterPickup, order.status)] as [
                  string,
                  string,
                ],
              ]
            : []),
          ['Contact', site ? `${site.contactName}, ${site.contactPhone}` : null],
          ['Customer’s note', order.siteNote],
          ['Accept by', order.acceptBy ? moment(order.acceptBy) : null],
          ['Promised', order.promisedDate ? calendarDay(order.promisedDate) : null],
          ['Received by', order.receivedBy],
          [
            'Customer confirmed receipt',
            order.acknowledgedAt ? moment(order.acknowledgedAt) : null,
          ],
          ['Claims until', order.claimBy ? moment(order.claimBy) : null],
          ['Returns until', order.returnBy ? moment(order.returnBy) : null],
          [
            'Proof photos',
            order.proofPhotoIds.length > 0 ? (
              <ul className={INLINE_LIST}>
                {order.proofPhotoIds.map((id, i) => (
                  <li key={id}>{fileLink(id, `Photo ${i + 1}`)}</li>
                ))}
              </ul>
            ) : null,
          ],
        ]}
      />
    </Card>
  );
}

export function DocumentsCard({
  order,
  canNetwork,
  names,
}: {
  order: SellerOrder;
  canNetwork: boolean;
  /** The customer by name. */
  names: Names;
}) {
  return (
    <Card title="Documents and references">
      <Facts
        rows={[
          [
            'Seller',
            <>
              {canNetwork ? (
                <Link href={`/queues/network/${order.seller.orgId}`} className={ROW_LINK}>
                  {order.seller.name}
                </Link>
              ) : (
                order.seller.name
              )}{' '}
              · <code className={CODE}>{order.seller.orgId}</code>
            </>,
          ],
          ['Customer', <Person key="c" id={order.customerId} names={names} role="Customer" />],
          [
            'Checkout',
            <code key="k" className={CODE}>
              {order.checkoutId}
            </code>,
          ],
          [
            'Invoices',
            order.invoices.length > 0 ? (
              <ul className={PLAIN_LIST}>
                {order.invoices.map((inv) => (
                  <li key={inv.id}>
                    {inv.number} ({inv.kind.replaceAll('_', ' ')}) · {rupees(inv.totalPaise)} ·{' '}
                    {moment(inv.issuedAt)}
                  </li>
                ))}
              </ul>
            ) : (
              'None yet'
            ),
          ],
          [
            'Credit note',
            order.creditNoteId ? <code className={CODE}>{order.creditNoteId}</code> : null,
          ],
          ['E-way bill', ewayBillText(order)],
          [
            'Payment hold',
            <code key="h" className={CODE}>
              {order.holdId}
            </code>,
          ],
        ]}
      />
    </Card>
  );
}

export function ReleaseCard({ order }: { order: SellerOrder }) {
  const release = order.release;
  if (!release) return null;
  const tcs =
    BigInt(release.tcsCgstPaise) + BigInt(release.tcsSgstPaise) + BigInt(release.tcsIgstPaise);
  const estimate = order.releaseState !== 'released';
  return (
    <Card
      title={estimate ? 'Release (estimate)' : 'Released'}
      description={
        estimate
          ? `To the seller ${order.releaseAt ? `on ${moment(order.releaseAt)}` : 'after the return window'}, unless a claim or return.`
          : 'As Payments released it.'
      }
    >
      <dl className={TOTALS}>
        <dt className={TOTAL_TERM}>Supply</dt>
        <dd className={TOTAL_VALUE}>{rupees(release.supplyPaise)}</dd>
        <dt className={TOTAL_TERM}>Commission and its GST</dt>
        <dd className={TOTAL_VALUE}>
          −{rupees(BigInt(release.commissionPaise) + BigInt(release.commissionGstPaise))}
        </dd>
        <dt className={TOTAL_TERM}>Platform fee (freight) and its GST</dt>
        <dd className={TOTAL_VALUE}>
          −{rupees(BigInt(release.platformFeePaise) + BigInt(release.platformFeeGstPaise))}
        </dd>
        <dt className={TOTAL_TERM}>
          TDS{release.tdsExemptReason ? ': exempt, within the yearly exemption' : ''}
        </dt>
        <dd className={TOTAL_VALUE}>−{rupees(release.tdsPaise)}</dd>
        <dt className={TOTAL_TERM}>TCS</dt>
        <dd className={TOTAL_VALUE}>−{rupees(tcs)}</dd>
        <dt className={cn(TOTAL_NET, 'text-start')}>Reaches the seller</dt>
        <dd className={cn(TOTAL_NET, 'text-end')}>{rupees(release.netPaise)}</dd>
      </dl>
      {order.payouts.length > 0 && (
        <ul className={cn(PLAIN_LIST, 'text-sm')}>
          {order.payouts.map((p) => (
            <li key={p.id}>
              Payout <code className={CODE}>{p.id}</code>: {rupees(p.amountPaise)},{' '}
              {p.status.replaceAll('_', ' ')}
              {p.settledAt ? `, settled ${moment(p.settledAt)}` : ''}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

type ShipmentSummary = NonNullable<SellerOrder['shipment']>;

/**
 * A shipment as the order carries it, and its tracking from Logistics for staff who read it
 * (`detail` undefined); null when that read failed.
 */
export function ShipmentCard({
  title,
  summary,
  detail,
  orderId,
  canPickup = false,
}: {
  title: string;
  summary: ShipmentSummary;
  detail: Shipment | null | undefined;
  orderId?: string;
  /** Staff who manage logistics may enter a pickup code a seller reads out (pickup-otp.md Q2). */
  canPickup?: boolean;
}) {
  const status = shipmentStatus(detail?.status ?? summary.status);
  const pickup = detail ? pickupCodeView(detail.pickupCode, new Date()) : null;
  return (
    <>
      <Card title={title}>
        <Facts
          rows={[
            [
              'State',
              <Badge key="s" tone={status.tone}>
                {status.label}
              </Badge>,
            ],
            [
              'Carrier',
              detail
                ? `${detail.provider}${summary.awb ? `, AWB ${summary.awb}` : ''}`
                : summary.awb,
            ],
            ['Pickup day', calendarDay(summary.pickupDate)],
            ['Vehicle', summary.vehicleClass ? VEHICLE[summary.vehicleClass] : null],
            [
              'Pickup code',
              pickup ? (
                <Badge key="p" tone={pickup.tone}>
                  {pickup.text}
                </Badge>
              ) : null,
            ],
            ['Promised', calendarDay(summary.promisedDate)],
            ['Delivered', summary.deliveredAt ? moment(summary.deliveredAt) : null],
            ['Proof', summary.proof === 'otp' ? 'OTP' : summary.proof === 'photo' ? 'Photo' : null],
            ['Carrier’s note', detail?.failureNote ?? null],
            [
              'Shipment',
              <code key="i" className={CODE}>
                {summary.id}
              </code>,
            ],
          ]}
        />
        {detail === undefined && (
          <p className={HINT}>The carrier’s tracking shows to staff who read logistics.</p>
        )}
        {detail === null && <p className={HINT}>The carrier’s tracking did not load.</p>}
        {pickup && canPickup && orderId && (
          <PickupCodeForms
            orderId={orderId}
            shipmentId={summary.id}
            canEnter={pickup.canEnter}
            canRenew={pickup.canRenew}
          />
        )}
      </Card>
      {detail && detail.timeline.length > 0 && (
        <TimelineCard title={`${title}: tracking`} steps={trackingSteps(detail.timeline)} />
      )}
    </>
  );
}
