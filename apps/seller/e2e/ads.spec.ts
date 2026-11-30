// R3-05 (docs/design/sponsored-placement.md §10): a seller's owner writes a sponsored campaign in
// Seller Hub and sends it for review; it and two more (the same seller's second, another seller's)
// are approved by Ops; a shopper's search on the storefront shows at most two sponsored results,
// one per seller, each labelled "Sponsored"; a click lands on the product and is counted; Ops
// suspend the other seller's campaign and its result stops showing. Needs the local stack with
// search (`docker compose --profile search up -d`, `pnpm db:reset`, `pnpm dev`); skipped without.
import { expect, test, type Browser, type Page } from '@playwright/test';
import {
  aggregator,
  coreApi,
  eventually,
  fitsEveryWidth,
  identityApi,
  noSeriousViolations,
  paymentsService,
  sessionOf,
  signUp,
  staffToken,
  untilEligible,
} from './stack';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const SEARCH = process.env.SEARCH_URL ?? 'http://localhost:4006';
const SELLER_HUB = process.env.SELLER_URL ?? 'http://localhost:3002';
const RUN = Date.now().toString(36).toUpperCase();
/** The one word every product of the run has, and the campaigns bid on. */
const WORD = `adsword${RUN.toLowerCase()}`;
const CATEGORY = `E2E Ads ${RUN}`;

async function act(page: Page, button: string | RegExp, notice: string) {
  await page.getByRole('button', { name: button }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]notice=${notice}`));
  await expect(page).not.toHaveURL(/[?&]error=/);
}

/** Ops' catalogue: a category and three published boards that share the run's word. */
async function catalogue(staff: string) {
  const api = coreApi(staff);
  const category = await api.POST('/admin/catalogue/categories', {
    body: { slug: `e2e-ads-${RUN.toLowerCase()}`, name: CATEGORY } as never,
  });
  expect(category.response.status, JSON.stringify(category.error)).toBe(201);
  const categoryId = category.data!.id;
  await api.POST('/admin/pricing/tax-rates', {
    body: { code: '4412', rateBps: 1800, effectiveFrom: new Date().toISOString() },
  });
  const variants: string[] = [];
  for (const letter of ['a', 'b', 'c']) {
    const made = await api.POST('/admin/catalogue/products', {
      body: {
        categoryId,
        slug: `e2e-ads-${RUN.toLowerCase()}-${letter}`,
        title: `Marine Board ${WORD} ${letter.toUpperCase()}`,
        brand: 'E2E Boards',
        description: 'A board for the sponsored placement test.',
        hsn: '4412',
        attributes: {},
        variants: [{ sku: `E2EAD${RUN}-${letter.toUpperCase()}`, attributes: {} }],
      } as never,
    });
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    const published = await api.POST('/admin/catalogue/products/{id}/status', {
      params: { path: { id: made.data!.product.id } },
      body: { status: 'active' },
    });
    expect(published.data, JSON.stringify(published.error)).toBeTruthy();
    variants.push(made.data!.product.variants[0]!.id as string);
  }
  return { categoryId, variants };
}

/** A verified seller with a shop in Bengaluru, the category approved and a payout account. */
async function seller(page: Page, staff: string, categoryId: string, who: string) {
  await signUp(page, `ads-${who}-${RUN.toLowerCase()}@example.com`);
  await page.getByLabel('Business name').fill(`E2E Ads ${who} ${RUN}`);
  await act(page, 'Set up the business', 'org_created');
  await page
    .getByLabel('Legal name (as on your PAN)')
    .fill(`E2E Ads ${who} ${RUN} Private Limited`);
  await page.getByLabel('Business type').selectOption('private_limited');
  await page.getByLabel('PAN', { exact: true }).fill('AABCE1234F');
  await page.getByLabel('GSTIN').fill('29AABCE1234F1Z5');
  await page.getByLabel('Building and street').fill('22 Hosur Road');
  await page.getByLabel('City').fill('Bengaluru');
  await page.getByLabel('State code').fill('KA');
  await page.getByLabel('PIN code').fill('560068');
  await act(page, 'Save and check PAN and GST', 'application_saved');
  const token = await sessionOf(page);
  const orgId = (await identityApi(token).GET('/v1/me')).data!.activeOrgId!;
  const location = await coreApi(token).POST('/v1/orgs/{orgId}/locations', {
    params: { path: { orgId } },
    body: {
      code: 'SHOP-1',
      name: 'Hosur Road warehouse',
      line1: '22 Hosur Road',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560068',
      pickupContact: { name: 'Dispatch desk', phone: '9876543210' },
    },
  });
  expect(location.response.status, JSON.stringify(location.error)).toBe(201);
  await page.goto('/categories');
  const row = page.getByRole('row', { name: new RegExp(CATEGORY) });
  await row.getByText(`Ask for ${CATEGORY}`).click();
  await act(page, `Ask to sell in ${CATEGORY}`, 'category_requested');
  await page.goto('/onboarding');
  await act(page, 'Send the application', 'application_submitted');
  const approved = await coreApi(staff).POST('/admin/network/parties/{orgId}/decision', {
    params: { path: { orgId } },
    body: { decision: 'approve', note: 'E2E: GST registration and references checked.' },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
  const allowed = await coreApi(staff).POST(
    '/admin/network/parties/{orgId}/categories/{categoryId}/decision',
    {
      params: { path: { orgId, categoryId } },
      body: { decision: 'approve', note: 'E2E: the range fits the category.' },
    },
  );
  expect(allowed.data?.status, JSON.stringify(allowed.error)).toBe('approved');
  await page.goto('/onboarding');
  await page
    .getByLabel('Email for payout notices')
    .fill(`ads-payouts-${who}-${RUN.toLowerCase()}@example.com`);
  await page.getByLabel('Account number').fill('000123456789');
  await page.getByLabel('IFSC').fill('HDFC0001234');
  await act(page, 'Open the payout account', 'payout_opened');
  const payments = await paymentsService();
  const account = await payments.GET('/v1/sub-merchants/{partyRef}', {
    params: { path: { partyRef: orgId } },
  });
  if (account.data && account.data.status !== 'activated') {
    await aggregator({
      type: 'submerchant.updated',
      providerAccountRef: account.data.providerAccountRef,
      status: 'activated',
    });
  }
  // Offers saved before core-api sees the activation would stay out of Search, and the auction.
  await untilEligible(token, orgId);
  return { token, orgId, locationId: location.data!.id };
}

async function offer(
  shop: { token: string; orgId: string; locationId: string },
  variantId: string,
): Promise<string> {
  const saved = await coreApi(shop.token).PUT('/v1/orgs/{orgId}/offers', {
    params: { path: { orgId: shop.orgId } },
    body: {
      variantId,
      locationId: shop.locationId,
      pricePaise: '120000',
      unit: 'BOX',
      stock: 40,
    } as never,
  });
  expect(saved.response.status, JSON.stringify(saved.error)).toBe(200);
  return saved.data!.offer.id;
}

/** Ops approve a campaign waiting for review, by its name. */
async function approve(staff: string, name: string): Promise<string> {
  const queue = await coreApi(staff).GET('/admin/ads/campaigns', {
    params: { query: { status: 'review' } },
  });
  const campaign = queue.data?.campaigns.find((c) => c.name === name);
  expect(campaign, `${name} waits for review`).toBeTruthy();
  const done = await coreApi(staff).POST('/admin/ads/campaigns/{id}/review', {
    params: { path: { id: campaign!.id } },
    body: {
      decision: 'approve',
      note: 'E2E: the words fit the boards.',
      version: campaign!.version,
    },
  });
  expect(done.data?.status, JSON.stringify(done.error)).toBe('active');
  return campaign!.id;
}

/** The organic results list; exact, as "Sponsored results" also holds the word. */
function organicResults(page: Page) {
  return page.getByRole('list', { name: 'Results', exact: true }).getByRole('listitem');
}

/**
 * What a shopper's search shows: each sponsored card's title and its label, and how many organic
 * results. The page is server-rendered, so each look is a new load.
 */
async function sponsoredOnStorefront(browser: Browser) {
  const shopper = await browser.newPage();
  await shopper.goto(`${WEB}/search?q=${WORD}`);
  const cards = shopper.locator('[data-slot="sponsored-card"]');
  const titles = await cards.locator('[data-slot="card-title"]').allTextContents();
  const labels = await cards.locator('[data-slot="sponsored-label"]').allTextContents();
  const organic = await organicResults(shopper).count();
  return { shopper, titles, labels, organic };
}

test('a seller’s campaign shows labelled, at most two a page, and stops when Ops suspend another @materials', async ({
  page,
  browser,
}) => {
  const searchUp = await fetch(`${SEARCH}/v1/health`).then(
    (r) => r.ok,
    () => false,
  );
  test.skip(!searchUp, 'Search is not running (docker compose --profile search up -d).');
  const staff = await staffToken();
  const { categoryId, variants } = await catalogue(staff);
  const one = await seller(page, staff, categoryId, 'one');
  await offer(one, variants[0]!);
  const boardC = await offer(one, variants[2]!);

  // The owner writes the campaign in Seller Hub and sends it for review.
  await page.goto('/ads');
  await expect(page.getByRole('heading', { name: 'Sponsored ads', level: 1 })).toBeVisible();
  await expect(page.getByText('No campaign yet')).toBeVisible();
  await page.getByLabel('Campaign name').fill('Board week');
  await page.getByLabel(new RegExp(`Marine Board ${WORD} A`)).check();
  await page.getByLabel(/^Keywords/).fill(WORD);
  await page.getByLabel('Bid per click for these keywords, ₹').fill('9');
  await page.getByLabel('Daily budget, ₹').fill('500');
  await act(page, 'Save the campaign', 'campaign_created');
  await expect(page.getByRole('row', { name: /Board week/ })).toContainText('Draft');
  // FS-07: the draft opens on its own page and changes there.
  await page.getByRole('link', { name: 'Board week' }).click();
  await expect(page.getByRole('heading', { name: 'Board week', level: 1 })).toBeVisible();
  await page.getByLabel('Daily budget, ₹').fill('600');
  await act(page, 'Save the draft', 'campaign_saved');
  await expect(page.getByText(/₹600 a day/)).toBeVisible();
  await noSeriousViolations(page);
  await page.goto('/ads');
  await act(page, 'Send for review Board week', 'campaign_submit');
  await expect(page.getByRole('row', { name: /Board week/ })).toContainText('In review');
  await noSeriousViolations(page);
  await fitsEveryWidth(page);

  // The same seller's second campaign, and another seller's, written through the same routes.
  const terms = (name: string, offerIds: string[], bid: string) => ({
    name,
    offerIds,
    dailyBudgetPaise: '50000',
    startsOn: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()),
    endsOn: null,
    keywords: [{ keyword: WORD, bidPaise: bid }],
    categories: [],
  });
  const second = await coreApi(one.token).POST('/v1/orgs/{orgId}/ads/campaigns', {
    params: { path: { orgId: one.orgId } },
    body: terms('Board C week', [boardC], '800'),
  });
  expect(second.response.status, JSON.stringify(second.error)).toBe(201);
  await coreApi(one.token).POST('/v1/orgs/{orgId}/ads/campaigns/{id}/status', {
    params: { path: { orgId: one.orgId, id: second.data!.id } },
    body: { move: 'submit', version: second.data!.version },
  });
  // Its own context (axe checks pages of contexts the test made, not browser.newPage's).
  const otherContext = await browser.newContext({ baseURL: SELLER_HUB });
  const otherPage = await otherContext.newPage();
  const two = await seller(otherPage, staff, categoryId, 'two');
  const boardB = await offer(two, variants[1]!);
  const theirs = await coreApi(two.token).POST('/v1/orgs/{orgId}/ads/campaigns', {
    params: { path: { orgId: two.orgId } },
    body: terms('Board B week', [boardB], '600'),
  });
  expect(theirs.response.status, JSON.stringify(theirs.error)).toBe(201);
  await coreApi(two.token).POST('/v1/orgs/{orgId}/ads/campaigns/{id}/status', {
    params: { path: { orgId: two.orgId, id: theirs.data!.id } },
    body: { move: 'submit', version: theirs.data!.version },
  });

  // Ops approve all three.
  await approve(staff, 'Board week');
  await approve(staff, 'Board C week');
  const theirId = await approve(staff, 'Board B week');

  // On a failure, say what the campaigns were (status, dates, bids, today's spend) and what
  // Search itself answers for the word.
  const campaignsNow = async () => {
    const campaigns = (
      (await coreApi(staff).GET('/admin/ads/campaigns', { params: { query: {} } })).data
        ?.campaigns ?? []
    )
      .filter((c) => c.name.endsWith('week'))
      .map((c) => [c.name, c.status, c.startsOn, c.endsOn, c.keywords, c.offerIds, c.today]);
    const search = await fetch(`${SEARCH}/v1/search/products?q=${WORD}&page=1`).then(
      async (r) => `${r.status} ${(await r.text()).slice(0, 1_500)}`,
      (e: unknown) => String(e),
    );
    return JSON.stringify({ campaigns, search });
  };

  // A shopper's search: at most two, one per seller, each labelled. The auction reads the offers
  // at once, while the organic index takes the other seller's offer from its event a little later.
  // The storefront keeps a search's answer for a minute (SEARCH_TTL_SECONDS) and then refreshes
  // it behind a stale one: an offer indexed just after the first look shows a minute or more on.
  let lastTitles: string[] = [];
  const seen = await eventually(
    'two sponsored results and all three organic',
    async () => {
      const view = await sponsoredOnStorefront(browser);
      lastTitles = [...view.titles, `organic ${view.organic}`];
      if (view.titles.length === 2 && view.organic === 3) return view;
      await view.shopper.close();
      return undefined;
    },
    150_000,
  ).catch(async (error: unknown) => {
    throw new Error(
      `${String(error)}; last ${JSON.stringify(lastTitles)}; ${await campaignsNow()}`,
    );
  });
  expect(seen.labels).toEqual(['Sponsored', 'Sponsored']);
  expect(
    seen.titles,
    seen.titles[0] === `Marine Board ${WORD} A` ? '' : await campaignsNow(),
  ).toEqual([`Marine Board ${WORD} A`, `Marine Board ${WORD} B`]);
  await expect(seen.shopper.getByRole('heading', { name: 'Sponsored' })).toBeVisible();
  // The organic results are all three, as without ads.
  await expect(organicResults(seen.shopper)).toHaveCount(3);

  // A click lands on the product's page and is counted against the campaign.
  await seen.shopper.locator('[data-slot="sponsored-card"]').first().click();
  await expect(seen.shopper).toHaveURL(new RegExp(`/products/e2e-ads-${RUN.toLowerCase()}-a`));
  await eventually('the click counted', async () => {
    const mine = await coreApi(one.token).GET('/v1/orgs/{orgId}/ads/campaigns', {
      params: { path: { orgId: one.orgId } },
    });
    const week = mine.data?.campaigns.find((c) => c.name === 'Board week');
    return week && week.today.clicks > 0 ? week : undefined;
  });
  await seen.shopper.close();

  // Ops suspend the other seller's campaign: its result stops showing.
  const listed = await coreApi(staff).GET('/admin/ads/campaigns', { params: { query: {} } });
  const version = listed.data!.campaigns.find((c) => c.id === theirId)!.version;
  const suspended = await coreApi(staff).POST('/admin/ads/campaigns/{id}/status', {
    params: { path: { id: theirId } },
    body: { move: 'suspend', reason: 'E2E: checking the stop.', version },
  });
  expect(suspended.data?.status, JSON.stringify(suspended.error)).toBe('suspended');
  await eventually('the suspended result gone', async () => {
    const view = await sponsoredOnStorefront(browser);
    await view.shopper.close();
    return view.titles.includes(`Marine Board ${WORD} B`) ? undefined : view;
  });
});
