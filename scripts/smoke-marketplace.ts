// Marketplace orders on the running stack (R1-13, docs/design/marketplace-orders.md §10), called
// from scripts/smoke.ts after the materials step: the plan's verify. A second seller signs up by
// OTP and is onboarded by Ops as the anchor seller was; both sell in the smoke category (Ops
// approve it, seller-hub.md S2) from a Bengaluru location with a pickup contact. The category's
// commission (Q9) prices the second seller's release; the anchor seller keeps its own rate. The
// customer fills the cart with one offer of each, checks out to their site with a contact and a
// floor, and pays once through the mock aggregator: one intent, a held share per seller. Each
// seller accepts (the pickups booked on the mock carrier); the carrier's signed webhooks dispatch
// and deliver both. The customer returns one box with a photo; its pickup reaches the seller, the
// refund goes to source and the seller's credit note follows. The other seller's release was
// scheduled for its own window; the run releases it now with the very breakdown core-api
// scheduled, as Payments' auto-release job would, and checks the freight invoice. Last,
// yesterday's reconciliation run: the books balance and no break names either hold. The 7-day
// timing, the lapse and the SLA run in core-api's tests (commerce-marketplace*.test.ts), which
// control the clock. Run with Materials (editions.md §7), after `anchorSeller` or `smokeMaterials`.
import { createHmac, randomUUID } from 'node:crypto';
import type { createCoreApiClient } from '../packages/contracts/src/clients/core-api/index';
import type { createPaymentsClient } from '../packages/contracts/src/clients/payments/index';
import { check, eventually, step } from './smoke-kit';
import { approveCategory, catalogue, onboardSeller, type SellerDetails } from './smoke-materials';

type CoreApi = ReturnType<typeof createCoreApiClient>;
type Payments = ReturnType<typeof createPaymentsClient>;

export interface MarketplaceSmoke {
  /** The customer with a saved site, and the address of it. */
  asCustomer: CoreApi;
  customerEmail: string;
  siteAddressId: string;
  /** Staff with Ops, catalogue, pricing, logistics and commerce permissions. */
  ops: CoreApi;
  /** The anchor seller's owner, onboarded by the materials step. */
  seller: CoreApi;
  sellerOrgId: string;
  /** A new user signed in by OTP who opens a seller organisation; its client once active. */
  newSeller: (email: string) => Promise<{ client: CoreApi; orgId: string }>;
  /** The smoke service client (reads and releases holds) and Finance (invoices, reconciliation). */
  payments: Payments;
  asFinance: Payments;
  aggregator: (event: Record<string, unknown>) => Promise<void>;
  mailTo: (address: string, subjectPart: string) => Promise<{ Subject: string }>;
  /** A site photo uploaded by the customer. */
  sitePhoto: () => Promise<string>;
  /** core-api's base URL and the mock carrier's webhook secret (logistics.md §6). */
  coreApiUrl: string;
  logisticsSecret: string;
}

const SECOND_SELLER: SellerDetails = {
  legalName: 'Tungabhadra Tile Traders Private Limited',
  pan: 'AAFCT5678K',
  gstin: '29AAFCT5678K1Z5',
  line1: '8 Hosur Road',
  pincode: '560068',
  email: 'seller2@example.com',
  accountNumber: '000555666777',
};
const CONTACT = { name: 'Rohan Shetty', phone: '9123456780' };
const ISTDATE = (at: number) => new Date(at + 330 * 60_000).toISOString().slice(0, 10);

/** A location of the seller with its pickup contact; the same code on a re-run is reused. */
async function location(client: CoreApi, orgId: string, code: string, pincode: string) {
  const path = { params: { path: { orgId } } };
  const made = await client.POST('/v1/orgs/{orgId}/locations', {
    ...path,
    body: {
      code,
      name: `${code} warehouse`,
      line1: '1 Industrial Area',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode,
      pickupContact: { name: 'Dispatch desk', phone: '9876543210' },
    },
  });
  if (made.data) return made.data.id;
  check(
    made.error?.error.code === 'LOCATION_CODE_TAKEN',
    `location: ${JSON.stringify(made.error)}`,
  );
  const all = await client.GET('/v1/orgs/{orgId}/locations', path);
  const found = all.data?.locations.find((l) => l.code === code);
  check(found, `location ${code} not found`);
  if (found.status !== 'active' || !found.pickupContact) {
    await client.PUT('/v1/orgs/{orgId}/locations/{locationId}', {
      params: { path: { orgId, locationId: found.id } },
      body: { status: 'active', pickupContact: { name: 'Dispatch desk', phone: '9876543210' } },
    });
  }
  return found.id;
}

/**
 * The mock carrier's pickup code as its driver holds it (logistics mock.ts `mockPickupCode`): six
 * digits of an HMAC under the webhook secret over the booking and the code's issue (five codes a
 * shipment, pickup-otp.md P4).
 */
function mockDriverCode(secret: string, providerRef: string, issuesLeft: number): string {
  const issue = 5 - issuesLeft;
  const mac = createHmac('sha256', secret).update(`pickup:${providerRef}:${issue}`).digest('hex');
  return (BigInt(`0x${mac.slice(0, 15)}`) % 1_000_000n).toString().padStart(6, '0');
}

/** The mock carrier's signed tracking webhook (logistics.md §6, L7), at the stack's time. */
async function carrier(
  s: MarketplaceSmoke,
  shipmentId: string,
  statuses: readonly ('picked_up' | 'in_transit' | 'out_for_delivery' | 'delivered')[],
) {
  const shipment = (
    await s.ops.GET('/admin/logistics/shipments/{id}', { params: { path: { id: shipmentId } } })
  ).data;
  check(shipment?.status === 'booked', `shipment ${shipmentId}: ${shipment?.status}`);
  // The mock's booking ref carries its pickup day and transit days (mock.ts).
  const providerRef = `mock_${shipment.id}_${shipment.pickupDate.replace(/-/g, '')}_${shipment.transitDays}`;
  // The driver's code at the seller's door first (pickup-otp.md P1): Ops enter it as a seller
  // reading it out, unless the seller already has.
  if (shipment.pickupCode.state === 'active') {
    const code = mockDriverCode(s.logisticsSecret, providerRef, shipment.pickupCode.issuesLeft);
    const handed = await s.ops.POST('/admin/logistics/shipments/{id}/pickup', {
      params: { path: { id: shipment.id } },
      body: { code },
    });
    check(Boolean(handed.data), `pickup code: ${JSON.stringify(handed.error)}`);
  }
  const now = Date.now();
  const body = JSON.stringify({
    events: statuses.map((status, i) => ({
      eventId: `${providerRef}:${status}:${randomUUID()}`,
      providerRef,
      status,
      at: new Date(now - (statuses.length - i) * 60_000).toISOString(),
      location: 'Bengaluru',
      note: null,
    })),
  });
  const timestamp = String(now);
  const signature = createHmac('sha256', s.logisticsSecret)
    .update(`${timestamp}.${body}`)
    .digest('hex');
  const res = await fetch(`${s.coreApiUrl}/v1/webhooks/logistics/mock`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-mock-timestamp': timestamp,
      'x-mock-signature': signature,
    },
    body,
  });
  check(res.ok, `carrier webhook: HTTP ${res.status} ${await res.text()}`);
}

export async function smokeMarketplace(s: MarketplaceSmoke): Promise<void> {
  const { tiles, adhesive, categoryId } = await catalogue(s);
  const now = new Date().toISOString();
  // Freight's GST (the local seed sets it; again here in case) and the category's parcel.
  await s.ops.POST('/admin/pricing/tax-rates', {
    body: { code: '996812', rateBps: 1800, effectiveFrom: now },
  });
  const parcel = await s.ops.PUT('/admin/logistics/parcel-defaults/{categoryId}', {
    params: { path: { categoryId } },
    body: { weightGrams: 20_000, lengthMm: 400, widthMm: 300, heightMm: 150 },
  });
  check(parcel.data, `parcel default: ${JSON.stringify(parcel.error)}`);

  const second = await s.newSeller(SECOND_SELLER.email);
  await onboardSeller(
    {
      ops: s.ops,
      seller: second.client,
      sellerOrgId: second.orgId,
      payments: s.payments,
      aggregator: s.aggregator,
    },
    SECOND_SELLER,
  );
  // Commission is never a silent zero: without a rule the second seller's release has no price.
  // Added after a preview of it (adaptability.md §10.2, A6).
  const rule = {
    kind: 'commission' as const,
    scope: `category:${categoryId}`,
    rateBps: 800,
    effectiveFrom: now,
  };
  const previewed = await s.ops.POST('/admin/customise/previews', {
    body: { pricingRules: [rule] },
  });
  check(previewed.data, `commission preview: ${JSON.stringify(previewed.error)}`);
  const commission = await s.ops.POST('/admin/pricing/rules', { body: rule });
  check(commission.data, `category commission: ${JSON.stringify(commission.error)}`);
  const sellers = [
    { client: s.seller, orgId: s.sellerOrgId, code: 'SMK-BLR-1', pincode: '560058' },
    { client: second.client, orgId: second.orgId, code: 'SMK-BLR-2', pincode: '560068' },
  ];
  const offers: string[] = [];
  for (const [i, seller] of sellers.entries()) {
    await approveCategory(
      { ops: s.ops, seller: seller.client, sellerOrgId: seller.orgId },
      categoryId,
    );
    const locationId = await location(seller.client, seller.orgId, seller.code, seller.pincode);
    const saved = await seller.client.PUT('/v1/orgs/{orgId}/offers', {
      params: { path: { orgId: seller.orgId } },
      body: {
        variantId: i === 0 ? tiles : adhesive,
        locationId,
        pricePaise: i === 0 ? '100000' : '40000',
        unit: i === 0 ? 'BOX' : 'BAG',
        stock: 100,
      },
    });
    check(saved.data, `offer: ${JSON.stringify(saved.error)}`);
    offers.push(saved.data.offer.id);
  }
  step(
    'a second seller onboarded by Ops; both approved for the category, each with a located offer',
  );

  // The cart, priced on the server: one offer of each seller.
  for (const variantId of [tiles, adhesive]) {
    await s.asCustomer.DELETE('/v1/cart/lines/{variantId}', { params: { path: { variantId } } });
  }
  for (const [variantId, quantity, offerId] of [
    [tiles, 10, offers[0]!],
    [adhesive, 5, offers[1]!],
  ] as const) {
    const line = await s.asCustomer.PUT('/v1/cart/lines/{variantId}', {
      params: { path: { variantId } },
      body: { quantity, offerId },
    });
    check(line.data, `cart line: ${JSON.stringify(line.error)}`);
  }
  const cart = await s.asCustomer.GET('/v1/cart', {
    params: { query: { addressId: s.siteAddressId } },
  });
  const ours = cart.data?.consignments.filter((c) => c.deliveryMode === 'platform') ?? [];
  check(
    cart.data?.totals && ours.length === 2 && ours.every((c) => c.promisedDate),
    `cart: ${JSON.stringify(cart.error ?? cart.data)}`,
  );
  const placed = await s.asCustomer.POST('/v1/checkouts', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: { addressId: s.siteAddressId, contact: CONTACT, floor: '2nd floor, lift' },
  });
  check(placed.data?.checkout.orders.length === 2, `checkout: ${JSON.stringify(placed.error)}`);
  const checkoutId = placed.data.checkout.id;
  const total = placed.data.checkout.totals.totalPaise;
  check(total === cart.data.totals?.totalPaise, `checkout total ${total} against the cart's`);
  await s.aggregator({
    type: 'payment.captured',
    providerOrderRef: String(placed.data.payment['orderRef']),
    providerPaymentRef: `pay_smoke_marketplace_${Date.now()}`,
    amountPaise: total,
    method: 'upi',
  });
  const view = async () =>
    (await s.asCustomer.GET('/v1/checkouts/{id}', { params: { path: { id: checkoutId } } })).data;
  await eventually('both seller orders paid', async () =>
    (await view())?.orders.every((o) => o.status === 'paid') ? true : undefined,
  );
  const paid = (await view())!;
  const orderOf = (orgId: string) => paid.orders.find((o) => o.seller.orgId === orgId)!;
  step(
    `one payment of ₹${Number(total) / 100} held as a share per seller; each seller asked to accept`,
  );

  for (const seller of sellers) {
    const accepted = await seller.client.POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
      params: { path: { orgId: seller.orgId, id: orderOf(seller.orgId).id } },
      body: {},
    });
    check(
      accepted.data?.status === 'confirmed' && accepted.data.shipment?.status === 'booked',
      `accept: ${JSON.stringify(accepted.error ?? accepted.data?.shipment)}`,
    );
  }
  const accepted = (await view())!;
  for (const order of accepted.orders) {
    await carrier(s, order.shipment!.id, [
      'picked_up',
      'in_transit',
      'out_for_delivery',
      'delivered',
    ]);
  }
  await eventually('both delivered', async () =>
    (await view())?.orders.every((o) => o.status === 'delivered') ? true : undefined,
  );
  const delivered = (await view())!;
  check(
    delivered.orders.every((o) => o.invoiceNumber?.startsWith('SP/') && o.shipment?.proof),
    `delivered: ${JSON.stringify(delivered.orders.map((o) => [o.invoiceNumber, o.shipment]))}`,
  );
  step('both accepted, picked up and delivered with proof on the mock carrier; each invoiced');

  // One box of the first seller's tiles comes back.
  const first = orderOf(s.sellerOrgId);
  const returned = await s.asCustomer.POST('/v1/checkouts/{id}/orders/{orderId}/return', {
    params: { path: { id: checkoutId, orderId: first.id } },
    body: {
      reason: 'damaged',
      description: 'One box arrived cracked.',
      photoIds: [await s.sitePhoto()],
      lines: [{ lineNo: 1, quantity: 1 }],
      outcome: 'refund',
    },
  });
  const pickup = returned.data?.orders.find((o) => o.id === first.id)?.return?.pickup;
  check(pickup?.status === 'booked', `return: ${JSON.stringify(returned.error ?? pickup)}`);
  await carrier(s, pickup.id, ['picked_up', 'delivered']);
  const holdOf = async (orderId: string) => {
    const res = await s.payments.GET('/v1/holds', { params: { query: { purposeRef: orderId } } });
    check(res.data?.holds[0], `hold of ${orderId}`);
    return res.data.holds[0];
  };
  const firstHold = await holdOf(first.id);
  const refund = await eventually('the return refunded at Payments', async () => {
    const detail = (
      await s.payments.GET('/v1/holds/{holdId}', { params: { path: { holdId: firstHold.id } } })
    ).data;
    return detail?.refunds.find((r) => r.amount.amountPaise === '118000');
  });
  // The aggregator pays the refund back to the customer's card or UPI.
  await s.aggregator({
    type: 'refund.processed',
    refundId: refund.id,
    providerRefundRef: `rfnd_smoke_${refund.id}`,
  });
  await eventually('the return settled with the seller’s credit note', async () =>
    (await view())?.orders.find((o) => o.id === first.id)?.return?.status === 'settled'
      ? true
      : undefined,
  );
  const credited = (
    await s.asFinance.GET('/v1/invoices', { params: { query: { holdId: firstHold.id } } })
  ).data?.invoices.find((i) => i.kind === 'credit_note');
  check(credited?.total.amountPaise === '118000', `credit note: ${JSON.stringify(credited)}`);
  const refundMail = await s.mailTo(s.customerEmail, 'refund is on its way');
  step(
    `one box returned: collected by the carrier, ₹1,180 refunded to source, credit note ${credited.number}; customer emailed "${refundMail.Subject}"`,
  );

  // The other seller, after its own window: Payments' auto-release, now rather than in 7 days.
  const other = orderOf(second.orgId);
  const scheduled = (
    await s.ops.GET('/admin/seller-orders/{id}', { params: { path: { id: other.id } } })
  ).data?.release;
  check(
    scheduled?.platformFeeSacCode === '996812',
    `scheduled release: ${JSON.stringify(scheduled)}`,
  );
  const otherHold = await holdOf(other.id);
  check(otherHold.autoReleaseAt, 'the other seller’s release is scheduled');
  const { netPaise: _net, ...breakdown } = scheduled;
  const released = await s.payments.POST('/v1/holds/{holdId}/release', {
    params: { path: { holdId: otherHold.id } },
    body: breakdown as never,
  });
  check(released.data, `release: ${JSON.stringify(released.error)}`);
  await eventually('the other seller released', async () =>
    (await view())?.orders.find((o) => o.id === other.id)?.status === 'released' ? true : undefined,
  );
  const freight = (
    await s.asFinance.GET('/v1/invoices', { params: { query: { holdId: otherHold.id } } })
  ).data?.invoices.find((i) => i.kind === 'platform_fee');
  check(freight?.sacCode === '996812', `freight invoice: ${JSON.stringify(freight)}`);
  step(
    `the other seller paid after its window (scheduled for ${otherHold.autoReleaseAt}), the freight invoiced to the customer under SAC 996812`,
  );

  // Reconciliation of yesterday (a day that is over): the books balance, no break on this order.
  const yesterday = ISTDATE(Date.now() - 86_400_000);
  const run = await s.asFinance.POST('/v1/reconciliation/run', { body: { runDate: yesterday } });
  check(
    run.data?.trialBalancePaise === '0',
    `reconciliation: ${JSON.stringify(run.error ?? run.data)}`,
  );
  const open = await s.asFinance.GET('/v1/reconciliation/breaks', {
    params: { query: { status: 'open' } },
  });
  const ourHolds = new Set([firstHold.id, otherHold.id]);
  const mine = open.data?.breaks.filter((b) => b.holdId && ourHolds.has(b.holdId)) ?? [];
  check(open.data && mine.length === 0, `breaks on this checkout: ${JSON.stringify(mine)}`);
  step(
    `reconciliation of ${yesterday}: trial balance 0, ${run.data.breaksFound} new breaks, none on this checkout's holds`,
  );
}
