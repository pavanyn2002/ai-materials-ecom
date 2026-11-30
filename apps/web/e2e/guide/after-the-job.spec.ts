// The guide's after-care flow: a warranty in the wallet and a claim on it followed to its end; then
// a yearly maintenance plan bought for the home, its first visit booked, done and approved. Whose
// warranty it is follows the edition (docs/design/editions.md §5 L13). With the shop (Combined,
// Materials) it is a delivered tile's, whose claim the seller accepts and resolves with a
// replacement; Materials stops there, for maintenance plans are Projects'. In Projects it is the
// workmanship warranty of a finished tile repair, whose claim the professional answers with a
// revisit that the customer confirms. Derived from warranties.spec.ts (Ops' warranty terms, the
// tile bought, delivered by the mock carrier, the claim, the seller's acceptance and the
// replacement), amc.spec.ts (Ops' plan of the smoke tile repair, buying it, a visit given its time,
// done by the demo vendor and approved) and reviews.spec.ts (a quick job booked on the site).
import { expect, test, type Page } from '@playwright/test';
import { bookAndPay } from '../journey';
import {
  cachedSellerToken,
  cachedVendorToken,
  carrierEvents,
  coreApi,
  customerSession,
  EDITION,
  identityApi,
  photo,
  revisitNow,
  staffToken,
  startNow,
} from '../stack';
import {
  acceptAndDeliver,
  deliverTo,
  guide,
  liveProducts,
  offerAt,
  ORG,
  payOnTestPage,
  PNG,
  WEB,
} from './guide-kit';

type Api = ReturnType<typeof coreApi>;

/** Goods warranties are the shop's; workmanship warranties and maintenance plans are Projects'. */
const HAS_SHOP = EDITION !== 'projects';
const HAS_PLANS = EDITION !== 'materials';

const TILE = {
  slug: 'guide-warranty-wall-tile',
  title: 'Glazed ceramic wall tile 300 x 600',
  sku: 'GD-WTY-1',
  description: 'A glossy wall tile for kitchens and bathrooms, with a year’s warranty.',
};
const TERMS = 'Manufacturing defects: cracks, warping and colour fade under normal use.';
/** The smoke run's tile repair, a quick job of the tiling service (scripts/smoke-quick-jobs.ts). */
const REPAIR = 'smoke-tile-repair';
const WORK_TERMS = 'Workmanship defects: loose, hollow or uneven tiles and failed grout.';
/** Unlike any other plan's name, so its card is found alone. */
const PLAN = 'Monthly floor care';
/** The package lists' cache (PACKAGES_TTL_SECONDS in src/lib/estimate.ts), plus a margin. */
const PRIME_TIMEOUT_MS = (300 + 60) * 1000;
/** Projects books, does and releases a whole quick job before step 1. */
const REPAIR_TIMEOUT_MS = 420_000;

/**
 * What the first five steps say and what the customer writes: about goods and their seller with
 * the shop, about work and the professional who did it in Projects. The steps' titles are the same
 * in every edition (they name the guide's files).
 */
const WORDS = HAS_SHOP
  ? {
      wallet:
        'Every product delivered with a warranty is added to your wallet on the day it arrives, with the date its cover ends. Nothing to register or keep on paper.',
      cover: 'A warranty’s page shows its terms, the order it came from and your documents.',
      wrong: 'Two tiles have hairline cracks across the glaze.',
      photo: 'cracks.png',
      claim:
        'Something wrong while it is covered? Say what is wrong and add photos. The claim goes to the seller, who must answer by a set date.',
      resolved:
        'When the seller accepts, the faulty goods are collected and a replacement delivered. The claim then shows as resolved.',
    }
  : {
      wallet:
        'When a project is handed over or a quick job is done, and its service has warranty terms, a workmanship warranty is added to your wallet, with the date its cover ends. Nothing to register or keep on paper.',
      cover:
        'A warranty’s page shows its terms, the project or job it came from and your documents.',
      wrong: 'Two of the new floor tiles have come loose near the balcony door.',
      photo: 'loose-tiles.png',
      claim:
        'Something wrong while it is covered? Say what is wrong and add photos. The claim goes to the professional who did the work, who must answer by a set date.',
      resolved:
        'The professional comes back to put the work right at no charge. Once you confirm it is fixed, the claim shows as resolved.',
    };

/** The smoke run's tile repair package. */
async function tileRepair(ops: Api) {
  const packages = (await ops.GET('/admin/catalogue/packages', { params: { query: {} } })).data
    ?.packages;
  const repair = packages?.find((p) => p.slug === REPAIR);
  expect(repair, 'the smoke run’s tile repair').toBeTruthy();
  return repair!;
}

/** Ops' monthly plan of the smoke tile repair, priced in Bengaluru (amc.spec.ts), made once. */
async function plan(ops: Api) {
  const plans = (await ops.GET('/admin/amc/plans')).data?.plans ?? [];
  if (plans.some((p) => p.name === PLAN && p.status === 'active')) return;
  const repair = await tileRepair(ops);
  const created = await ops.POST('/admin/amc/plans', {
    body: {
      name: PLAN,
      summary: 'Cracked or loose tiles repaired every month.',
      serviceCode: repair.serviceCode,
      packageId: repair.id,
      visitsPerYear: 12,
    },
  });
  expect(created.data, JSON.stringify(created.error)).toBeTruthy();
  const priced = await ops.PUT('/admin/amc/plans/{id}/prices/{city}', {
    params: { path: { id: created.data!.id, city: 'Bengaluru' } },
    body: { taxablePaise: '120000' },
  });
  expect(priced.data, JSON.stringify(priced.error)).toBeTruthy();
  const published = await ops.PUT('/admin/amc/plans/{id}', {
    params: { path: { id: created.data!.id } },
    body: { version: priced.data!.version, status: 'active' },
  });
  expect(published.data?.status, JSON.stringify(published.error)).toBe('active');
}

/** The tile on sale with Ops' warranty terms, as its page saves them (warranties.spec.ts). */
async function tileOnSale(ops: Api) {
  const [tile] = await liveProducts(ops, [TILE]);
  const productId = tile!.productId;
  const current = (
    await ops.GET('/admin/catalogue/products/{id}', { params: { path: { id: productId } } })
  ).data!;
  const terms = await ops.PUT('/admin/catalogue/products/{id}/warranty', {
    params: { path: { id: productId } },
    body: { version: current.product.version, warrantyMonths: 12, warrantyTerms: TERMS },
  });
  expect(terms.data?.product.warrantyMonths, JSON.stringify(terms.error)).toBe(12);
  await offerAt(await cachedSellerToken(), 'SMK-BLR-1', tile!.variantId, '100000');
}

/** Two boxes bought, paid, accepted by Ops and delivered (warranties.spec.ts `deliveredTile`). */
async function tileDelivered(page: Page, staff: string) {
  await page.goto(`/products/${TILE.slug}?quantity=2`);
  await page.getByRole('button', { name: /^Add 2 boxes to cart/ }).click();
  await expect(page.getByText('In your cart at this quantity.')).toBeVisible();
  await page.goto('/account/checkout');
  await expect(page.getByRole('heading', { name: 'Where should it be delivered?' })).toBeVisible();
  await deliverTo(page, {
    address: '12, 4th Cross, Indiranagar',
    pincode: '560038',
    name: 'Lakshmi Menon',
    phone: '91234 56783',
  });
  await page.getByRole('button', { name: 'Deliver here' }).click();
  await expect(page.getByRole('heading', { name: 'Delivering to' })).toBeVisible();
  await page.getByRole('button', { name: /^Pay ₹/ }).click();
  const checkoutId = await payOnTestPage(page);
  await acceptAndDeliver(staff, checkoutId);
}

/** The customer's home, where the work is done and the plan's visits happen (amc.spec.ts). */
async function saveHome(token: string) {
  const saved = await identityApi(token).POST('/v1/me/addresses', {
    body: {
      label: 'Home',
      line1: '3, 1st Main, Koramangala',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560038',
      contactName: 'Lakshmi Menon',
      contactPhone: '9123456784',
    },
  });
  expect(saved.data, JSON.stringify(saved.error)).toBeTruthy();
}

/** Ops confirm the demo vendor, who accepts and, its time come, completes with a proof photo. */
async function doneByVendor(ops: Api, jobId: string) {
  const assigned = await ops.POST('/admin/quick-jobs/{id}/assign', {
    params: { path: { id: jobId } },
    body: { vendorOrgId: ORG },
  });
  expect(assigned.data?.status, JSON.stringify(assigned.error)).toBe('assigned');
  const vendor = await cachedVendorToken();
  const took = await coreApi(vendor).POST('/v1/orgs/{orgId}/quick-jobs/{id}/accept', {
    params: { path: { orgId: ORG, id: jobId } },
  });
  expect(took.data?.status, JSON.stringify(took.error)).toBe('accepted');
  await startNow(jobId);
  const done = await coreApi(vendor).POST('/v1/orgs/{orgId}/quick-jobs/{id}/complete', {
    params: { path: { orgId: ORG, id: jobId } },
    body: { proofPhotoIds: [await photo(vendor, 'proof_photo', ORG, PNG)] },
  });
  expect(done.data?.status, JSON.stringify(done.error)).toBe('completed');
}

/**
 * Ops' workmanship warranty on the tile repair's service, as the service's page saves it
 * (warranties.md §2). Returns the way back to the terms it had.
 */
async function workmanshipTerms(ops: Api) {
  const { serviceCode } = await tileRepair(ops);
  const service = (await ops.GET('/admin/catalogue/services')).data?.services.find(
    (s) => s.code === serviceCode,
  );
  expect(service, 'the tile repair’s service').toBeTruthy();
  const { name, trade, sacCode, description, position } = service!;
  const save = async (terms: { warrantyMonths: number | null; warrantyTerms: string | null }) => {
    const saved = await ops.PUT('/admin/catalogue/services/{code}', {
      params: { path: { code: serviceCode } },
      body: { name, trade, sacCode, description, position, ...terms },
    });
    expect(saved.data?.warrantyMonths, JSON.stringify(saved.error)).toBe(terms.warrantyMonths);
  };
  await save({ warrantyMonths: 12, warrantyTerms: WORK_TERMS });
  return () =>
    save({ warrantyMonths: service!.warrantyMonths, warrantyTerms: service!.warrantyTerms });
}

/**
 * Projects' warranty: a tile repair booked for the home on the site, done by the demo vendor and
 * approved (reviews.spec.ts), while its service carries workmanship terms. The job's release
 * registers the warranty (warranties.md W1); the service then gets back the terms it had, so the
 * jobs of the flows that follow register none.
 */
async function repairUnderWarranty(page: Page, ops: Api, token: string) {
  const wallet = coreApi(token);
  await saveHome(token);
  const restore = await workmanshipTerms(ops);
  try {
    // Package lists are cached for five minutes and served stale while they refresh: a list read
    // before the smoke run made the repair has no page for it yet (public-site.spec.ts).
    await expect(async () => {
      const body = await (await fetch(`${WEB}/quick-jobs/${REPAIR}`)).text();
      expect(body).toContain('Choose a time');
    }).toPass({ timeout: PRIME_TIMEOUT_MS, intervals: [2_000, 5_000] });
    await page.goto(`/quick-jobs/${REPAIR}`);
    await page.getByRole('button', { name: 'Choose a time' }).click();
    await page.getByRole('button', { name: 'Hold this price' }).click();
    // The saved home is the first address offered, and chosen already.
    await page.getByRole('button', { name: 'Use this site' }).click();
    const jobId = await bookAndPay(page, 'first');
    // The payment page comes back before core-api has the payment: only a paid job is assigned.
    await expect(async () => {
      const job = await ops.GET('/admin/quick-jobs/{id}', { params: { path: { id: jobId } } });
      expect(job.data?.status, JSON.stringify(job.error)).toBe('paid');
    }).toPass({ timeout: 60_000, intervals: [500, 1_000, 2_000] });
    await doneByVendor(ops, jobId);
    const approved = await wallet.POST('/v1/quick-jobs/{id}/approve', {
      params: { path: { id: jobId } },
    });
    expect(approved.data, JSON.stringify(approved.error)).toBeTruthy();
    await expect(async () => {
      const { data } = await wallet.GET('/v1/warranties');
      expect(data?.warranties.length).toBe(1);
    }).toPass({ timeout: 90_000, intervals: [2_000] });
  } finally {
    await restore();
  }
}

/** The seller accepts; the carrier collects the goods and delivers the replacement. */
async function replaced(staff: string, wallet: Api, requestId: string) {
  const ops = coreApi(staff);
  const seller = await cachedSellerToken();
  const orgId = (await identityApi(seller).GET('/v1/me')).data!.activeOrgId!;
  const accepted = await coreApi(seller).POST('/v1/orgs/{orgId}/warranty-claims/{id}/accept', {
    params: { path: { orgId, id: requestId } },
    body: { quantity: 1 },
  });
  expect(accepted.data, JSON.stringify(accepted.error)).toMatchObject({ status: 'in_progress' });
  const returnId = accepted.data!.returnId!;
  const shipment = async (kind: string) => {
    const { data } = await ops.GET('/admin/logistics/shipments', {
      params: { query: { referenceId: returnId } },
    });
    return data?.shipments.find((s) => s.referenceKind === kind);
  };
  const pickup = await shipment('seller_order_return');
  expect(pickup, 'the pickup from the site').toBeTruthy();
  await carrierEvents(staff, pickup!.id, ['picked_up', 'delivered']);
  await expect(async () => {
    expect(await shipment('seller_order_replacement')).toBeTruthy();
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await carrierEvents(staff, (await shipment('seller_order_replacement'))!.id, [
    'picked_up',
    'delivered',
  ]);
  await expect(async () => {
    const { data } = await wallet.GET('/v1/service-requests/{id}', {
      params: { path: { id: requestId } },
    });
    expect(data?.status).toBe('resolved');
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
}

/**
 * A claim on work (warranties.md §3): the customer takes the professional's first free time for
 * the revisit, the demo vendor comes back and closes it with a proof photo, and the customer
 * confirms the fix. The customer's moves are their own page's, here through the API.
 */
async function putRight(wallet: Api, requestId: string) {
  const path = { params: { path: { id: requestId } } };
  const slots = await wallet.GET('/v1/service-requests/{id}/visit-slots', {
    params: { path: { id: requestId }, query: { days: 14 } },
  });
  const startsAt = slots.data?.starts[0];
  expect(startsAt, JSON.stringify(slots.error ?? slots.data)).toBeTruthy();
  const booked = await wallet.POST('/v1/service-requests/{id}/visit', {
    ...path,
    body: { startsAt: startsAt! },
  });
  expect(booked.data?.status, JSON.stringify(booked.error)).toBe('in_progress');
  await revisitNow(requestId);
  const vendor = await cachedVendorToken();
  const done = await coreApi(vendor).POST('/v1/orgs/{orgId}/service-requests/{id}/complete', {
    params: { path: { orgId: ORG, id: requestId } },
    body: { proofPhotoIds: [await photo(vendor, 'proof_photo', ORG, PNG)] },
  });
  expect(done.data?.status, JSON.stringify(done.error)).toBe('done');
  const confirmed = await wallet.POST('/v1/service-requests/{id}/confirm', path);
  expect(confirmed.data?.status, JSON.stringify(confirmed.error)).toBe('resolved');
  // The page shows the vendor's photo once Media has processed it.
  await expect(async () => {
    const { data } = await wallet.GET('/v1/service-requests/{id}', path);
    expect(data?.proofPhotos.length).toBeGreaterThan(0);
    expect(data!.proofPhotos.every((p) => p.url !== null)).toBe(true);
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
}

test('after the job: a warranty claim resolved, and a maintenance plan’s first visit', async ({
  page,
  context,
}) => {
  // Projects' warranty comes from a whole quick job, booked, done and released, before step 1.
  test.setTimeout(HAS_SHOP ? 300_000 : PRIME_TIMEOUT_MS + REPAIR_TIMEOUT_MS);
  const shot = guide(page, 'after-the-job');
  const staff = await staffToken();
  const ops = coreApi(staff);
  if (HAS_SHOP) await tileOnSale(ops);
  if (HAS_PLANS) await plan(ops);
  const token = await customerSession(context, `lakshmi.menon.${Date.now()}@example.com`, WEB);

  if (HAS_SHOP) await tileDelivered(page, staff);
  else await repairUnderWarranty(page, ops, token);

  const wallet = coreApi(token);
  await expect(async () => {
    const { data } = await wallet.GET('/v1/warranties');
    expect(data?.warranties.length).toBe(1);
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  const [warranty] = (await wallet.GET('/v1/warranties')).data!.warranties;
  // The tile's own title with the shop; in Projects the name of the service the work was.
  const title = HAS_SHOP ? TILE.title : warranty!.title;

  await page.goto('/account/warranties');
  await expect(page.getByRole('heading', { level: 1, name: 'Your warranties' })).toBeVisible();
  const rows = page.getByRole('list', { name: 'Warranties' }).getByRole('listitem');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Covered');
  await shot('Find your warranties in one place', WORDS.wallet);

  await rows.first().getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`/account/warranties/${warranty!.id}$`));
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await expect(page.getByText(HAS_SHOP ? TERMS : WORK_TERMS)).toBeVisible();
  await shot('Read what the warranty covers', WORDS.cover, { fullPage: true });

  await expect(page.getByRole('heading', { name: 'Ask for service' })).toBeVisible();
  await page.getByLabel('What is wrong?').fill(WORDS.wrong);
  await page
    .getByLabel(/Photos of what is wrong/)
    .setInputFiles({ name: WORDS.photo, mimeType: 'image/png', buffer: PNG });
  await expect(page.getByText(`${WORDS.photo}: uploaded`)).toBeVisible();
  await shot('Make a claim', WORDS.claim, { fullPage: true });
  await page.getByRole('button', { name: 'Send the claim' }).click();
  await expect(page).toHaveURL(/\/account\/service-requests\/srq_[0-9A-Z]{26}/);
  const requestId = page.url().split('/account/service-requests/')[1]!.split(/[?#]/)[0]!;
  // The page shows the photos as they stood when it loaded: wait for Media to process the claim's
  // photo (its link appears once ready), then reload, so the capture shows the photo itself.
  await expect(async () => {
    const { data } = await wallet.GET('/v1/service-requests/{id}', {
      params: { path: { id: requestId } },
    });
    expect(data?.photos.length).toBeGreaterThan(0);
    expect(data!.photos.every((p) => p.url !== null)).toBe(true);
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(title);
  await expect(page.getByText('Photo 1 (processing)')).toHaveCount(0);
  await shot(
    'Follow your claim',
    'The claim has its own page showing who is handling it and by when they must answer. Each step they take is added here as it happens.',
    { fullPage: true },
  );

  if (HAS_SHOP) await replaced(staff, wallet, requestId);
  else await putRight(wallet, requestId);
  await page.reload();
  await expect(page.getByText(/resolved/i).first()).toBeVisible();
  // The title names the guide's file in every edition; in Projects the work is put right.
  await shot('Get it replaced', WORDS.resolved, { fullPage: true });

  // Maintenance plans are Projects': the Materials guide ends with the claim.
  if (!HAS_PLANS) return;

  // A maintenance plan for the home (amc.spec.ts); in Projects the repair was done there.
  if (HAS_SHOP) await saveHome(token);
  await page.goto('/account/amc/new');
  await expect(page.getByRole('heading', { level: 1, name: 'Buy an AMC plan' })).toBeVisible();
  await page.getByLabel(/3, 1st Main, Koramangala/).check();
  await page.getByRole('button', { name: 'Show plans here' }).click();
  const card = page.getByRole('listitem').filter({ hasText: PLAN });
  await expect(card).toContainText('12 visits a year');
  await shot(
    'Choose a maintenance plan',
    'A maintenance plan covers regular visits for a year at a fixed price. Choose your home to see the plans offered there, each visit’s share and the year’s total.',
    { fullPage: true },
  );
  await card.getByRole('button', { name: /^Buy for ₹/ }).click();
  await expect(page.getByText('Test payment page')).toBeVisible();
  await page.getByRole('button', { name: 'Pay by UPI (test)' }).click();
  await expect(page).toHaveURL(/\/account\/amc\/amc_[0-9A-Z]{26}/);
  const planUrl = page.url().split('?')[0]!;
  await expect(async () => {
    await page.reload();
    await expect(page.getByText('Active', { exact: true })).toBeVisible({ timeout: 2_000 });
    await expect(page.getByRole('link', { name: 'Choose a time for visit 1' })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 90_000, intervals: [2_000] });
  await shot(
    'Your plan is active',
    'You pay once for the year. Each visit’s share is held and paid to the professional only when you approve that visit; unused visits are refunded if you cancel.',
    { fullPage: true },
  );

  await page.goto(planUrl);
  await page.getByRole('link', { name: 'Choose a time for visit 1' }).click();
  await expect(
    page.getByRole('heading', { name: 'Choose a time for visit 1 of your AMC plan' }),
  ).toBeVisible();
  await shot(
    'Book a visit',
    'When a visit is due, choose a time that suits you from the professionals’ free slots.',
  );
  await page.getByRole('button', { name: 'Book this time' }).click();
  await expect(page).toHaveURL(/notice=job_scheduled/);
  const jobId = page.url().split('/account/jobs/')[1]!.split('?')[0]!;

  await doneByVendor(ops, jobId);
  await page.reload();
  await expect(page.getByRole('button', { name: /^Approve and release ₹/ })).toBeVisible();
  await shot(
    'Approve the visit',
    'After the visit, check the professional’s photos of the work and approve it. Only then is that visit’s share paid.',
  );
  await page.getByRole('button', { name: /^Approve and release ₹/ }).click();
  await expect(page).toHaveURL(/notice=job_approved/);
});
