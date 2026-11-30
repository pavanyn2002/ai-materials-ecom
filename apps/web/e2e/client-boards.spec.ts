// R2-21's client boards (docs/design/client-boards.md §8), the plan's verify: a designer whose firm
// buys at a trade tier builds a board of five with quantities, prices it for the client with a
// margin (the client sees only the client price), shares it to the client's email; the client
// opens the link, signs in with the emailed code and approves three of the five; the designer puts
// the approved three in their cart, which holds them at trade prices. The client's page never
// shows the trade price. Axe finds no serious violation, and nothing is wider than the phone.
//
// Needs the local stack after the smoke run (global setup): the smoke seller and its Bengaluru
// location, the smoke category. Made as trade.spec.ts makes its tile, for five tiles.
import AxeBuilder from '@axe-core/playwright';
import { devices, expect, test, type Page } from '@playwright/test';
import {
  cachedSellerToken,
  codeFor,
  coreApi,
  identityApi,
  mailMark,
  signIn,
  staffToken,
} from './stack';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const TIER = 'e2e_board';
const TILES = [1, 2, 3, 4, 5].map((n) => ({
  slug: `e2e-board-tile-${n}`,
  sku: `E2E-BRD-TILE-${n}`,
  title: `Board tile ${n}`,
  // As the per-thing controls name it (itemLabel): the title and its variant.
  label: `Board tile ${n} (E2E-BRD-TILE-${n})`,
}));
const QUANTITY = 2;
/** Each tile's variant, for the cart's lines. */
const variants = new Map<string, string>();

async function accessible(page: Page) {
  // Reduced motion, so text is not read halfway through its entrance (ui-direction.md §6).
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `page wider than the screen by ${overflow}px`).toBeLessThanOrEqual(0);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  const serious = results.violations.filter(
    (v) => v.impact === 'serious' || v.impact === 'critical',
  );
  expect(
    serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
  ).toEqual([]);
}

/** A company's PAN (fourth letter C) and its Karnataka GSTIN, new each run. */
function firmIds() {
  const letter = () => String.fromCharCode(65 + Math.floor(Math.random() * 26));
  const digits = String(1000 + Math.floor(Math.random() * 8000));
  const pan = `${letter()}${letter()}${letter()}C${letter()}${digits}${letter()}`;
  return { pan, gstin: `29${pan}1Z5` };
}

/** The tier at 10% off, and the smoke seller's located offer of each tile at ₹1,000 a box. */
test.beforeAll(async () => {
  test.setTimeout(240_000);
  const ops = coreApi(await staffToken());
  const now = new Date().toISOString();
  await ops.POST('/admin/pricing/tax-rates', {
    body: { code: '69072100', rateBps: 1800, effectiveFrom: now },
  });
  const tier = await ops.POST('/admin/pricing/trade-tiers', {
    body: { tier: TIER, scope: 'default', discountBps: 1000, effectiveFrom: now },
  });
  expect(tier.response.status, JSON.stringify(tier.error)).toBe(201);
  const categories = (await ops.GET('/admin/catalogue/categories')).data?.categories ?? [];
  const categoryId = categories.find((c) => c.slug === 'smoke-site-materials')?.id;
  expect(categoryId, 'the smoke run’s category').toBeTruthy();
  const imported = await ops.POST('/admin/catalogue/import', {
    body: {
      dryRun: false,
      products: TILES.map((t) => ({
        categoryId: categoryId!,
        slug: t.slug,
        title: t.title,
        brand: 'E2E',
        description: 'Made by the client boards spec: one seller’s located offer.',
        hsn: '69072100',
        attributes: {},
        imageIds: [],
        variants: [{ sku: t.sku, attributes: {} }],
      })) as never,
    },
  });
  const results = imported.data?.results ?? [];
  expect(
    results.map((r) => Boolean(r.productId)),
    JSON.stringify(imported.error),
  ).toEqual(TILES.map(() => true));
  const seller = await cachedSellerToken();
  const orgId = (await identityApi(seller).GET('/v1/me')).data?.activeOrgId;
  expect(orgId, 'the smoke seller’s organisation').toBeTruthy();
  const api = coreApi(seller);
  const path = { params: { path: { orgId: orgId! } } };
  const location = (await api.GET('/v1/orgs/{orgId}/locations', path)).data?.locations.find(
    (l) => l.code === 'SMK-BLR-1',
  );
  expect(location, 'SMK-BLR-1, made by the smoke run').toBeTruthy();
  for (const [n, result] of results.entries()) {
    const id = result.productId!;
    const detail = (await ops.GET('/admin/catalogue/products/{id}', { params: { path: { id } } }))
      .data!;
    if (detail.product.status !== 'active') {
      await ops.POST('/admin/catalogue/products/{id}/status', {
        params: { path: { id } },
        body: { status: 'active' },
      });
    }
    const variantId = detail.product.variants[0]!.id;
    variants.set(TILES[n]!.slug, variantId);
    const saved = await api.PUT('/v1/orgs/{orgId}/offers', {
      ...path,
      body: { variantId, locationId: location!.id, pricePaise: '100000', unit: 'BOX', stock: 500 },
    });
    expect(saved.data, JSON.stringify(saved.error)).toBeTruthy();
  }
});

test('a designer’s client approves three of five things, which go in the cart at trade prices @materials', async ({
  page,
  browser,
}) => {
  const ops = coreApi(await staffToken());
  const run = Date.now();
  const email = `boards-${run}@example.com`;
  const clientEmail = `client-${run}@example.com`;
  const firm = `E2E Board Studio ${run} Private Limited`;
  const boardName = `Living room ${run}`;
  const { pan, gstin } = firmIds();

  // The designer's firm, verified on the tier through the API (the queue's screen is Ops').
  await signIn(page, email);
  await page.goto('/account/trade');
  await page.getByLabel('Legal name of the business').fill(firm);
  await page.getByLabel('What it is').selectOption('private_limited');
  await page.getByLabel('What it does').selectOption('interior_designer');
  await page.getByLabel('The business’s PAN').fill(pan);
  await page.getByRole('textbox', { name: 'GSTIN' }).fill(gstin);
  await page.getByLabel('Address', { exact: true }).fill('7 Lavelle Road');
  await page.getByLabel('City').fill('Bengaluru');
  await page.getByLabel('State code').fill('KA');
  await page.getByLabel('PIN code').fill('560001');
  await page.getByRole('button', { name: 'Apply for a trade account' }).click();
  await expect(page).toHaveURL(/notice=trade_sent/);
  const listed = await ops.GET('/admin/network/parties', {
    params: { query: { kind: 'trade_buyer', status: 'in_review', q: firm } },
  });
  const firmOrgId = listed.data?.parties[0]?.orgId;
  expect(firmOrgId, JSON.stringify(listed.error ?? listed.data)).toBeTruthy();
  const approved = await ops.POST('/admin/network/parties/{orgId}/decision', {
    params: { path: { orgId: firmOrgId! } },
    body: { decision: 'approve', note: 'PAN and GSTIN checked.', tradeTier: TIER },
  });
  expect(approved.data?.party.tradeTier, JSON.stringify(approved.error)).toBe(TIER);

  // The cart is bought for the firm, so the board prices at its tier (C2) and the link keeps it.
  await page.goto('/cart');
  await page.getByLabel(new RegExp(`^${firm} · GSTIN ${gstin}`)).check();
  await page.getByRole('button', { name: 'Price the cart for this' }).click();
  await expect(page).toHaveURL(/cart=buyer_business/);

  // The five things saved on a board (as "Save to board" does, through the API).
  const session = (await page.context().cookies()).find((c) => c.name === 'web_session')!.value;
  const made = await coreApi(session).POST('/v1/me/boards', {
    body: { name: boardName, items: TILES.map((t) => ({ productSlug: t.slug, sku: t.sku })) },
  });
  expect(made.data?.skipped, JSON.stringify(made.error)).toEqual([]);
  const boardId = made.data!.board.id;
  const itemOf = new Map(made.data!.board.items.map((i) => [i.productSlug, i.id]));

  // Each thing's quantity on the board page, one spec, then the margin and the client's view.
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
  // ₹1,000 less the tier's 10% at trade; 20% on that, before GST, for the client.
  for (const tile of TILES) {
    await expect(priceRow(tile.title)).toContainText('₹900');
    await expect(priceRow(tile.title)).toContainText('₹1,080');
  }
  await accessible(page);

  // Shared to the client's email: the link is shown this once.
  await page.getByLabel('Your client’s mobile number or email').fill(clientEmail);
  await page.getByRole('button', { name: 'Share with your client' }).click();
  const linkField = page.getByLabel('Link to this board');
  await expect(linkField).toHaveValue(/\/b\/[A-Za-z0-9_-]{43}$/);
  const link = new URL(await linkField.inputValue()).pathname;

  const client = await browser.newContext({ ...devices['Pixel 7'], baseURL: WEB });
  try {
    const theirs = await client.newPage();
    const main = theirs.locator('main');
    // Signed out: the board at the client price only, and a way to sign in and come back.
    await theirs.goto(link);
    await expect(theirs.getByRole('heading', { level: 1, name: boardName })).toBeVisible();
    await expect(main.getByText('Your price: ₹1,080 each, before GST')).toHaveCount(TILES.length);
    await expect(main).toContainText('Matt, the floor');
    await expect(main).not.toContainText('₹900');
    await expect(main).not.toContainText('Trade price');
    await accessible(theirs);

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
    // A new account declares its holder is 18 or over (dpdp-loose-ends.md A1).
    await theirs.getByRole('checkbox', { name: 'I am 18 or over' }).check();
    await theirs.getByRole('button', { name: 'Sign in' }).click();
    await expect(theirs).toHaveURL(new RegExp(`${link}$`));

    // Verified: three approved, two rejected, one with a comment (C4).
    for (const [n, tile] of TILES.entries()) {
      const tileBox = theirs.locator(`[id="item-${itemOf.get(tile.slug)}"]`);
      const approve = n < 3;
      if (n === 3) {
        await tileBox.getByLabel(`Comment on ${tile.label} (optional)`).fill('Too glossy for us');
      }
      await tileBox
        .getByRole('button', { name: `${approve ? 'Approve' : 'Reject'} ${tile.label}` })
        .click();
      await expect(
        tileBox.getByText(approve ? 'You approved this' : 'You rejected this'),
      ).toBeVisible();
    }
    await expect(main).not.toContainText('₹900');
    await expect(main).not.toContainText('Trade price');
    await accessible(theirs);
  } finally {
    await client.close();
  }

  // The designer sees the answers and the price the client saw, then fills the cart (C5).
  await page.goto(`/account/boards/${boardId}`);
  await expect(prices.locator('td[data-answer="approved"]')).toHaveCount(3);
  await expect(prices.locator('td[data-answer="rejected"]')).toHaveCount(2);
  await expect(priceRow(TILES[3]!.title)).toContainText('Too glossy for us');
  await expect(priceRow(TILES[0]!.title)).toContainText('Saw ₹1,080, your client price');
  await expect(page.locator('[data-slot="client-link"]')).toContainText('Opened');
  await accessible(page);
  await page.getByRole('button', { name: 'Add approved items to my cart' }).click();
  await expect(page).toHaveURL(/\/cart\?cart=board_converted$/);
  await expect(page.locator('[data-slot="cart-line-trade"]')).toHaveCount(3);
  for (const trade of await page.locator('[data-slot="cart-line-trade"]').all()) {
    await expect(trade).toHaveText('Trade price, 10% off');
  }
  // 3 things × 2 boxes at ₹1,000 less 10%: ₹600 off before GST.
  await expect(page.locator('[data-slot="cart-summary-money"]')).toContainText('₹600');
  const cart = (await coreApi(session).GET('/v1/cart')).data!;
  expect(cart.lines.map((l) => [l.variantId, l.quantity]).sort()).toEqual(
    TILES.slice(0, 3)
      .map((t) => [variants.get(t.slug)!, QUANTITY])
      .sort(),
  );
  await accessible(page);
});
