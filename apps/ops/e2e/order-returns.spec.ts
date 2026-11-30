// FS-01's returns screen (docs/design/returns.md R2, R3, TD-11; goods-receiving.md, TD-10;
// ops-order-operations.md): on a delivered order's page Ops see its returns and credits, authorise
// a shortfall credit the supplier refused, and on another order credit a shortfall themselves,
// each through the page. Every page passes axe. Set up through the APIs (market.ts): a customer
// buys and pays, Ops accept for the seller, the mock carrier delivers, the buyer's receipt counts
// fewer boxes than were sent, the buyer asks for a credit and the seller refuses it.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  acceptForSeller,
  carrier,
  eventually,
  paidOrder,
  productOnSale,
  smokeSeller,
} from './market';
import { coreApi, noSeriousViolations, signIn, staffSession } from './support';

const run = Date.now();

/** A paid order of `quantity` boxes, delivered by the carrier, whose buyer counted only one. */
async function shortDelivery(
  page: Page,
  staff: string,
  offer: { variantId: string; offerId: string },
  who: string,
  quantity: number,
) {
  const { orderId, checkoutId, customer } = await paidOrder(page, staff, {
    email: `ops-ret-${who}-${run}@example.com`,
    ...offer,
    quantity,
  });
  const shipmentId = await acceptForSeller(staff, orderId);
  await carrier(staff, shipmentId, ['picked_up', 'in_transit', 'out_for_delivery', 'delivered']);
  await eventually('the order delivered', async () => {
    const { data } = await coreApi(staff).GET('/admin/seller-orders/{id}', {
      params: { path: { id: orderId } },
    });
    return data?.status === 'delivered' ? true : undefined;
  });
  // TD-10: the buyer's receipt counts one box at the site.
  const receipt = await coreApi(customer.token).POST(
    '/v1/checkouts/{id}/orders/{orderId}/receipts',
    {
      params: {
        path: { id: checkoutId, orderId },
        header: { 'idempotency-key': randomUUID() },
      },
      body: {
        receivedAt: new Date().toISOString(),
        lines: [{ lineNo: 1, counted: 1, accepted: 1, damaged: 0, rejected: 0, held: 0 }],
      } as never,
    },
  );
  expect(receipt.data, JSON.stringify(receipt.error)).toBeTruthy();
  return { orderId, checkoutId, customer };
}

test('Ops decide a refused shortfall credit and credit a shortfall themselves @materials', async ({
  page,
}) => {
  test.setTimeout(420_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signIn(page);
  const staff = await staffSession(page);
  const { variantId, offerId, seller } = await productOnSale(staff, {
    sku: `E2E-RET-${run}`,
    slug: `e2e-ret-tile-${run}`,
    title: `Returns spec tile ${run}`,
  });

  // R2, R3: the buyer asks a credit for one box that never came; the seller refuses it.
  const first = await shortDelivery(page, staff, { variantId, offerId }, 'a', 3);
  const asked = await coreApi(first.customer.token).POST(
    '/v1/checkouts/{id}/orders/{orderId}/shortfall',
    {
      params: { path: { id: first.checkoutId, orderId: first.orderId } },
      body: {
        lines: [{ lineNo: 1, quantity: 1 }],
        description: 'Only one box of three reached the site.',
      },
    },
  );
  expect(asked.data, JSON.stringify(asked.error)).toBeTruthy();
  const credit = asked.data!.returns.at(-1)!;
  const { token, orgId } = await smokeSeller('seller@example.com', 'SMK-BLR-1');
  expect(seller.orgId).toBe(orgId);
  const refused = await coreApi(token).POST(
    '/v1/orgs/{orgId}/seller-orders/{id}/returns/{returnId}/response',
    {
      params: { path: { orgId, id: first.orderId, returnId: credit.id } },
      body: { decision: 'refuse', note: 'The driver’s photos show three boxes unloaded.' },
    },
  );
  expect(refused.data, JSON.stringify(refused.error)).toBeTruthy();

  // Ops see it refused on the order's page and authorise it.
  await page.goto(`/marketplace/orders/${first.orderId}`);
  const returns = page.locator('#returns');
  await expect(returns.getByText('Refused by the supplier: Ops decide')).toBeVisible();
  await expect(returns.getByText('The driver’s photos show three boxes unloaded.')).toBeVisible();
  await noSeriousViolations(page);
  await returns
    .getByLabel('Why (the buyer and the supplier may be told)')
    .fill('The buyer’s receipt was signed for one box; the photos show the truck, not the site.');
  await returns.getByRole('button', { name: 'Authorise the return' }).click();
  await expect(page.getByText('Return authorised.')).toBeVisible();
  const decided = await coreApi(staff).GET('/admin/seller-orders/{id}/returns', {
    params: { path: { id: first.orderId } },
  });
  expect(decided.data?.returns.find((r) => r.id === credit.id)).toMatchObject({
    opsDecision: 'authorise',
    authorisedAs: 'ops',
  });

  // R2: on another short order, Ops credit the missing box themselves.
  const second = await shortDelivery(page, staff, { variantId, offerId }, 'b', 2);
  await page.goto(`/marketplace/orders/${second.orderId}`);
  const card = page.locator('#returns');
  await expect(card.getByRole('heading', { name: 'Credit a shortfall' })).toBeVisible();
  await card.getByLabel(/units not delivered/).fill('1');
  await card
    .getByLabel('What shows they never arrived')
    .fill('The buyer counted one box of two at the site; the seller agreed on the phone.');
  await card.getByRole('button', { name: 'Credit the shortfall' }).click();
  await expect(page.getByText('Shortfall credited.')).toBeVisible();
  await expect(card.getByText('Shortfall credit').first()).toBeVisible();
  await noSeriousViolations(page);
  const credited = await coreApi(staff).GET('/admin/seller-orders/{id}/returns', {
    params: { path: { id: second.orderId } },
  });
  expect(credited.data?.returns[0]).toMatchObject({
    kind: 'shortfall',
    authorisedAs: 'ops',
    lines: [{ lineNo: 1, quantity: 1 }],
  });
});
