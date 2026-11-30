// Seller Hub's routes through the API (docs/design/seller-hub.md §4): a seller asks to sell in
// categories and Ops decide (S2, S3); the bulk upload matches rows by SKU, then GTIN, then brand
// and model, refuses what it may not list, and hands the rest to R1-12's sync on the seller's own
// lines (S4, S5); the template and the listing facts the quality score reads.
import { auditLog } from '@platform/db-kit';
import { asc, eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { commercePriceItems, networkSellerCategories } from './schema';
import type { UploadRow } from '../src/modules/network';
import { commerceFixtures, SELLER } from './commerce-fixtures';
import { PRINCIPALS, startHarness, type Harness } from './harness';
import { previewDrafts } from './preview-helpers';

let h: Harness;
const f = commerceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const seller = () => h.client('seller-owner');
const admin = () => h.client('staff-admin');
const orgPath = { params: { path: { orgId: SELLER } } };

/** An EAN-13 with its check digit. */
function ean13(first12: string): string {
  const sum = [...first12].reduce((acc, d, i) => acc + Number(d) * (i % 2 === 0 ? 1 : 3), 0);
  return `${first12}${(10 - (sum % 10)) % 10}`;
}
const GTIN_600 = ean13('890123456789');
const GTIN_800 = ean13('890123456790');
const GTIN_ADH = ean13('890123456791');

async function category(slug: string, parentId?: string, attributes: unknown[] = []) {
  const res = await admin().POST('/admin/catalogue/categories', {
    body: {
      slug,
      name: slug.replace(/-/g, ' '),
      attributes,
      ...(parentId ? { parentId } : {}),
    } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!.id;
}

async function product(
  categoryId: string,
  input: { slug: string; title: string; brand: string; hsn: string; variants: unknown[] },
  status: 'active' | 'archived' | 'draft' = 'active',
) {
  const res = await admin().POST('/admin/catalogue/products', {
    body: { categoryId, description: '', attributes: {}, ...input } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  const id = res.data!.product.id;
  if (status !== 'draft') {
    const moved = await admin().POST('/admin/catalogue/products/{id}/status', {
      params: { path: { id } },
      body: { status },
    });
    expect(moved.response.status, JSON.stringify(moved.error)).toBe(200);
  }
  return id;
}

/** Materials (tiles and adhesives below it) and fans, outside every BIS category (FG-04). */
async function setUp() {
  const now = h.clock.now().toISOString();
  for (const code of ['6907', '3214', '9405']) {
    await admin().POST('/admin/pricing/tax-rates', {
      body: { code, rateBps: 1800, effectiveFrom: now },
    });
  }
  const materials = await category('materials');
  const tiles = await category('tiles', materials, [
    { key: 'size', label: 'Size', type: 'text', level: 'variant', required: true, facet: true },
    {
      key: 'finish',
      label: 'Finish',
      type: 'enum',
      options: ['matt', 'glossy'],
      level: 'variant',
      required: true,
      facet: true,
    },
  ]);
  const adhesives = await category('adhesives', materials);
  const lighting = await category('fans');
  await product(tiles, {
    slug: 'eternity-grey',
    title: 'Eternity Grey',
    brand: 'Kajaria',
    hsn: '6907',
    variants: [
      { sku: 'TILE-EG-600', gtin: GTIN_600, attributes: { size: '600 x 600 mm', finish: 'matt' } },
      { sku: 'TILE-EG-800', gtin: GTIN_800, attributes: { size: '800 x 800 mm', finish: 'matt' } },
      {
        sku: 'TILE-EG-600G',
        mrpPaise: '150000',
        attributes: { size: '600 x 600 mm', finish: 'glossy' },
      },
    ],
  });
  await product(adhesives, {
    slug: 'tile-adhesive-20kg',
    title: 'Tile Adhesive 20 kg',
    brand: 'Roff',
    hsn: '3214',
    variants: [{ sku: 'ADH-20', gtin: GTIN_ADH, attributes: {} }],
  });
  await product(lighting, {
    slug: 'led-panel-12w',
    title: 'LED Panel 12 W',
    brand: 'Wipro',
    hsn: '9405',
    variants: [{ sku: 'LED-PANEL-12', attributes: {} }],
  });
  await product(
    tiles,
    {
      slug: 'old-tile',
      title: 'Old Tile',
      brand: 'Kajaria',
      hsn: '6907',
      variants: [{ sku: 'OLD-TILE-1', attributes: { size: '300 x 300 mm', finish: 'matt' } }],
    },
    'archived',
  );
  await f.sellerParty();
  const location = await seller().POST('/v1/orgs/{orgId}/locations', {
    ...orgPath,
    body: {
      code: 'BLR-1',
      name: 'Bengaluru warehouse',
      line1: '22 Hosur Road',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560068',
    },
  });
  expect(location.response.status, JSON.stringify(location.error)).toBe(201);
  return { materials, tiles, adhesives, lighting };
}

const ask = (categoryId: string, note?: string) =>
  seller().POST('/v1/orgs/{orgId}/network/categories', {
    ...orgPath,
    body: { categoryId, ...(note ? { note } : {}) },
  });

const decide = (
  categoryId: string,
  decision: 'approve' | 'reject' | 'revoke',
  token = 'staff-ops',
) =>
  h.client(token).POST('/admin/network/parties/{orgId}/categories/{categoryId}/decision', {
    params: { path: { orgId: SELLER, categoryId } },
    body: { decision, note: `E2E: ${decision}` },
  });

describe('category approvals (S2, S3)', () => {
  it('are asked for by the seller and decided by Ops, every move audited', async () => {
    const { tiles } = await setUp();
    const asked = await ask(tiles, 'We stock Kajaria and Somany.');
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(201);
    expect(asked.data).toMatchObject({ categoryId: tiles, name: 'tiles', status: 'requested' });
    // Asking again while asked changes nothing.
    expect((await ask(tiles)).data?.requestedAt).toBe(asked.data?.requestedAt);

    const queue = await h.client('staff-ops').GET('/admin/network/categories', {
      params: { query: { status: 'requested' } },
    });
    expect(queue.data?.requests).toEqual([
      expect.objectContaining({
        orgId: SELLER,
        categoryId: tiles,
        legalName: 'Kaveri Building Supplies Pvt Ltd',
        partyStatus: 'verified',
        note: 'We stock Kajaria and Somany.',
      }),
    ]);

    expect((await decide(tiles, 'approve')).data).toMatchObject({
      status: 'approved',
      decisionNote: 'E2E: approve',
    });
    expect((await ask(tiles)).data?.status).toBe('approved');
    expect((await decide(tiles, 'revoke')).data?.status).toBe('revoked');
    expect((await ask(tiles)).data?.status).toBe('requested');
    expect((await decide(tiles, 'reject')).data?.status).toBe('rejected');
    expect((await ask(tiles)).data).toMatchObject({ status: 'requested', decisionNote: null });
    const withdrawn = await seller().POST(
      '/v1/orgs/{orgId}/network/categories/{categoryId}/withdraw',
      { params: { path: { orgId: SELLER, categoryId: tiles } } },
    );
    expect(withdrawn.data?.status).toBe('withdrawn');
    // Ops cannot decide what the seller withdrew.
    expect((await decide(tiles, 'approve')).error?.error.code).toBe('INVALID_TRANSITION');

    const listed = await seller().GET('/v1/orgs/{orgId}/network/categories', orgPath);
    expect(listed.data?.categories.map((c) => [c.name, c.status])).toEqual([
      ['tiles', 'withdrawn'],
    ]);
    const audits = await h.service.db
      .select()
      .from(auditLog)
      .where(like(auditLog.action, 'network.seller_category.%'))
      .orderBy(asc(auditLog.id));
    expect(audits.map((a) => a.action)).toEqual([
      'network.seller_category.requested',
      'network.seller_category.approved',
      'network.seller_category.revoked',
      'network.seller_category.requested',
      'network.seller_category.rejected',
      'network.seller_category.requested',
      'network.seller_category.withdrawn',
    ]);
    expect(audits[0]).toMatchObject({
      aggregateType: 'network_seller_category',
      aggregateId: `${SELLER}:${tiles}`,
    });
  });

  it('are for sellers, for categories that exist, and decided only by those who may', async () => {
    const { tiles } = await setUp();
    // A household is not in the network as a seller.
    const household = await h
      .client('household-owner')
      .POST('/v1/orgs/{orgId}/network/categories', {
        params: { path: { orgId: 'org_01M4T00000000000000000000C' } },
        body: { categoryId: tiles },
      });
    expect(household.error?.error.code).toBe('NOT_A_SELLER');
    const unknown = await ask('cat_01M4T0000000000000000000ZZ');
    expect(unknown.response.status).toBe(404);
    expect(unknown.error?.error.code).toBe('CATEGORY_NOT_FOUND');
    // Another organisation's requests are not this seller's to make.
    const elsewhere = await h.client('org-owner').POST('/v1/orgs/{orgId}/network/categories', {
      ...orgPath,
      body: { categoryId: tiles },
    });
    expect(elsewhere.response.status).toBe(403);
    await ask(tiles);
    expect((await decide(tiles, 'approve', 'staff-support')).response.status).toBe(403);
    // Revoking needs an approval first.
    expect((await decide(tiles, 'revoke')).error?.error.code).toBe('INVALID_TRANSITION');
    const missing = await h
      .client('staff-ops')
      .POST('/admin/network/parties/{orgId}/categories/{categoryId}/decision', {
        params: { path: { orgId: SELLER, categoryId: 'cat_01M4T0000000000000000000ZZ' } },
        body: { decision: 'approve', note: 'nothing here' },
      });
    expect(missing.response.status).toBe(404);
    const stored = await h.service.db
      .select()
      .from(networkSellerCategories)
      .where(eq(networkSellerCategories.orgId, SELLER));
    expect(stored).toHaveLength(1);
  });

  it('wait for a policy’s second approver after Ops’ approval (adaptability.md §6.2)', async () => {
    const { tiles } = await setUp();
    const actorOf = (token: string) => {
      const p = PRINCIPALS[token] as unknown as { userId: string; permissions: string[] };
      return { id: p.userId, permissions: p.permissions as never };
    };
    const draft = await h.deps.customise.create(
      {
        kind: 'approval_policy',
        key: 'network.seller_category.approve',
        body: {
          rules: [{ stages: [{ approvers: { permission: 'network:manage' }, slaHours: 24 }] }],
        },
      },
      actorOf('staff-customise'),
    );
    await previewDrafts(h, { items: [draft.id] });
    await h.deps.customise.activate(draft.id, actorOf('staff-customise-second'));
    await ask(tiles);
    const asked = await decide(tiles, 'approve');
    expect(asked.response.status).toBe(409);
    const error = asked.error as unknown as {
      error: { code: string; details: { approvalId: string } };
    };
    expect(error.error.code).toBe('APPROVAL_OPENED');
    const rowOf = async () =>
      (
        await h.service.db
          .select()
          .from(networkSellerCategories)
          .where(eq(networkSellerCategories.orgId, SELLER))
      )[0]!;
    expect((await rowOf()).status).toBe('requested');

    const inject = async (token: string, method: 'GET' | 'POST', url: string, payload?: object) => {
      const res = await h.app.inject({
        method,
        url,
        headers: { authorization: `Bearer ${token}` },
        ...(payload ? { payload } : {}),
      });
      const body = res.json() as { status: string; steps: { id: string }[] };
      return { status: res.statusCode, body };
    };
    const approvalId = error.error.details.approvalId;
    const approval = await inject('staff-customise', 'GET', `/admin/approvals/${approvalId}`);
    const stepId = approval.body.steps[0]!.id;
    const url = `/admin/approvals/steps/${stepId}/decide`;
    // Ops' own decision was the first; the step is someone else's.
    expect((await inject('staff-ops', 'POST', url, { decision: 'approve' })).status).toBe(403);
    const decided = await inject('staff-network-second', 'POST', url, { decision: 'approve' });
    expect(decided.status, JSON.stringify(decided.body)).toBe(200);
    expect(decided.body.status).toBe('done');
    expect((await rowOf()).status).toBe('approved');
  });
});

type Row = Omit<UploadRow, 'attributes' | 'locationCode'> &
  Partial<Pick<UploadRow, 'attributes' | 'locationCode'>>;

/** The rows of the plan's verify in miniature: every way a row matches or fails. */
const RAW: Row[] = [
  { line: 2, sellerSku: 'K-EG-600', sku: 'TILE-EG-600', price: '1,200', stock: '40' },
  { line: 3, gtin: GTIN_800, price: '1500', stock: '10', lowStockAt: '5' },
  {
    line: 4,
    brand: 'KAJARIA',
    model: 'eternity grey',
    attributes: { size: '600x600 mm', finish: 'Glossy' },
    price: '1100',
    mrp: '1500',
  },
  {
    line: 5,
    brand: 'Kajaria',
    model: 'Eternity Grey',
    attributes: { size: '600 x 600 mm' },
    price: '1',
  },
  { line: 6, sku: 'NOPE-1', price: '1' },
  { line: 7, sku: 'TILE-EG-600', gtin: GTIN_ADH, price: '1' },
  { line: 8, sku: 'LED-PANEL-12', price: '450' },
  { line: 9, sku: 'tile-eg-600', price: '1300' },
  { line: 10, sku: 'ADH-20', price: 'four hundred' },
  { line: 11, price: '1' },
  { line: 12, sku: 'OLD-TILE-1', price: '1' },
  { line: 14, sku: 'ADH-20', price: '400', locationCode: 'NOWHERE' },
];
const ROWS: UploadRow[] = RAW.map((row) => ({ locationCode: 'BLR-1', attributes: {}, ...row }));

const upload = (dryRun: boolean, rows: typeof ROWS = ROWS) =>
  seller().POST('/v1/orgs/{orgId}/listings/upload', { ...orgPath, body: { rows, dryRun } });

const outcomes = (results: { line: number; outcome: string; problems: { code: string }[] }[]) =>
  results.map((r) => [r.line, r.outcome, r.problems.map((p) => p.code).join(',')]);

describe('the bulk upload (S4, S5)', () => {
  it('refuses every row outside the categories the seller is approved in', async () => {
    await setUp();
    const res = await upload(true, ROWS.slice(0, 1));
    expect(res.data?.results).toEqual([
      expect.objectContaining({
        line: 2,
        outcome: 'failed',
        matchedBy: 'sku',
        sku: 'TILE-EG-600',
        problems: [expect.objectContaining({ code: 'category_not_approved' })],
      }),
    ]);
  });

  it('matches, checks and reports each row; a dry run writes nothing; applying twice settles', async () => {
    const { materials } = await setUp();
    // An approval of the parent covers tiles and adhesives below it, not lighting.
    await ask(materials);
    await decide(materials, 'approve');

    const dry = await upload(true);
    expect(dry.response.status, JSON.stringify(dry.error)).toBe(200);
    expect(outcomes(dry.data!.results)).toEqual([
      [2, 'create', ''],
      [3, 'create', ''],
      [4, 'create', ''],
      [5, 'unmatched', 'ambiguous'],
      [6, 'unmatched', 'sku_unknown'],
      [7, 'failed', 'keys_disagree'],
      [8, 'failed', 'category_not_approved'],
      [9, 'failed', 'duplicate'],
      [10, 'failed', 'price_invalid'],
      [11, 'unmatched', 'no_keys'],
      [12, 'failed', 'variant_unavailable'],
      [14, 'failed', 'location_unknown'],
    ]);
    const [first, second, third] = dry.data!.results;
    expect(first).toMatchObject({
      sellerSku: 'K-EG-600',
      matchedBy: 'sku',
      title: 'Eternity Grey',
    });
    expect(second).toMatchObject({ matchedBy: 'gtin', sku: 'TILE-EG-800' });
    expect(third).toMatchObject({ matchedBy: 'brand_model', sku: 'TILE-EG-600G' });
    expect(dry.data!.results[7]!.problems[0]?.message).toMatch(/^Line 2 already lists TILE-EG-600/);
    expect(await h.service.db.select().from(commercePriceItems)).toEqual([]);

    const applied = await upload(false);
    expect(outcomes(applied.data!.results).slice(0, 3)).toEqual([
      [2, 'created', ''],
      [3, 'created', ''],
      [4, 'created', ''],
    ]);
    const offers = await h.service.db.select().from(commercePriceItems);
    expect(offers).toHaveLength(3);
    const tile = offers.find((o) => o.id === applied.data!.results[0]!.offerId)!;
    expect(tile).toMatchObject({ pricePaise: 120_000n, stockTracked: true, stockOnHand: 40 });

    const again = await upload(false);
    expect(outcomes(again.data!.results).slice(0, 3)).toEqual([
      [2, 'unchanged', ''],
      [3, 'unchanged', ''],
      [4, 'unchanged', ''],
    ]);
    expect(again.data!.results[0]!.offerId).toBe(tile.id);
  });

  it('refuses a file of no rows, too many, or a line twice, and a member of another org', async () => {
    await setUp();
    expect((await upload(true, [])).response.status).toBe(400);
    const twice = await upload(true, [ROWS[0]!, { ...ROWS[1]!, line: 2 }]);
    expect(twice.error?.error.code).toBe('UPLOAD_INVALID');
    const big = Array.from({ length: 501 }, (_, i) => ({ ...ROWS[0]!, line: i + 2 }));
    expect((await upload(true, big)).response.status).toBe(400);
    const vendor = await h.client('org-owner').POST('/v1/orgs/{orgId}/listings/upload', {
      ...orgPath,
      body: { rows: ROWS.slice(0, 1), dryRun: true },
    });
    expect(vendor.response.status).toBe(403);
    // A cell cannot carry a line break into the sync file.
    const broken = await upload(true, [{ ...ROWS[0]!, price: '1\nTILE-EG-800,BLR-1,1' }]);
    expect(broken.response.status).toBe(400);
  });
});

describe('the template and the listing facts', () => {
  it("gives a category's variant attributes for the template's columns", async () => {
    const { tiles, materials } = await setUp();
    const res = await seller().GET('/v1/orgs/{orgId}/listings/template', {
      ...orgPath,
      params: { ...orgPath.params, query: { categoryId: tiles } },
    });
    expect(res.data).toEqual({
      category: { id: tiles, name: 'tiles', slug: 'tiles', active: true, leaf: true },
      attributes: [
        expect.objectContaining({ key: 'size', label: 'Size', type: 'text', required: true }),
        expect.objectContaining({ key: 'finish', options: ['matt', 'glossy'] }),
      ],
    });
    const parent = await seller().GET('/v1/orgs/{orgId}/listings/template', {
      ...orgPath,
      params: { ...orgPath.params, query: { categoryId: materials } },
    });
    expect(parent.data).toMatchObject({ category: { leaf: false }, attributes: [] });
    const missing = await seller().GET('/v1/orgs/{orgId}/listings/template', {
      ...orgPath,
      params: { ...orgPath.params, query: { categoryId: 'cat_01M4T0000000000000000000ZZ' } },
    });
    expect(missing.response.status).toBe(404);
  });

  it('gives the facts of every variant the seller offers, with its category approval', async () => {
    const { materials } = await setUp();
    expect((await seller().GET('/v1/orgs/{orgId}/listings/facts', orgPath)).data).toEqual({
      variants: [],
    });
    await ask(materials);
    await decide(materials, 'approve');
    await upload(false, ROWS.slice(0, 3));
    const res = await seller().GET('/v1/orgs/{orgId}/listings/facts', orgPath);
    const bySku = new Map(res.data!.variants.map((v) => [v.sku, v]));
    expect([...bySku.keys()].sort()).toEqual(['TILE-EG-600', 'TILE-EG-600G', 'TILE-EG-800']);
    expect(bySku.get('TILE-EG-600')).toMatchObject({
      title: 'Eternity Grey',
      brand: 'Kajaria',
      productStatus: 'active',
      variantStatus: 'active',
      sellable: true,
      categoryName: 'tiles',
      categoryApproved: true,
      images: { ready: 0, total: 0 },
      gtin: GTIN_600,
      mrpPaise: null,
      gstRateBps: 1800,
      problems: [],
    });
    expect(bySku.get('TILE-EG-600G')).toMatchObject({ gtin: null, mrpPaise: '150000' });
    // Revoked: the offers stay, and the facts say the category is no longer approved.
    await decide(materials, 'revoke');
    const after = await seller().GET('/v1/orgs/{orgId}/listings/facts', orgPath);
    expect(after.data!.variants.every((v) => !v.categoryApproved)).toBe(true);
  });
});
