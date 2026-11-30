// The guide's procurement flow for builders: a buyer pastes a bill of quantities from Excel, sees
// each row matched (or not) and puts the matched rows in the cart; then asks two sellers for a bulk
// quote, compares their bids, orders the remaining one, pays and follows it to delivery. Derived
// from boqs.spec.ts (products named by SKU in the pasted rows, the review, the cart) and
// rfqs.spec.ts (both smoke sellers' offers, their bids through the API, one withdrawn, the order,
// paying, Ops accepting and the mock carrier delivering).
import { expect, test } from '@playwright/test';
import {
  cachedSecondSellerToken,
  cachedSellerToken,
  coreApi,
  customerSession,
  identityApi,
  staffToken,
} from '../stack';
import { acceptAndDeliver, guide, liveProducts, offerAt, payOnTestPage, WEB } from './guide-kit';

const BOQ_PRODUCTS = [
  {
    slug: 'guide-boq-anti-skid-tile',
    title: 'Anti-skid bathroom floor tile 300 x 300',
    sku: 'GD-BOQ-TILE',
    description: 'A textured ceramic tile for wet floors.',
  },
  {
    slug: 'guide-boq-basin-mixer',
    title: 'Single-lever basin mixer',
    sku: 'GD-BOQ-MIXER',
    description: 'A chrome basin mixer with a ceramic cartridge.',
    brand: 'Nandi Bath Fittings',
  },
];
/** As pasted from Excel: a header and three rows, tab-separated; the third nothing sells. */
const PASTED = [
  ['item', 'size', 'quantity', 'unit', 'room'],
  ['Anti-skid bathroom floor tile GD-BOQ-TILE', '', '12', 'boxes', 'Bathroom'],
  ['Single-lever basin mixer GD-BOQ-MIXER', '', '2', 'nos', 'Bathroom'],
  ['Teak pooja mandir', '', '1', 'nos', 'Hall'],
]
  .map((cells) => cells.join('\t'))
  .join('\n');
const RFQ_TILE = {
  slug: 'guide-rfq-parking-tile',
  title: 'Heavy-duty parking tile 400 x 400',
  sku: 'GD-RFQ-TILE',
  description: 'A 20 mm interlocking tile for driveways and basements.',
};
const QUANTITY = 40;

/** A date `days` ahead, `YYYY-MM-DD` in IST. */
const daysAhead = (days: number) =>
  new Date(Date.now() + 330 * 60_000 + days * 86_400_000).toISOString().slice(0, 10);

test('procure for a site: a BOQ into the cart, then a bulk quote ordered and delivered @materials', async ({
  page,
  context,
}) => {
  test.setTimeout(300_000);
  const shot = guide(page, 'procure-for-a-site');
  const staff = await staffToken();
  const ops = coreApi(staff);
  const [first, second] = [await cachedSellerToken(), await cachedSecondSellerToken()];
  for (const { variantId } of await liveProducts(ops, BOQ_PRODUCTS)) {
    await offerAt(first, 'SMK-BLR-1', variantId, '100000');
  }
  const [rfq] = await liveProducts(ops, [RFQ_TILE]);
  const sellers = [
    {
      token: first,
      ...(await offerAt(first, 'SMK-BLR-1', rfq!.variantId, '100000')),
      price: '95000',
    },
    {
      token: second,
      ...(await offerAt(second, 'SMK-BLR-2', rfq!.variantId, '100000')),
      price: '90000',
    },
  ];

  const token = await customerSession(context, `sunil.reddy.${Date.now()}@example.com`, WEB);
  const saved = await identityApi(token).POST('/v1/me/addresses', {
    body: {
      label: 'Site',
      line1: '9, 2nd Cross, HSR Layout',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560102',
      contactName: 'Sunil Reddy',
      contactPhone: '9123456783',
    },
  });
  expect(saved.data, JSON.stringify(saved.error)).toBeTruthy();

  // The BOQ (boqs.spec.ts).
  await page.goto('/account/boqs');
  await expect(page.getByRole('heading', { level: 1, name: 'BOQs' })).toBeVisible();
  await page.getByRole('link', { name: 'Upload a BOQ' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Make a BOQ' })).toBeVisible();
  await page.getByLabel('Name this BOQ').fill('Flat 402, HSR Layout');
  const paste = page.getByLabel('Or paste the rows from Excel, with the header row');
  await expect(async () => {
    await paste.fill('');
    await paste.fill(PASTED);
    await expect(page.getByRole('status')).toContainText('3 rows ready to send', {
      timeout: 2_000,
    });
  }).toPass({ timeout: 30_000 });
  await shot(
    'Upload a bill of quantities',
    'Bring your contractor’s bill of quantities: upload the Excel sheet or paste its rows, with the header row. The platform reads each row: item, size, quantity, unit and room.',
    { fullPage: true },
  );
  await page.getByRole('button', { name: 'Make the BOQ from 3 rows' }).click();
  await expect(page).toHaveURL(/\/account\/boqs\/boq_[0-9A-Z]{26}\?notice=boq_made/);
  const bySku = page.getByRole('group', { name: /^Row 1: Anti-skid bathroom floor tile/ });
  await expect(bySku.getByText('Matched', { exact: true })).toBeVisible();
  const mixer = page.getByRole('group', { name: /^Row 2: Single-lever basin mixer/ });
  await expect(mixer.getByText('Matched', { exact: true })).toBeVisible();
  const none = page.getByRole('group', { name: 'Row 3: Teak pooja mandir' });
  await expect(none.getByText('No match', { exact: true })).toBeVisible();
  await shot(
    'Check each row’s match',
    'Each row is matched to a product the platform sells. Rows with no match stay on the list, marked, so nothing is quietly dropped. Change a match or leave a row out before you buy.',
    { fullPage: true },
  );
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page).toHaveURL(/\/cart\?cart=boq_carted/);
  await expect(page.getByLabel(/ of Anti-skid bathroom floor tile 300 x 300$/)).toHaveValue('12');
  await expect(page.getByLabel(/ of Single-lever basin mixer$/)).toHaveValue('2');
  await shot(
    'Put the matched rows in the cart',
    'The matched rows go into your cart at the quantities in your bill. You can still change any quantity before checking out.',
    { fullPage: true },
  );

  // The bulk quote (rfqs.spec.ts).
  await page.goto('/account/rfqs');
  await expect(page.getByRole('heading', { level: 1, name: 'Bulk quotes' })).toBeVisible();
  await page.getByRole('link', { name: 'Ask for a bulk quote' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Ask for a bulk quote' })).toBeVisible();
  const wantedBy = daysAhead(10);
  await page.getByLabel('Wanted by').fill(wantedBy);
  const item = page.getByRole('group', { name: 'Item 1' });
  await item.getByLabel('SKU (if you know it)').fill(RFQ_TILE.sku);
  await item.getByLabel('Quantity').fill(String(QUANTITY));
  await item.getByLabel('Unit (optional)').fill('boxes');
  await page.getByLabel('A note for the sellers (optional)').fill('Unloading by hand at the gate');
  await shot(
    'Ask sellers for a bulk quote',
    'Buying in bulk? Say what you need, how much and by when. Sellers who stock it send you their best price.',
    { fullPage: true },
  );
  await page.getByRole('button', { name: 'Ask for bids' }).click();
  await expect(page).toHaveURL(/\/account\/rfqs\/rfq_[0-9A-Z]{26}\?notice=rfq_posted/);
  await expect(page.getByText('No bids for this item yet.')).toBeVisible();
  const rfqId = page.url().split('/account/rfqs/')[1]!.split('?')[0]!;

  const validUntil = new Date(Date.now() + 7 * 86_400_000).toISOString();
  for (const s of sellers) {
    const bid = await coreApi(s.token).PUT('/v1/orgs/{orgId}/rfqs/{id}/bid', {
      params: { path: { orgId: s.orgId, id: rfqId } },
      body: {
        validUntil,
        note: 'From stock',
        lines: [{ lineNo: 1, offerId: s.offerId, unitPricePaise: s.price, deliveryBy: wantedBy }],
      },
    });
    expect(bid.data?.bid?.status, JSON.stringify(bid.error)).toBe('submitted');
  }
  await page.reload();
  const line = page.getByRole('group', { name: /^Item 1: 40 boxes of / });
  await expect(line.getByRole('radio', { name: /bid for item 1$/ })).toHaveCount(2);
  await expect(line.getByText('₹900', { exact: true })).toBeVisible();
  // The bids table is wider than a phone, which scrolls it sideways: capture it on a wider screen
  // so every seller's prices and dates show at once, then go back to the phone.
  const phone = page.viewportSize()!;
  await page.setViewportSize({ width: 1280, height: phone.height });
  try {
    await expect(line.getByText('₹900', { exact: true })).toBeVisible();
    await shot(
      'Compare the bids',
      'Each seller’s bid shows its price per unit, the total and when it can deliver, side by side.',
      { target: line },
    );
  } finally {
    await page.setViewportSize(phone);
  }

  const withdrawn = await coreApi(sellers[0]!.token).POST(
    '/v1/orgs/{orgId}/rfqs/{id}/bid/withdraw',
    { params: { path: { orgId: sellers[0]!.orgId, id: rfqId } } },
  );
  expect(withdrawn.data, JSON.stringify(withdrawn.error)).toBeTruthy();
  await page.reload();
  await expect(line.getByText('· Withdrawn')).toBeVisible();
  await expect(line.getByRole('radio', { name: /bid for item 1$/ })).toHaveCount(1);
  await line.getByRole('radio', { name: /bid for item 1$/ }).check();
  await page.getByLabel('Their name').fill('Sunil Reddy');
  await page.getByLabel('Their mobile number').fill('91234 56783');
  await shot(
    'Choose a bid and order it',
    'Pick the bid you want for each item; a bid the seller has withdrawn can no longer be chosen. Say who will take the goods, then order. On a phone, scroll the bids table sideways to see each bid’s total and delivery date.',
    { fullPage: true },
  );
  await page.getByRole('button', { name: 'Order the chosen bids' }).click();
  const checkoutId = await payOnTestPage(page);

  await acceptAndDeliver(staff, checkoutId);
  await expect(async () => {
    await page.reload();
    await expect(
      page.locator('[data-slot="shop-order-status"]').filter({ hasText: /^Delivered$/ }),
    ).toHaveCount(1, { timeout: 2_000 });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await shot(
    'Follow the bulk order',
    'The order is placed at the bid’s price and tracked to your site like any other order.',
    { fullPage: true },
  );

  await page.goto(`/account/rfqs/${rfqId}`);
  await expect(page.getByText('Ordered', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'See the order' })).toHaveAttribute(
    'href',
    `/account/orders/${checkoutId}`,
  );
  await expect(page.getByText('· Chosen')).toBeVisible();
  await shot(
    'See the request closed',
    'The bulk quote request now shows as ordered, which bid you chose and a link to its order. On a phone, scroll the bids table sideways to see the totals.',
    { fullPage: true },
  );
});
