// Project materials orders on the running stack (R1-11, docs/design/materials-orders.md), called
// from scripts/smoke.ts: the plan's verify. The anchor seller applies (with its registered address),
// Ops approve it as the second person (R1-52) and load its Bengaluru prices; the customer lists tiles and adhesive on the contracted
// project and orders them, paying into a hold through the mock aggregator; the seller confirms,
// dispatches with its tax invoice (issued at Payments on its behalf), and delivers with a proof
// photo; the release is scheduled at Payments seven days on. Payments' auto-release job would
// release it then; the smoke run releases the hold at once with the very breakdown core-api
// scheduled, as that job does, and checks the supply and commission invoices. A second order
// above ₹50,000 cannot be dispatched without an e-way bill number. The seven-day timing runs in
// core-api's tests (commerce-work.test.ts), which control the clock.
// Combined only (editions.md §7): it needs a project; the Materials edition runs `anchorSeller`.
import { randomUUID } from 'node:crypto';
import type { createCoreApiClient } from '../packages/contracts/src/clients/core-api/index';
import type { createPaymentsClient } from '../packages/contracts/src/clients/payments/index';
import { guideProductPhoto } from '../packages/site-ui/e2e/product-photos';
import { check, eventually, step } from './smoke-kit';

type CoreApi = ReturnType<typeof createCoreApiClient>;
type Payments = ReturnType<typeof createPaymentsClient>;

export interface MaterialsSmoke {
  /** The contracted project's customer. */
  asCustomer: CoreApi;
  /** Staff with Ops, catalogue, pricing and commerce permissions. */
  ops: CoreApi;
  /** The anchor seller's owner, signed in by OTP. */
  seller: CoreApi;
  sellerOrgId: string;
  /** The smoke service client (reads and releases holds) and Finance (reads invoices). */
  payments: Payments;
  asFinance: Payments;
  projectId: string;
  customerEmail: string;
  aggregator: (event: Record<string, unknown>) => Promise<void>;
  mailTo: (address: string, subjectPart: string) => Promise<{ Subject: string }>;
  /** A proof photo uploaded by the seller organisation. */
  proofPhoto: () => Promise<string>;
}

const SELLER_GSTIN = '29AAECK1234M1Z2';
const TODAY = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

/** What a seller's application says (Network): its GST registration and its bank. */
export interface SellerDetails {
  legalName: string;
  pan: string;
  gstin: string;
  line1: string;
  pincode: string;
  email: string;
  accountNumber: string;
  /**
   * Its own customer-care email (TC-01 CP1), which submitting needs while
   * `network.disclosure.require_care_contact` is on (the default configuration's choice; off as shipped).
   */
  careEmail?: string;
}

const KAVERI: SellerDetails = {
  legalName: 'Kaveri Building Supplies Private Limited',
  pan: 'AAECK1234M',
  gstin: SELLER_GSTIN,
  line1: '14 Old Madras Road',
  pincode: '560016',
  email: 'seller@example.com',
  accountNumber: '000987654321',
};

/** Who onboards a seller: Ops, the seller's owner, Payments and the mock aggregator. */
export type SellerOnboarding = Pick<
  MaterialsSmoke,
  'ops' | 'seller' | 'sellerOrgId' | 'payments' | 'aggregator'
>;

/**
 * A seller (D16): its owner applies and submits, Ops approve, then the payout account and its
 * activation. Approval takes someone other than whoever created or submitted the application
 * (R1-52), and the mock IdP signs every staff member in as one admin, so the owner applies here;
 * in production a second Ops member approves an application Ops filled in.
 */
export async function onboardSeller(s: SellerOnboarding, details: SellerDetails = KAVERI) {
  const party = { params: { path: { orgId: s.sellerOrgId } } };
  const read = async () => (await s.ops.GET('/admin/network/parties/{orgId}', party)).data;
  if (!(await read())) {
    const saved = await s.seller.PUT('/v1/orgs/{orgId}/network', {
      ...party,
      body: {
        legalName: details.legalName,
        businessType: 'private_limited',
        pan: details.pan,
        gstClassification: 'registered',
        gstin: details.gstin,
        suppliesMaterials: true,
        trades: [],
        servicePincodes: [],
        registeredAddress: {
          line1: details.line1,
          line2: 'Indiranagar',
          city: 'Bengaluru',
          state: 'KA',
          pincode: details.pincode,
        },
        ...(details.careEmail ? { careEmail: details.careEmail } : {}),
      },
    });
    check(saved.data, `seller application: ${JSON.stringify(saved.error)}`);
  }
  if ((await read())?.party.status === 'draft') {
    const submitted = await s.seller.POST('/v1/orgs/{orgId}/network/submit', party);
    check(submitted.data, `seller submit: ${JSON.stringify(submitted.error)}`);
  }
  if ((await read())?.party.status === 'in_review') {
    const approved = await s.ops.POST('/admin/network/parties/{orgId}/decision', {
      ...party,
      body: { decision: 'approve', note: 'Documents checked and approved.' },
    });
    check(approved.data, `seller approval: ${JSON.stringify(approved.error)}`);
  }
  if ((await read())?.party.payoutStatus === 'none') {
    const opened = await s.seller.POST('/v1/orgs/{orgId}/network/payout-account', {
      ...party,
      body: {
        email: details.email,
        bank: {
          accountNumber: details.accountNumber,
          ifsc: 'HDFC0001234',
          holderName: details.legalName.slice(0, 40),
        },
      },
    });
    check(opened.data, `seller payout account: ${JSON.stringify(opened.error)}`);
  }
  const account = (
    await s.payments.GET('/v1/sub-merchants/{partyRef}', {
      params: { path: { partyRef: s.sellerOrgId } },
    })
  ).data;
  check(account, 'seller sub-merchant missing');
  if (account.status !== 'activated') {
    await s.aggregator({
      type: 'submerchant.updated',
      providerAccountRef: account.providerAccountRef,
      status: 'activated',
    });
  }
  await eventually('the seller eligible', async () =>
    (await read())?.eligibility.eligible ? true : undefined,
  );
}

/**
 * seller-hub.md S2: the seller asks to sell in a category and Ops approve it, unless it already
 * may. Commerce refuses offers and price lists outside a seller's approved categories.
 */
export async function approveCategory(
  s: Pick<MaterialsSmoke, 'ops' | 'seller' | 'sellerOrgId'>,
  categoryId: string,
) {
  const orgId = s.sellerOrgId;
  const mine = await s.seller.GET('/v1/orgs/{orgId}/network/categories', {
    params: { path: { orgId } },
  });
  const status = mine.data?.categories.find((c) => c.categoryId === categoryId)?.status;
  if (status === 'approved') return;
  if (status !== 'requested') {
    const asked = await s.seller.POST('/v1/orgs/{orgId}/network/categories', {
      params: { path: { orgId } },
      body: { categoryId, note: 'We stock tiles, adhesives and site materials.' },
    });
    check(asked.data, `category request: ${JSON.stringify(asked.error)}`);
  }
  const decided = await s.ops.POST(
    '/admin/network/parties/{orgId}/categories/{categoryId}/decision',
    {
      params: { path: { orgId, categoryId } },
      body: { decision: 'approve', note: 'GST registration and price list checked.' },
    },
  );
  check(decided.data?.status === 'approved', `category approval: ${JSON.stringify(decided.error)}`);
}

/**
 * A drawn photo of the product (packages/site-ui/e2e/fixtures/products), uploaded by staff and
 * resized by the workers, so its card shows it rather than "No photo yet". A re-run uploads it
 * again and the import replaces the old one.
 */
export async function catalogueImage(api: CoreApi, title: string): Promise<string> {
  const png = guideProductPhoto(title);
  const upload = await api.POST('/v1/media/uploads', {
    body: { purpose: 'catalogue_image', contentType: 'image/png', sizeBytes: png.byteLength },
  });
  check(upload.data, `catalogue image: ${JSON.stringify(upload.error)}`);
  const mediaId = upload.data.id;
  const put = await fetch(upload.data.upload.url, {
    method: 'PUT',
    headers: upload.data.upload.headers,
    body: png,
  });
  check(put.ok, `catalogue image to S3: HTTP ${put.status}`);
  await api.POST('/v1/media/{mediaId}/complete', { params: { path: { mediaId } } });
  await eventually(`the photo of ${title}`, async () => {
    const { data } = await api.GET('/v1/media/{mediaId}', { params: { path: { mediaId } } });
    return data?.status === 'ready' ? true : undefined;
  });
  return mediaId;
}

/** Tiles and adhesive on sale (upserted by slug), with GST rates for their HSNs. */
export async function catalogue(s: Pick<MaterialsSmoke, 'ops'>) {
  const now = new Date().toISOString();
  for (const code of ['69072100', '3214']) {
    await s.ops.POST('/admin/pricing/tax-rates', {
      body: { code, rateBps: 1800, effectiveFrom: now },
    });
  }
  const categories = (await s.ops.GET('/admin/catalogue/categories')).data?.categories ?? [];
  let categoryId = categories.find((c) => c.slug === 'smoke-site-materials')?.id;
  if (!categoryId) {
    const created = await s.ops.POST('/admin/catalogue/categories', {
      body: { slug: 'smoke-site-materials', name: 'Site materials' } as never,
    });
    check(created.data, `category: ${JSON.stringify(created.error)}`);
    categoryId = created.data.id;
  }
  const product = (
    slug: string,
    title: string,
    hsn: string,
    sku: string,
    brand: string,
    description: string,
  ) => ({
    categoryId: categoryId!,
    slug,
    title,
    brand,
    description,
    hsn,
    attributes: {},
    imageIds: [images.get(title)!],
    variants: [{ sku, attributes: {} }],
  });
  const titles = ['Vitrified floor tile 600 x 600', 'Tile adhesive, 20 kg'];
  const images = new Map<string, string>();
  for (const title of titles) images.set(title, await catalogueImage(s.ops, title));
  const imported = await s.ops.POST('/admin/catalogue/import', {
    body: {
      dryRun: false,
      products: [
        product(
          'smoke-floor-tile',
          'Vitrified floor tile 600 x 600',
          '69072100',
          'VT-600-IVORY',
          'Kaveri Ceramics',
          'Ivory double-charged vitrified tile for floors, 600 x 600 mm, four to a box.',
        ),
        product(
          'smoke-tile-adhesive',
          'Tile adhesive, 20 kg',
          '3214',
          'TA-20-GREY',
          'Nandi Building Products',
          'Polymer-modified cement adhesive for floor and wall tiles, 20 kg bag.',
        ),
      ] as never,
    },
  });
  const results = imported.data?.results ?? [];
  check(
    results.length === 2 && results.every((r) => r.productId && !r.error),
    `catalogue import: ${JSON.stringify(imported.error ?? results)}`,
  );
  const variants: string[] = [];
  for (const { productId } of results) {
    const detail = (
      await s.ops.GET('/admin/catalogue/products/{id}', { params: { path: { id: productId! } } })
    ).data;
    check(detail, 'product detail');
    if (detail.product.status !== 'active') {
      const published = await s.ops.POST('/admin/catalogue/products/{id}/status', {
        params: { path: { id: productId! } },
        body: { status: 'active' },
      });
      check(published.data, `publish: ${JSON.stringify(published.error)}`);
    }
    variants.push(detail.product.variants[0]!.id);
  }
  return { tiles: variants[0]!, adhesive: variants[1]!, categoryId: categoryId! };
}

/**
 * The anchor seller ready to sell (editions.md §7: the Materials edition's smoke runs it without a
 * project): onboarded by Ops, approved for the smoke category, its Bengaluru prices loaded and its
 * commission in force. The marketplace step builds on it.
 */
export async function anchorSeller(s: SellerOnboarding) {
  await onboardSeller(s);
  const { tiles, adhesive, categoryId } = await catalogue(s);
  // seller-hub.md S2: the anchor seller sells in the smoke category once Ops approve it.
  await approveCategory(s, categoryId);
  const prices = await s.ops.PUT('/admin/commerce/price-list', {
    body: {
      sellerOrgId: s.sellerOrgId,
      city: 'Bengaluru',
      items: [
        { variantId: tiles, pricePaise: '100000', unit: 'BOX' },
        { variantId: adhesive, pricePaise: '40000', unit: 'BAG', minQuantity: 2 },
      ],
    },
  });
  check(prices.data, `price list: ${JSON.stringify(prices.error)}`);
  // The seller's commission, added after a preview of it (adaptability.md §10.2, A6).
  const commission = {
    kind: 'commission' as const,
    scope: `party:${s.sellerOrgId}`,
    rateBps: 500,
    effectiveFrom: new Date().toISOString(),
  };
  const previewed = await s.ops.POST('/admin/customise/previews', {
    body: { pricingRules: [commission] },
  });
  check(previewed.data, `commission preview: ${JSON.stringify(previewed.error)}`);
  const rule = await s.ops.POST('/admin/pricing/rules', { body: commission });
  check(rule.data, `seller commission: ${JSON.stringify(rule.error)}`);
  step('anchor seller onboarded by Ops with its registered address; its Bengaluru prices loaded');
  return { tiles, adhesive, categoryId };
}

export async function smokeMaterials(s: MaterialsSmoke): Promise<void> {
  const { tiles, adhesive } = await anchorSeller(s);

  // The customer's materials list on the contracted project, with the seller's offer per line.
  const project = { params: { path: { projectId: s.projectId } } };
  const listed = async (variantId: string, quantity: number) => {
    const res = await s.asCustomer.POST('/v1/projects/{projectId}/materials', {
      ...project,
      body: { variantId, quantity },
    });
    check(res.data, `list line: ${JSON.stringify(res.error)}`);
    return res.data.id;
  };
  const tileItem = await listed(tiles, 70);
  const adhesiveItem = await listed(adhesive, 5);
  const list = await s.asCustomer.GET('/v1/projects/{projectId}/materials', project);
  check(
    list.data?.items.every((i) => i.offers.some((o) => o.sellerOrgId === s.sellerOrgId)),
    `materials list: ${JSON.stringify(list.error ?? list.data)}`,
  );

  /** Places an order and pays it through the mock aggregator; returns it once paid. */
  async function paidOrder(lines: { itemId: string; quantity: number }[], total: string) {
    const placed = await s.asCustomer.POST('/v1/projects/{projectId}/materials-orders', {
      params: { path: { projectId: s.projectId }, header: { 'idempotency-key': randomUUID() } },
      body: { sellerOrgId: s.sellerOrgId, lines, siteNote: 'Second floor, lift works.' },
    });
    check(
      placed.data?.order.money.amountPaise === total,
      `order: ${JSON.stringify(placed.error ?? placed.data?.order.money)}`,
    );
    await s.aggregator({
      type: 'payment.captured',
      providerOrderRef: String(placed.data.checkout['orderRef']),
      providerPaymentRef: `pay_smoke_materials_${Date.now()}`,
      amountPaise: total,
      method: 'upi',
    });
    const id = placed.data.order.id;
    await eventually(`order ${id} paid`, async () =>
      (await s.asCustomer.GET('/v1/materials-orders/{id}', { params: { path: { id } } })).data
        ?.status === 'paid'
        ? true
        : undefined,
    );
    const at = { params: { path: { orgId: s.sellerOrgId, id } } };
    const confirmed = await s.seller.POST('/v1/orgs/{orgId}/materials-orders/{id}/confirm', {
      ...at,
      body: { promisedDate: TODAY() },
    });
    check(confirmed.data?.status === 'confirmed', `confirm: ${JSON.stringify(confirmed.error)}`);
    return { id, at };
  }

  // 10 boxes at ₹1,000 and 5 bags at ₹400, with 18% GST: ₹14,160.
  const first = await paidOrder(
    [
      { itemId: tileItem, quantity: 10 },
      { itemId: adhesiveItem, quantity: 5 },
    ],
    '1416000',
  );
  const received = await s.mailTo('seller@example.com', 'New materials order');
  step(
    `materials order paid into a hold (₹14,160); the seller was told ("${received.Subject}") and confirmed`,
  );

  const sent = await s.seller.POST('/v1/orgs/{orgId}/materials-orders/{id}/dispatch', {
    ...first.at,
    body: { vehicleNumber: 'KA01AB1234' },
  });
  check(
    sent.data?.status === 'dispatched' && sent.data.invoiceNumber?.startsWith('SP/'),
    `dispatch: ${JSON.stringify(sent.error ?? sent.data)}`,
  );
  const done = await s.seller.POST('/v1/orgs/{orgId}/materials-orders/{id}/deliver', {
    ...first.at,
    body: { proofPhotoIds: [await s.proofPhoto()], receivedBy: 'Ravi Kumar, site supervisor' },
  });
  check(
    done.data?.status === 'delivered' && done.data.release,
    `delivery: ${JSON.stringify(done.error)}`,
  );
  const holds = await s.payments.GET('/v1/holds', { params: { query: { purposeRef: first.id } } });
  const hold = holds.data?.holds[0];
  const releaseAt = Date.parse(done.data.releaseAt ?? '');
  check(
    hold?.status === 'held' &&
      hold.autoReleaseAt &&
      Math.abs(Date.parse(hold.autoReleaseAt) - releaseAt) < 1000 &&
      releaseAt - Date.parse(done.data.deliveredAt ?? '') === 7 * 86_400_000,
    `the release seven days after delivery: ${JSON.stringify(hold)}`,
  );
  const delivery = await s.mailTo(s.customerEmail, 'materials were delivered');
  step(
    `dispatched with the seller's invoice ${sent.data.invoiceNumber}, delivered with a proof photo; Payments releases at ${done.data.releaseAt} (D14); customer emailed "${delivery.Subject}"`,
  );

  // Payments' auto-release, now rather than in seven days: the breakdown core-api scheduled.
  const scheduled = (
    await s.ops.GET('/admin/materials-orders/{id}', { params: { path: { id: first.id } } })
  ).data?.release;
  check(scheduled, 'the scheduled release');
  const { netPaise: _net, ...breakdown } = scheduled;
  const released = await s.payments.POST('/v1/holds/{holdId}/release', {
    params: { path: { holdId: hold.id } },
    body: breakdown as never,
  });
  check(released.data, `release: ${JSON.stringify(released.error)}`);
  await eventually('materials order released', async () =>
    (await s.asCustomer.GET('/v1/materials-orders/{id}', { params: { path: { id: first.id } } }))
      .data?.status === 'released'
      ? true
      : undefined,
  );
  const invoices = await eventually('materials invoices', async () => {
    const { data } = await s.asFinance.GET('/v1/invoices', {
      params: { query: { holdId: hold.id } },
    });
    return data && data.invoices.length >= 2 ? data.invoices : undefined;
  });
  const supply = invoices.find((i) => i.kind === 'supply');
  check(
    supply?.issuerGstin === SELLER_GSTIN &&
      supply.issuerAddress?.includes('Old Madras Road') &&
      supply.lines.length === 2 &&
      invoices.some((i) => i.kind === 'commission' && i.recipientRef === s.sellerOrgId),
    `materials invoices: ${JSON.stringify(invoices)}`,
  );
  step(
    `released to the seller with TCS ₹${(Number(scheduled.tcsCgstPaise) * 2) / 100}, TDS ₹${Number(scheduled.tdsPaise) / 100} and the commission invoice; the seller's invoice carries its address and HSN lines`,
  );

  // Above ₹50,000: 60 boxes, ₹70,800 with GST.
  const second = await paidOrder([{ itemId: tileItem, quantity: 60 }], '7080000');
  const refused = await s.seller.POST('/v1/orgs/{orgId}/materials-orders/{id}/dispatch', {
    ...second.at,
    body: {},
  });
  check(
    refused.error?.error.code === 'VEHICLE_REQUIRED',
    `dispatch above ₹50,000 without an e-way bill or a vehicle: ${JSON.stringify(refused.error ?? refused.data)}`,
  );
  const withBill = await s.seller.POST('/v1/orgs/{orgId}/materials-orders/{id}/dispatch', {
    ...second.at,
    body: { ewayBillNumber: '341001234567' },
  });
  check(
    withBill.data?.status === 'dispatched' && withBill.data.ewayBillNumber === '341001234567',
    `dispatch with the e-way bill: ${JSON.stringify(withBill.error)}`,
  );
  step(
    'an order above ₹50,000 was refused dispatch without an e-way bill number or a vehicle, then dispatched with its own bill',
  );
}
