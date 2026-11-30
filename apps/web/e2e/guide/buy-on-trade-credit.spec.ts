// The guide's credit flow: a verified firm applies to the lending partner for a credit line,
// accepts its key facts, buys for the firm and pays with the line at checkout; the lender's
// transfer pays the order and the credit page shows what the firm owes. Derived from
// trade-credit.spec.ts (the mock lender, its stand-in transfer through the mock aggregator's
// webhook, and Ops verifying the firm through the API).
import { expect, test } from '@playwright/test';
import { act } from '../journey';
import { cachedSellerToken, coreApi, signIn, staffToken } from '../stack';
import {
  attemptArea,
  deliverTo,
  fillTradeForm,
  firmIds,
  guide,
  liveProducts,
  offerAt,
  verifyFirm,
} from './guide-kit';

const TILE = {
  slug: 'guide-credit-porcelain-tile',
  title: 'Porcelain slab tile 800 x 1600',
  sku: 'GD-CRD-TILE',
  description: 'A large-format porcelain slab for lobbies and living rooms.',
};

test('buy on trade credit: apply, accept the key facts and pay an order with the line @materials', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const shot = guide(page, 'buy-on-trade-credit');
  const staff = await staffToken();
  const [tile] = await liveProducts(coreApi(staff), [TILE]);
  await offerAt(await cachedSellerToken(), 'SMK-BLR-1', tile!.variantId, '100000');
  const run = Date.now();
  const firm = `Shetty Build Studio ${attemptArea()} Private Limited`;
  const { pan, gstin } = firmIds();

  // The firm's trade account, verified by Ops through the API.
  await signIn(page, `vikram.shetty.${run}@example.com`);
  await page.goto('/account/trade');
  await fillTradeForm(page, { name: firm, pan, gstin, address: '9 Lavelle Road' });
  await page.getByRole('button', { name: 'Apply for a trade account' }).click();
  await expect(page).toHaveURL(/notice=trade_sent/);
  await verifyFirm(staff, firm);

  await page.goto('/account/trade/credit');
  await expect(page.getByRole('heading', { level: 1, name: 'Trade credit' })).toBeVisible();
  await page.getByLabel('Credit limit you ask for (₹)').fill('5,00,000');
  await page.getByRole('checkbox', { name: /a regulated lender/ }).check();
  await shot(
    'Apply for trade credit',
    'A verified business can ask the platform’s lending partner, a regulated lender, for a credit line. Say how much you need and agree to share your details with the lender.',
    { fullPage: true },
  );
  await act(page, 'Send my application');
  await expect(page.getByText('The lender approved a credit line.')).toBeVisible();
  await expect(page.locator('[data-slot="trade-credit-kfs"]')).toContainText('Interest-free');
  await shot(
    'Read the key facts',
    'The lender’s decision comes with a key facts statement: the limit, the interest-free period, the charges and when payments fall due. Read it before you accept.',
    { fullPage: true },
  );
  await page.getByRole('checkbox', { name: /I have read the key facts/ }).check();
  await act(page, 'Accept the credit line');
  await expect(page.locator('[data-slot="trade-credit-line"]')).toContainText('Left to use');
  await shot(
    'Your credit line is ready',
    'The credit page shows your limit and how much is left to use.',
  );

  // Bought for the firm and paid with the line at checkout.
  await page.goto(`/products/${TILE.slug}?quantity=4`);
  await page.getByRole('button', { name: /^Add 4 boxes to cart/ }).click();
  await expect(page.getByText('In your cart at this quantity.')).toBeVisible();
  await page.goto('/cart');
  await page.getByLabel(new RegExp(`^${firm} · GSTIN ${gstin}`)).check();
  await page.getByRole('button', { name: 'Price the cart for this' }).click();
  await expect(page).toHaveURL(/cart=buyer_business/);
  await shot(
    'Buy for your business',
    'In the cart, choose to buy for your business. The order is then billed to the business with its GSTIN, so you can claim the tax back.',
  );
  await page.getByRole('link', { name: 'Check out' }).click();
  await deliverTo(page, {
    address: '4, 2nd Main, Jayanagar',
    pincode: '560041',
    name: 'Vikram Shetty',
    phone: '91234 56783',
  });
  await page.getByRole('button', { name: 'Deliver here' }).click();
  await expect(page.getByText(`Buying for ${firm}, GSTIN ${gstin}`)).toBeVisible();
  await page.getByRole('radio', { name: /^Trade credit from/ }).check();
  await shot(
    'Pay with your credit line',
    'At checkout, choose trade credit as the way to pay. Nothing is charged to you now: the lender pays the order, and you repay the lender on its terms.',
    { fullPage: true },
  );
  await page.getByRole('button', { name: 'Place the order and pay' }).click();
  await expect(page).toHaveURL(/\/account\/orders\/chk_[0-9A-Z]{26}\?notice=lender_paying/);
  await expect(page.getByRole('heading', { name: /^Your lender is paying ₹/ })).toBeVisible();
  await shot(
    'The lender pays the order',
    'The order waits briefly while the lender sends the money. It then goes ahead like any paid order.',
  );

  // The stand-in lender's transfer funds the order's holds: it is paid like any order.
  await act(page, /^Stand-in lender: send the transfer/);
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole('heading', { name: /^Your lender is paying/ })).toHaveCount(0, {
      timeout: 2_000,
    });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });

  await page.goto('/account/trade/credit');
  await expect(async () => {
    await page.reload();
    await expect(page.locator('[data-slot="trade-credit-drawdowns"]')).toContainText(
      'Paid by the lender',
      { timeout: 2_000 },
    );
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await expect(page.locator('[data-slot="trade-credit-line"]')).toContainText('You owe the lender');
  await shot(
    'See what you owe',
    'The credit page lists each order the lender paid and what the business owes the lender, so repayments are never a surprise.',
    { fullPage: true },
  );
});
