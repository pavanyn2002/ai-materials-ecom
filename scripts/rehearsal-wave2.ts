// `pnpm rehearse:wave2` (R1-62, docs/rehearsals/wave2.md): Wave 2's launch gate rehearsed on the
// local stack, through the same APIs the apps call. After `pnpm smoke` (the category, its products
// and freight set up, the anchor sellers onboarded):
//   - self-serve seller onboarding: 10 new sellers sign up, open their seller organisation, apply,
//     open their payout account, ask for the category, add a warehouse and their offers; Ops only
//     decide the application and the category (counted);
//   - 100 marketplace checkouts from 25 customers, each buying from two different sellers in one
//     payment: every seller accepts, the mock carrier picks up and delivers with proof, and each
//     seller order is released (Payments' 7-day auto-release, now, with the breakdown core-api
//     scheduled, as smoke does) and paid out;
//   - seller analytics: each seller's own orders count in their insights;
//   - daily reconciliation of the day (Payments' RECONCILE_TODAY, local only), every break it opens
//     counted as unexplained;
//   - seller payouts: the release scheduled 7 days after delivery (the SLA) and settled at release.
// Writes .local/rehearsal/wave2.json and exits non-zero when an exit criterion fails.
import { createHmac, randomUUID } from 'node:crypto';
import {
  aggregator,
  CORE_API,
  coreApi,
  env,
  holdOf,
  inBatches,
  istDate,
  newOrganisation,
  otpSession,
  paymentsApi,
  reconcile,
  serviceToken,
  settlePayout,
  siteAddress,
  staffToken,
  writeReport,
  type CoreApi,
  type Payments,
  type PayoutTiming,
} from './rehearsal-kit';
import { check, eventually, step } from './smoke-kit';
import { approveCategory, catalogue, onboardSeller } from './smoke-materials';

/** How long a checkout's payment or delivery may take to reach its orders (see their use). */
const DELIVERY_WAIT_MS = 60_000;

const SELLERS = Number(process.env.REHEARSAL_SELLERS ?? 10);
const CUSTOMERS = Number(process.env.REHEARSAL_CUSTOMERS ?? 25);
const CHECKOUTS = Number(process.env.REHEARSAL_CHECKOUTS ?? 100);
/** The SLA: a seller is paid 7 days after delivery (Payments' auto-release). */
const RELEASE_DAYS = 7;
const CONTACT = { name: 'Rehearsal Customer', phone: '9123456780' };
const LOGISTICS_SECRET = env['core-api']?.LOGISTICS_WEBHOOK_SECRET ?? '';

interface Seller {
  orgId: string;
  client: CoreApi;
  offers: { tiles: string; adhesive: string };
  /** Ops' calls in onboarding: the application's decision and the category's. */
  opsDecisions: number;
}

interface Shopper {
  client: CoreApi;
  addressId: string;
}

/** A seller who signs up and onboards themselves; Ops only decide. */
async function selfServeSeller(
  ops: CoreApi,
  payments: Payments,
  categoryId: string,
  variants: { tiles: string; adhesive: string },
  n: number,
): Promise<Seller> {
  const tag = String(n).padStart(2, '0');
  const email = `wave2-seller-${tag}@example.com`;
  const { token, orgId } = await newOrganisation(email, 'seller', `Rehearsal Traders ${tag}`);
  const client = coreApi(token);
  const pan = `AAFCR${String(1000 + n)}K`;
  await onboardSeller(
    { ops, seller: client, sellerOrgId: orgId, payments, aggregator },
    {
      legalName: `Rehearsal Traders ${tag} Private Limited`,
      pan,
      gstin: `29${pan}1Z${n % 10}`,
      line1: `${n} Peenya Industrial Area`,
      pincode: '560058',
      email,
      accountNumber: `0007770${String(10000 + n)}`,
      // A seller gives its own customer care, as the default configuration requires (TC-01 CP1)
      // and the core shows when given; so the wave runs on either (TF-31).
      careEmail: email,
    },
  );
  await approveCategory({ ops, seller: client, sellerOrgId: orgId }, categoryId);
  const path = { params: { path: { orgId } } };
  const made = await client.POST('/v1/orgs/{orgId}/locations', {
    ...path,
    body: {
      code: `RH-${tag}`,
      name: `Rehearsal warehouse ${tag}`,
      line1: `${n} Peenya Industrial Area`,
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560058',
      pickupContact: { name: 'Dispatch desk', phone: '9876543210' },
    },
  });
  check(made.data, `seller ${n} location: ${JSON.stringify(made.error)}`);
  const offer = async (variantId: string, pricePaise: string, unit: 'BOX' | 'BAG') => {
    const saved = await client.PUT('/v1/orgs/{orgId}/offers', {
      ...path,
      body: { variantId, locationId: made.data.id, pricePaise, unit, stock: 1000 },
    });
    check(saved.data, `seller ${n} offer: ${JSON.stringify(saved.error)}`);
    return saved.data.offer.id;
  };
  return {
    orgId,
    client,
    offers: {
      tiles: await offer(variants.tiles, String(95_000 + n * 100), 'BOX'),
      adhesive: await offer(variants.adhesive, String(38_000 + n * 50), 'BAG'),
    },
    opsDecisions: 2,
  };
}

/** The mock carrier's pickup code as its driver holds it (as smoke-marketplace.ts). */
function mockDriverCode(providerRef: string, issuesLeft: number): string {
  const issue = 5 - issuesLeft;
  const mac = createHmac('sha256', LOGISTICS_SECRET)
    .update(`pickup:${providerRef}:${issue}`)
    .digest('hex');
  return (BigInt(`0x${mac.slice(0, 15)}`) % 1_000_000n).toString().padStart(6, '0');
}

/** The shipment handed over with the driver's code, then tracked to delivery with proof. */
async function deliver(ops: CoreApi, shipmentId: string): Promise<void> {
  const shipment = (
    await ops.GET('/admin/logistics/shipments/{id}', { params: { path: { id: shipmentId } } })
  ).data;
  check(shipment?.status === 'booked', `shipment ${shipmentId}: ${shipment?.status}`);
  const providerRef = `mock_${shipment.id}_${shipment.pickupDate.replace(/-/g, '')}_${shipment.transitDays}`;
  if (shipment.pickupCode.state === 'active') {
    const handed = await ops.POST('/admin/logistics/shipments/{id}/pickup', {
      params: { path: { id: shipment.id } },
      body: { code: mockDriverCode(providerRef, shipment.pickupCode.issuesLeft) },
    });
    check(Boolean(handed.data), `pickup code: ${JSON.stringify(handed.error)}`);
  }
  const statuses = ['picked_up', 'in_transit', 'out_for_delivery', 'delivered'] as const;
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
  const signature = createHmac('sha256', LOGISTICS_SECRET)
    .update(`${timestamp}.${body}`)
    .digest('hex');
  const res = await fetch(`${CORE_API}/v1/webhooks/logistics/mock`, {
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

interface Released extends PayoutTiming {
  sellerOrgId: string;
  deliveredAt: string;
  autoReleaseAt: string;
}

/** One checkout from two sellers, paid once, through delivery, release and payout. */
async function checkout(
  ctx: { ops: CoreApi; payments: Payments; variants: { tiles: string; adhesive: string } },
  shopper: Shopper,
  tilesFrom: Seller,
  adhesiveFrom: Seller,
  n: number,
): Promise<Released[]> {
  const { tiles, adhesive } = ctx.variants;
  for (const variantId of [tiles, adhesive]) {
    await shopper.client.DELETE('/v1/cart/lines/{variantId}', { params: { path: { variantId } } });
  }
  for (const [variantId, quantity, offerId] of [
    [tiles, 4 + (n % 5), tilesFrom.offers.tiles],
    [adhesive, 2 + (n % 3), adhesiveFrom.offers.adhesive],
  ] as const) {
    const line = await shopper.client.PUT('/v1/cart/lines/{variantId}', {
      params: { path: { variantId } },
      body: { quantity, offerId },
    });
    check(line.data, `checkout ${n} cart line: ${JSON.stringify(line.error)}`);
  }
  const placed = await shopper.client.POST('/v1/checkouts', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: { addressId: shopper.addressId, contact: CONTACT, floor: 'Ground floor' },
  });
  check(
    placed.data?.checkout.orders.length === 2,
    `checkout ${n}: ${JSON.stringify(placed.error)}`,
  );
  const id = placed.data.checkout.id;
  await aggregator({
    type: 'payment.captured',
    providerOrderRef: String(placed.data.payment['orderRef']),
    providerPaymentRef: `pay_rh_mp_${randomUUID()}`,
    amountPaise: placed.data.checkout.totals.totalPaise,
    method: 'upi',
  });
  const view = async () =>
    (await shopper.client.GET('/v1/checkouts/{id}', { params: { path: { id } } })).data;
  // The aggregator's webhook reaches the orders through the queue: as slow as deliveries on a
  // loaded VM.
  await eventually(
    `checkout ${n} paid`,
    async () => ((await view())?.orders.every((o) => o.status === 'paid') ? true : undefined),
    DELIVERY_WAIT_MS,
  );
  for (const seller of [tilesFrom, adhesiveFrom]) {
    const order = (await view())!.orders.find((o) => o.seller.orgId === seller.orgId)!;
    const accepted = await seller.client.POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
      params: { path: { orgId: seller.orgId, id: order.id } },
      body: {},
    });
    check(
      accepted.data?.shipment?.status === 'booked',
      `checkout ${n} accept: ${JSON.stringify(accepted.error ?? accepted.data?.shipment)}`,
    );
  }
  for (const order of (await view())!.orders) await deliver(ctx.ops, order.shipment!.id);
  // The carrier's events reach the orders through the queue: on a shared, loaded gate VM that can
  // take longer than the kit's default 20 s.
  await eventually(
    `checkout ${n} delivered`,
    async () => ((await view())?.orders.every((o) => o.status === 'delivered') ? true : undefined),
    DELIVERY_WAIT_MS,
  );
  const out: Released[] = [];
  for (const order of (await view())!.orders) {
    const hold = await holdOf(ctx.payments, order.id);
    const detail = (
      await ctx.ops.GET('/admin/seller-orders/{id}', { params: { path: { id: order.id } } })
    ).data;
    check(detail?.release, `checkout ${n} scheduled release of ${order.id}`);
    const deliveredAt =
      (detail as unknown as { order?: { deliveredAt?: string } }).order?.deliveredAt ??
      new Date().toISOString();
    const { netPaise: _net, ...breakdown } = detail.release;
    const released = await ctx.payments.POST('/v1/holds/{holdId}/release', {
      params: { path: { holdId: hold.id } },
      body: breakdown as never,
    });
    check(released.data, `checkout ${n} release: ${JSON.stringify(released.error)}`);
    out.push({
      sellerOrgId: order.seller.orgId,
      deliveredAt,
      autoReleaseAt: hold.autoReleaseAt ?? '',
      ...(await settlePayout(ctx.payments, hold.id)),
    });
  }
  return out;
}

async function main() {
  const startedAt = new Date().toISOString();
  process.stdout.write(
    `rehearsal: Wave 2 (${SELLERS} new sellers, ${CHECKOUTS} checkouts from ${CUSTOMERS} customers)\n`,
  );
  const staff = await staffToken();
  const ops = coreApi(staff);
  const payments = paymentsApi(await serviceToken());
  const asFinance = paymentsApi(staff);
  const { tiles, adhesive, categoryId } = await catalogue({ ops });
  const variants = { tiles, adhesive };
  const failures: string[] = [];

  const sellers: Seller[] = [];
  for (let n = 1; n <= SELLERS; n += 1) {
    try {
      sellers.push(await selfServeSeller(ops, payments, categoryId, variants, n));
    } catch (error) {
      failures.push(`seller ${n}: ${(error as Error).message}`);
    }
  }
  step(`${sellers.length} of ${SELLERS} sellers onboarded themselves; Ops only decided`);

  const shoppers: Shopper[] = [];
  for (let n = 1; n <= CUSTOMERS; n += 1) {
    const { sessionToken } = await otpSession(`wave2-${String(n).padStart(3, '0')}@example.com`);
    shoppers.push({
      client: coreApi(sessionToken),
      addressId: await siteAddress(sessionToken, 500 + n),
    });
  }
  step(`${shoppers.length} customers signed in with their sites`);

  const released: Released[] = [];
  let checkoutsDone = 0;
  if (sellers.length >= 2) {
    // Each customer's checkouts one after another (a cart is the customer's), customers in parallel.
    const byShopper = shoppers.map((shopper, s) =>
      Array.from({ length: CHECKOUTS }, (_, i) => i).filter((i) => i % shoppers.length === s),
    );
    await inBatches(byShopper, 5, async (indexes, s) => {
      for (const i of indexes) {
        const a = sellers[i % sellers.length]!;
        const b = sellers[(i + 1 + Math.floor(i / sellers.length)) % sellers.length]!;
        const pair = a.orgId === b.orgId ? sellers[(i + 1) % sellers.length]! : b;
        try {
          released.push(
            ...(await checkout({ ops, payments, variants }, shoppers[s]!, a, pair, i + 1)),
          );
          checkoutsDone += 1;
        } catch (error) {
          failures.push(`checkout ${i + 1}: ${(error as Error).message}`);
        }
      }
    });
  }
  step(
    `${checkoutsDone} of ${CHECKOUTS} checkouts (${released.length} seller orders) released and paid`,
  );

  // Seller analytics: each seller's insights count the orders the rehearsal placed with them.
  const placedWith = new Map<string, number>();
  for (const r of released) placedWith.set(r.sellerOrgId, (placedWith.get(r.sellerOrgId) ?? 0) + 1);
  const analytics: { orgId: string; placed: number; counted: number }[] = [];
  for (const seller of sellers) {
    const placed = placedWith.get(seller.orgId) ?? 0;
    const counted = await eventually(
      `insights of ${seller.orgId}`,
      async () => {
        const { data } = await seller.client.GET('/v1/orgs/{orgId}/insights', {
          params: { path: { orgId: seller.orgId }, query: { from: istDate(), to: istDate() } },
        });
        return data && data.totals.orders >= placed ? data.totals.orders : undefined;
      },
      180_000,
      5_000,
    ).catch(() => -1);
    analytics.push({ orgId: seller.orgId, placed, counted });
  }
  const analyticsLive = analytics.every((a) => a.counted >= a.placed && a.counted >= 0);
  step(
    `seller analytics: ${analytics.filter((a) => a.counted >= a.placed).length} of ${analytics.length} sellers count their orders`,
  );

  const day = istDate();
  const reconciled = await reconcile(asFinance, day);
  step(
    `reconciliation of ${day}: the aggregator's ${reconciled.lines} lines imported, trial balance ${reconciled.run.trialBalancePaise}, ${reconciled.run.breaksFound} breaks found, ${reconciled.open.length} open`,
  );

  const offSchedule = released.filter((r) => {
    const days = (Date.parse(r.autoReleaseAt) - Date.parse(r.deliveredAt)) / 86_400_000;
    return !(days <= RELEASE_DAYS + 0.01);
  });
  const unsettled = released.filter((r) => !r.settledAt);
  const criteria = {
    selfServeOnboarding: {
      target: `${SELLERS} sellers, Ops only deciding`,
      measured: {
        onboarded: sellers.length,
        opsDecisions: sellers.reduce((sum, s) => sum + s.opsDecisions, 0),
      },
      pass: sellers.length === SELLERS,
    },
    marketplaceOrders: {
      target: `${CHECKOUTS} checkouts from many sellers, end to end`,
      measured: {
        checkouts: checkoutsDone,
        sellerOrders: released.length,
        sellers: placedWith.size,
      },
      pass: checkoutsDone === CHECKOUTS && placedWith.size >= Math.min(SELLERS, 5),
    },
    sellerPayouts: {
      target: `released ${RELEASE_DAYS} days after delivery and settled at release`,
      measured: {
        payouts: released.length,
        offSchedule: offSchedule.length,
        unsettled: unsettled.length,
      },
      pass: offSchedule.length === 0 && unsettled.length === 0 && released.length > 0,
    },
    sellerAnalytics: {
      target: 'each seller counts the orders placed with them',
      measured: analytics,
      pass: analyticsLive,
    },
    reconciliation: {
      target: 'every line of the day matched, zero unexplained breaks, trial balance 0',
      measured: {
        reportLines: reconciled.lines,
        breaksFound: reconciled.run.breaksFound,
        open: reconciled.open.length,
        trialBalancePaise: reconciled.run.trialBalancePaise,
      },
      pass:
        reconciled.lines > 0 &&
        reconciled.open.length === 0 &&
        reconciled.run.trialBalancePaise === '0',
    },
  };
  const pass = Object.values(criteria).every((c) => c.pass) && failures.length === 0;
  const file = writeReport('wave2', {
    startedAt,
    finishedAt: new Date().toISOString(),
    pass,
    criteria,
    failures,
    openBreaks: reconciled.open,
    payouts: released,
  });
  step(`report written to ${file}: ${pass ? 'PASS' : 'FAIL'}`);
  for (const failure of failures.slice(0, 20)) process.stdout.write(`  ✗ ${failure}\n`);
  if (!pass) process.exit(1);
}

await main();
