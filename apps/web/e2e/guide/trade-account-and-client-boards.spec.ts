// The guide's trade flow for designers: a designer applies for a trade account for their firm,
// Ops verify it on a tier, the cart is priced for the firm, a board of three tiles is priced for
// a client with a margin and shared; the client opens the link, signs in and approves two of the
// three; the designer puts the approved two in the cart at trade prices. Derived from
// trade.spec.ts (the application and the verified page) and client-boards.spec.ts (the tier, the
// smoke seller's offers, the board, the client's answers and the cart), with three tiles instead
// of five.
import { devices, expect, test } from '@playwright/test';
import { cachedSellerToken, codeFor, coreApi, mailMark, signIn, staffToken } from '../stack';
import {
  attemptArea,
  fillTradeForm,
  firmIds,
  guide,
  liveProducts,
  offerAt,
  verifyFirm,
  WEB,
} from './guide-kit';

const TIER = 'studio_gold';
const TILES = [
  { slug: 'guide-board-terrazzo', sku: 'GD-BRD-1', title: 'Terrazzo floor tile' },
  { slug: 'guide-board-kota', sku: 'GD-BRD-2', title: 'Kota stone floor tile' },
  { slug: 'guide-board-athangudi', sku: 'GD-BRD-3', title: 'Athangudi patterned tile' },
].map((t) => ({
  ...t,
  description: 'A floor tile from one seller’s Bengaluru warehouse.',
  // As the per-thing controls name it (itemLabel): the title and its variant.
  label: `${t.title} (${t.sku})`,
}));
const QUANTITY = 2;

test('a designer’s trade account, a board priced for a client, approved and carted @materials', async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  const shot = guide(page, 'trade-account-and-client-boards');
  const staff = await staffToken();
  const ops = coreApi(staff);
  const now = new Date().toISOString();
  const tier = await ops.POST('/admin/pricing/trade-tiers', {
    body: { tier: TIER, scope: 'default', discountBps: 1000, effectiveFrom: now },
  });
  expect(tier.response.status, JSON.stringify(tier.error)).toBe(201);
  const seller = await cachedSellerToken();
  for (const { variantId } of await liveProducts(ops, TILES)) {
    await offerAt(seller, 'SMK-BLR-1', variantId, '100000');
  }

  const run = Date.now();
  const { pan, gstin } = firmIds();
  const firm = `Iyer Interiors ${attemptArea()} Private Limited`;
  const clientEmail = `ananya.client.${run}@example.com`;
  const boardName = 'Ananya’s living room';

  // The application (trade.spec.ts).
  await signIn(page, `priya.iyer.${run}@example.com`);
  await page.goto('/account/trade');
  await expect(page.getByRole('heading', { level: 1, name: 'Trade account' })).toBeVisible();
  await fillTradeForm(page, { name: firm, pan, gstin, address: '7 Lavelle Road' });
  await shot(
    'Apply for a trade account',
    'Designers, architects and contractors can buy for their business at trade prices. Give the business’s legal name, PAN, GSTIN and address.',
    { fullPage: true },
  );
  await page.getByRole('button', { name: 'Apply for a trade account' }).click();
  await expect(page).toHaveURL(/notice=trade_sent/);
  await expect(page.getByRole('heading', { name: 'We are checking your business' })).toBeVisible();
  await shot(
    'Wait for the check',
    'The platform checks the business’s PAN and GSTIN. You can keep shopping meanwhile; trade prices apply once it is verified.',
  );

  await verifyFirm(staff, firm, TIER);
  await page.reload();
  await expect(page.getByRole('heading', { name: /^Verified, on the .* tier$/ })).toBeVisible();
  await shot(
    'Your business is verified',
    'Once verified, the business has a trade tier, which sets its discount on materials.',
  );

  // The cart is bought for the firm, so the board prices at its tier (client-boards.spec.ts).
  await page.goto('/cart');
  await page.getByLabel(new RegExp(`^${firm} · GSTIN ${gstin}`)).check();
  await page.getByRole('button', { name: 'Price the cart for this' }).click();
  await expect(page).toHaveURL(/cart=buyer_business/);

  const session = (await page.context().cookies()).find((c) => c.name === 'web_session')!.value;
  const made = await coreApi(session).POST('/v1/me/boards', {
    body: { name: boardName, items: TILES.map((t) => ({ productSlug: t.slug, sku: t.sku })) },
  });
  expect(made.data?.skipped, JSON.stringify(made.error)).toEqual([]);
  const boardId = made.data!.board.id;
  const itemOf = new Map(made.data!.board.items.map((i) => [i.productSlug, i.id]));

  await page.goto(`/account/boards/${boardId}`);
  await expect(page.getByRole('heading', { level: 1, name: boardName })).toBeVisible();
  const prices = page.locator('[data-slot="client-prices"]');
  const priceRow = (title: string) => prices.locator('tbody tr', { hasText: title });
  for (const tile of TILES) {
    await page.getByLabel(`Quantity of ${tile.label}`, { exact: true }).fill(String(QUANTITY));
    if (tile === TILES[0]) {
      await page.getByLabel(`Spec for ${tile.label}`, { exact: true }).fill('Matt, the floor');
    }
    await page.getByRole('button', { name: `Save ${tile.label}`, exact: true }).click();
    await expect(priceRow(tile.title)).toContainText(`Quantity ${QUANTITY}`);
  }
  await page.getByLabel('Your margin (%)').fill('20');
  await page.getByLabel('Your client sees').selectOption('client');
  await page.getByRole('button', { name: 'Save the prices' }).click();
  await expect(page).toHaveURL(/board=priced/);
  for (const tile of TILES) {
    await expect(priceRow(tile.title)).toContainText('₹900');
    await expect(priceRow(tile.title)).toContainText('₹1,080');
  }
  await shot(
    'Price a board for your client',
    'Collect the things you propose on a board, with quantities and notes, then add your margin: your client sees only their price, never your trade price. On a phone, scroll the price table sideways to see your client’s price beside your trade price.',
    { target: page.locator('section#for-client') },
  );

  await page.getByLabel('Your client’s mobile number or email').fill(clientEmail);
  await page.getByRole('button', { name: 'Share with your client' }).click();
  const linkField = page.getByLabel('Link to this board');
  await expect(linkField).toHaveValue(/\/b\/[A-Za-z0-9_-]{43}$/);
  const link = new URL(await linkField.inputValue()).pathname;
  await shot(
    'Share it with your client',
    'Send the board to your client’s phone or email. The link is shown once, so you can also pass it on yourself.',
    { target: page.locator('section[aria-labelledby="share-board-title"]') },
  );

  const client = await browser.newContext({ ...devices['Pixel 7'], baseURL: WEB });
  try {
    const theirs = await client.newPage();
    const main = theirs.locator('main');
    await theirs.goto(link);
    await expect(theirs.getByRole('heading', { level: 1, name: boardName })).toBeVisible();
    await expect(main.getByText('Your price: ₹1,080 each, before GST')).toHaveCount(TILES.length);
    await expect(main).not.toContainText('₹900');
    await shot(
      'Your client opens the board',
      'Your client sees each item with their price and your notes, on their own phone, without needing an account to look.',
      { page: theirs, fullPage: true },
    );

    await theirs
      .getByRole('link', { name: 'Sign in with the phone or email this board was sent to' })
      .click();
    await theirs.getByLabel('Email address or mobile number').fill(clientEmail);
    const seen = await mailMark(clientEmail);
    await theirs.getByRole('button', { name: 'Send code' }).click();
    await expect(theirs.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
    await theirs
      .getByRole('textbox', { name: 'Code', exact: true })
      .fill(await codeFor(clientEmail, seen));
    await theirs.getByRole('checkbox', { name: 'I am 18 or over' }).check();
    await theirs.getByRole('button', { name: 'Sign in' }).click();
    await expect(theirs).toHaveURL(new RegExp(`${link}$`));

    for (const [n, tile] of TILES.entries()) {
      const tileBox = theirs.locator(`[id="item-${itemOf.get(tile.slug)}"]`);
      const approve = n < 2;
      if (!approve) {
        await tileBox.getByLabel(`Comment on ${tile.label} (optional)`).fill('Too busy for us');
      }
      await tileBox
        .getByRole('button', { name: `${approve ? 'Approve' : 'Reject'} ${tile.label}` })
        .click();
      await expect(
        tileBox.getByText(approve ? 'You approved this' : 'You rejected this'),
      ).toBeVisible();
    }
    await expect(main).not.toContainText('₹900');
    await shot(
      'Your client approves or rejects each item',
      'Once signed in with the phone or email the board was sent to, your client approves or rejects each item, with a comment if they like.',
      { page: theirs, fullPage: true },
    );
  } finally {
    await client.close();
  }

  await page.goto(`/account/boards/${boardId}`);
  await expect(prices.locator('td[data-answer="approved"]')).toHaveCount(2);
  await expect(prices.locator('td[data-answer="rejected"]')).toHaveCount(1);
  await expect(priceRow(TILES[2]!.title)).toContainText('Too busy for us');
  // The price table scrolls sideways on a phone: scroll it to its last columns, the client's price
  // and answer, as the reader would.
  await prices.locator('..').evaluate((box) => {
    box.scrollLeft = box.scrollWidth;
  });
  await shot(
    'See your client’s answers',
    'Back on your board, the price table shows your client’s answer to each item, their comments and the price they saw. On a phone the table scrolls sideways; here it is scrolled across to the answers.',
    { target: page.locator('section#for-client') },
  );
  await page.getByRole('button', { name: 'Add approved items to my cart' }).click();
  await expect(page).toHaveURL(/\/cart\?cart=board_converted$/);
  await expect(page.locator('[data-slot="cart-line-trade"]')).toHaveCount(2);
  for (const trade of await page.locator('[data-slot="cart-line-trade"]').all()) {
    await expect(trade).toHaveText('Trade price, 10% off');
  }
  // 2 things × 2 boxes at ₹1,000 less 10%: ₹400 off before GST.
  await expect(page.locator('[data-slot="cart-summary-money"]')).toContainText('₹400');
  await shot(
    'Buy the approved items at trade prices',
    'One tap puts the approved items in your cart, priced for your business at its trade discount.',
    { fullPage: true },
  );
});
