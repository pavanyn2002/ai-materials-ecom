// The catalogue as Ops moderate it (marketplace-operations.md §1, §3, §4): product states and moves,
// a take-down's reason, category paths and leaves, sellers' offers and proposals.
import { describe, expect, it } from 'vitest';
import {
  attributeText,
  catalogueError,
  categoryOptions,
  categoryPaths,
  isProductStatus,
  isProposalStatus,
  isTakeDown,
  leafIds,
  offerRow,
  PRODUCT_MOVE,
  PRODUCT_STATUS,
  productMoves,
  productRow,
  PROPOSAL_STATUS,
  PROPOSAL_VIEWS,
  proposalPhotoLimit,
  proposalRow,
  qualityTone,
  readAcceptance,
  readImageChoice,
  readRejection,
  readStatusChange,
  sellerPhotos,
  skuList,
  suggestSlug,
  type AdminOffer,
  type Category,
  type ProductStatus,
  type ProductSummary,
  type Proposal,
} from '../src/lib/catalogue';
import { bisText, proposalBisText } from '../src/lib/catalogue';
import { errorText, noticeText } from '../src/lib/messages';
import { moment } from '../src/lib/orders';

const NOW = new Date('2026-10-18T06:30:00Z');
const ULID = '01JZ0000000000000000000000';
/** The test tree's categories: Bathroom › Taps › Basin taps, Showers, and Old (archived). */
const BATH = 'cat_01JZ0000000000000000000001';
const TAPS = 'cat_01JZ0000000000000000000002';
const BASIN = 'cat_01JZ0000000000000000000003';
const SHOWER = 'cat_01JZ0000000000000000000004';
const OLD = 'cat_01JZ0000000000000000000005';

const category = (
  id: string,
  name: string,
  parentId: string | null,
  over: Partial<Category> = {},
): Category => ({
  id,
  parentId,
  slug: name.toLowerCase().replaceAll(' ', '-'),
  name,
  position: 0,
  status: 'active',
  attributes: [],
  legalMetrology: false,
  installationPackageId: null,
  bisScheme: null,
  bisStandard: null,
  bis: null,
  specKeys: [],
  updatedAt: '2026-10-01T00:00:00Z',
  ...over,
});

const TREE = [
  category(BATH, 'Bathroom', null),
  category(TAPS, 'Taps', BATH),
  category(BASIN, 'Basin taps', TAPS),
  category(SHOWER, 'Showers', BATH),
  category(OLD, 'Old fittings', BATH, { status: 'archived' }),
];

describe('product states', () => {
  it('words each state and takes only those from a form', () => {
    expect(PRODUCT_STATUS.active).toEqual({ label: 'Live', tone: 'success' });
    expect(isProductStatus('archived')).toBe(true);
    for (const bad of ['', 'published', 'toString']) expect(isProductStatus(bad), bad).toBe(false);
  });

  it('follows the product state machine, with a label and hint for every move', () => {
    const expected: Record<ProductStatus, ProductStatus[]> = {
      draft: ['active', 'archived'],
      active: ['draft', 'archived'],
      archived: ['draft'],
    };
    for (const [from, to] of Object.entries(expected)) {
      expect(productMoves(from as ProductStatus), from).toEqual(to);
    }
    for (const to of ['draft', 'active', 'archived'] as const) {
      expect(PRODUCT_MOVE[to].label.length, to).toBeGreaterThan(0);
      expect(noticeText(`product_${to}`), to).toBeDefined();
    }
  });

  it('calls archiving a live product a take-down, and nothing else', () => {
    expect(isTakeDown('active', 'archived')).toBe(true);
    expect(isTakeDown('draft', 'archived')).toBe(false);
    expect(isTakeDown('active', 'draft')).toBe(false);
  });
});

describe('readStatusChange', () => {
  it('refuses a move the state does not allow, or no state at all', () => {
    expect(readStatusChange('archived', { status: 'active', reason: '' })).toEqual({
      ok: false,
      error: 'product_status',
    });
    expect(readStatusChange('draft', { status: 'gone', reason: '' })).toEqual({
      ok: false,
      error: 'product_status',
    });
  });

  it('needs a reason of 3 to 500 characters to take a live product down', () => {
    for (const reason of ['', '  ', 'no', 'x'.repeat(501)]) {
      expect(readStatusChange('active', { status: 'archived', reason }), reason).toEqual({
        ok: false,
        error: 'takedown_reason',
      });
    }
    expect(
      readStatusChange('active', { status: 'archived', reason: ' Counterfeit brand ' }),
    ).toEqual({
      ok: true,
      body: { status: 'archived', reason: 'Counterfeit brand' },
    });
  });

  it('takes an optional reason for other moves, checked when given', () => {
    expect(readStatusChange('draft', { status: 'active', reason: '' })).toEqual({
      ok: true,
      body: { status: 'active' },
    });
    expect(readStatusChange('active', { status: 'draft', reason: 'Fix the images' })).toEqual({
      ok: true,
      body: { status: 'draft', reason: 'Fix the images' },
    });
    expect(readStatusChange('draft', { status: 'archived', reason: 'ab' })).toEqual({
      ok: false,
      error: 'status_reason',
    });
  });

  it('explains each refusal in words', () => {
    expect(errorText('takedown_reason')).toMatch(/takes it down/);
    expect(errorText('status_reason')).toMatch(/optional/);
    expect(errorText('product_status')).toMatch(/states the product can move to/);
    expect(errorText('PRODUCT_INVALID')).toMatch(/problems listed/);
  });
});

describe('product rows', () => {
  const summary = (over: Partial<ProductSummary> = {}): ProductSummary => ({
    id: `prd_${ULID}`,
    categoryId: BASIN,
    slug: 'jaquar-basin-mixer',
    title: 'Basin mixer',
    brand: 'Jaquar',
    status: 'active',
    version: 3,
    updatedAt: '2026-10-17T06:30:00Z',
    variantCount: 2,
    skus: ['JQ-BM-01', 'JQ-BM-02'],
    problemCount: 0,
    qualityScore: 85,
    ...over,
  });

  it('maps a product with its category path, SKUs, problems and quality', () => {
    expect(productRow(summary(), categoryPaths(TREE))).toEqual({
      id: `prd_${ULID}`,
      title: 'Basin mixer',
      brand: 'Jaquar',
      category: 'Bathroom › Taps › Basin taps',
      skus: 'JQ-BM-01, JQ-BM-02',
      statusLabel: 'Live',
      tone: 'success',
      problems: 'None',
      hasProblems: false,
      quality: 85,
      qualityTone: 'success',
      updated: moment('2026-10-17T06:30:00Z'),
    });
  });

  it('says when a product has problems, no brand, or a category that has gone', () => {
    const one = productRow(
      summary({ problemCount: 1, brand: '', categoryId: 'cat_gone' }),
      new Map(),
    );
    expect(one).toMatchObject({
      problems: '1 problem',
      hasProblems: true,
      brand: 'No brand',
      category: 'cat_gone',
    });
    expect(productRow(summary({ problemCount: 4 }), new Map()).problems).toBe('4 problems');
  });

  it('colours quality: good from 80, fair from 50', () => {
    expect([
      qualityTone(100),
      qualityTone(80),
      qualityTone(79),
      qualityTone(50),
      qualityTone(49),
    ]).toEqual(['success', 'success', 'warning', 'warning', 'danger']);
  });

  it('lists a few SKUs and counts the rest', () => {
    expect(skuList([])).toBe('No active variants');
    expect(skuList(['A-1', 'A-2', 'A-3'])).toBe('A-1, A-2, A-3');
    expect(skuList(['A-1', 'A-2', 'A-3', 'A-4', 'A-5'])).toBe('A-1, A-2, A-3 and 2 more');
    expect(skuList(['A-1', 'A-2'], 1)).toBe('A-1 and 1 more');
  });

  it('words a variant’s attributes, leaving out empty ones', () => {
    expect(attributeText({})).toBe('—');
    expect(attributeText({ finish_type: 'chrome', size: '', holes: null })).toBe(
      'finish type: chrome',
    );
    expect(attributeText({ colours: ['white', 'grey'], length_mm: 600 })).toBe(
      'colours: white, grey · length mm: 600',
    );
  });
});

describe('categories', () => {
  it('names each category by its path from the top', () => {
    const paths = categoryPaths(TREE);
    expect(paths.get(BASIN)).toBe('Bathroom › Taps › Basin taps');
    expect(paths.get(BATH)).toBe('Bathroom');
    expect(categoryPaths([category('cat_x', 'Orphan', 'cat_missing')]).get('cat_x')).toBe('Orphan');
  });

  it('stops on a broken tree rather than looping', () => {
    const loop = [category('cat_a', 'A', 'cat_b'), category('cat_b', 'B', 'cat_a')];
    expect(categoryPaths(loop).get('cat_a')!.split(' › ').length).toBeLessThanOrEqual(8);
  });

  it('finds the leaves, where products live', () => {
    expect([...leafIds(TREE)].sort()).toEqual([BASIN, SHOWER, OLD]);
  });

  it('offers active categories by path, sorted, optionally only the leaves', () => {
    expect(categoryOptions(TREE, { leavesOnly: true })).toEqual([
      { value: SHOWER, label: 'Bathroom › Showers' },
      { value: BASIN, label: 'Bathroom › Taps › Basin taps' },
    ]);
    expect(categoryOptions(TREE, { leavesOnly: false }).map((o) => o.value)).toEqual([
      BATH,
      SHOWER,
      TAPS,
      BASIN,
    ]);
  });
});

describe('sellers’ offers', () => {
  const offer = (over: Partial<AdminOffer> = {}): AdminOffer => ({
    id: 'cpi_01JZ0000000000000000000001',
    sellerOrgId: 'org_seller',
    variantId: 'var_1',
    sku: 'JQ-BM-01',
    title: 'Basin mixer',
    locationId: 'slo_1',
    locationCode: 'BLR-1',
    city: 'Bengaluru',
    pricePaise: '450000',
    mrpPaise: null,
    unit: 'NOS',
    leadDays: 2,
    minQuantity: 1,
    maxQuantity: null,
    stock: { tracked: true, onHand: 10, reserved: 2, available: 8 },
    stockCounted: null,
    // Tracked, with no count recorded (offers.md §3.1, TD-08b).
    stockFreshness: 'unconfirmed',
    lowStockThreshold: null,
    lowStock: false,
    status: 'active',
    blocked: null,
    priceWithGstPaise: null,
    problems: [],
    updatedAt: '2026-10-17T06:30:00Z',
    ...over,
  });

  it('maps an offer with its seller’s name, place, price and stock', () => {
    expect(offerRow(offer(), new Map([['org_seller', 'Shree Sanitary']]))).toEqual({
      id: 'cpi_01JZ0000000000000000000001',
      seller: 'Shree Sanitary',
      sku: 'JQ-BM-01',
      place: 'BLR-1, Bengaluru',
      price: '₹4,500.00 per NOS',
      stock: '8 available (10 on hand, 2 held)',
      sellerState: 'Active',
      blocked: null,
    });
  });

  it('shows the seller’s id without names, a city-wide offer, a withdrawal and a take-down', () => {
    const row = offerRow(
      offer({
        locationCode: null,
        status: 'withdrawn',
        blocked: { at: '2026-10-17T08:00:00Z', reason: 'Fake MRP' },
      }),
      null,
    );
    expect(row).toMatchObject({
      seller: 'org_seller',
      place: 'City-wide, Bengaluru',
      sellerState: 'Withdrawn by the seller',
      blocked: { at: moment('2026-10-17T08:00:00Z'), reason: 'Fake MRP' },
    });
    expect(noticeText('offer_blocked')).toMatch(/out of the buy box/);
    expect(errorText('offer_reason')).toMatch(/the seller sees it/);
  });
});

describe('proposals', () => {
  const proposal = (over: Partial<Proposal> = {}): Proposal => ({
    id: `cpr_${ULID}`,
    sellerOrgId: 'org_seller',
    title: 'Jaquar Florentine basin mixer',
    brand: 'Jaquar',
    model: 'FLR-5051',
    categoryId: BASIN,
    hsn: '8481',
    gtin: null,
    note: null,
    photoIds: [],
    attributes: {},
    ai: null,
    bisNumber: null,
    bisValidUntil: null,
    status: 'open',
    productId: null,
    decisionNote: null,
    decidedAt: null,
    createdAt: '2026-10-15T06:30:00Z',
    ...over,
  });

  it('has a tab per state, open first', () => {
    expect(PROPOSAL_VIEWS[0]!.key).toBe('open');
    expect(PROPOSAL_VIEWS.map((v) => v.key).sort()).toEqual(Object.keys(PROPOSAL_STATUS).sort());
    expect(isProposalStatus('withdrawn')).toBe(true);
    expect(isProposalStatus('pending')).toBe(false);
  });

  it('maps a proposal to a row', () => {
    const sellers = new Map([['org_seller', 'Shree Sanitary']]);
    expect(proposalRow(proposal(), { sellers, paths: categoryPaths(TREE) }, NOW)).toEqual({
      id: `cpr_${ULID}`,
      title: 'Jaquar Florentine basin mixer',
      brandModel: 'Jaquar · FLR-5051',
      seller: 'Shree Sanitary',
      category: 'Bathroom › Taps › Basin taps',
      hsn: '8481',
      statusLabel: 'Open',
      tone: 'warning',
      waiting: '3d',
    });
    const bare = proposalRow(
      proposal({ categoryId: null, hsn: null }),
      { sellers: null, paths: new Map() },
      NOW,
    );
    expect(bare).toMatchObject({ seller: 'org_seller', category: 'No guess', hsn: '—' });
    const gone = proposalRow(
      proposal({ categoryId: 'cat_gone' }),
      { sellers: null, paths: new Map() },
      NOW,
    );
    expect(gone.category).toBe('cat_gone');
  });

  it('suggests a slug from the brand and model, else the title', () => {
    expect(suggestSlug(proposal())).toBe('jaquar-flr-5051');
    expect(suggestSlug({ brand: 'Hindware Ätélier', model: '  Basin / 42 ', title: 'x' })).toBe(
      'hindware-atelier-basin-42',
    );
    expect(suggestSlug({ brand: '–', model: '!', title: 'Wall-hung WC, white' })).toBe(
      'wall-hung-wc-white',
    );
    const long = suggestSlug({ brand: 'brand', model: 'word '.repeat(40), title: 'x' });
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long.endsWith('-')).toBe(false);
  });

  describe('readAcceptance', () => {
    const leaves = leafIds(TREE);
    const fields = { categoryId: BASIN, slug: 'jaquar-flr-5051', hsn: '8481', title: '', note: '' };

    it('takes a leaf, a slug and an HSN, and leaves out what is empty', () => {
      expect(readAcceptance(fields, leaves)).toEqual({
        ok: true,
        body: { categoryId: BASIN, slug: 'jaquar-flr-5051', hsn: '8481' },
      });
      expect(
        readAcceptance(
          {
            ...fields,
            slug: ' Jaquar-FLR ',
            hsn: '8481 80',
            title: ' Florentine mixer ',
            brand: ' Jaquar ',
            note: 'Add images',
          },
          leaves,
        ),
      ).toEqual({
        ok: true,
        body: {
          categoryId: BASIN,
          slug: 'jaquar-flr',
          hsn: '848180',
          title: 'Florentine mixer',
          brand: 'Jaquar',
          note: 'Add images',
        },
      });
    });

    it('names what is wrong', () => {
      const real = `cat_${ULID}`;
      const cases: [Partial<typeof fields & { brand: string }>, string][] = [
        [{ categoryId: TAPS }, 'proposal_category'],
        [{ categoryId: '' }, 'proposal_category'],
        [{ slug: 'two--hyphens' }, 'slug'],
        [{ slug: 'a' }, 'slug'],
        [{ hsn: '84811' }, 'proposal_hsn'],
        [{ title: 'xy' }, 'proposal_title'],
        [{ brand: 'b'.repeat(101) }, 'proposal_brand'],
        [{ title: 'x'.repeat(201) }, 'proposal_title'],
        [{ note: 'x'.repeat(501) }, 'proposal_note'],
      ];
      for (const [over, error] of cases) {
        expect(readAcceptance({ ...fields, ...over }, leaves), JSON.stringify(over)).toEqual({
          ok: false,
          error,
        });
        expect(errorText(error), error).not.toBe(errorText('SOMETHING_NEW'));
      }
      // A real-looking id must also be one of the leaves.
      expect(readAcceptance({ ...fields, categoryId: real }, new Set([real])).ok).toBe(true);
      expect(readAcceptance({ ...fields, categoryId: BASIN }, new Set([real])).ok).toBe(false);
    });
  });

  it('takes a rejection note of 3 to 500 characters', () => {
    expect(readRejection('  Already listed as prd_X ')).toBe('Already listed as prd_X');
    expect(readRejection('no')).toBeNull();
    expect(readRejection('x'.repeat(501))).toBeNull();
    expect(errorText('proposal_reject_note')).toMatch(/seller sees it/);
    expect(noticeText('proposal_accepted')).toMatch(/draft product/);
  });
});

describe('catalogueError', () => {
  it('puts state refusals in the subject’s words', () => {
    for (const subject of ['product', 'collection', 'proposal', 'offer'] as const) {
      const code = catalogueError('INVALID_TRANSITION', subject);
      expect(code).toBe(`${subject}_state`);
      expect(errorText(code), subject).not.toBe(errorText('SOMETHING_NEW'));
      expect(catalogueError('CONFLICT', subject)).toBe(`${subject}_state`);
    }
  });

  it('names the access a role lacks, and passes other codes through', () => {
    expect(errorText(catalogueError('FORBIDDEN', 'product'))).toMatch(/catalogue access/);
    expect(catalogueError('FORBIDDEN', 'offer')).toBe('forbidden');
    expect(catalogueError('SLUG_TAKEN', 'collection')).toBe('SLUG_TAKEN');
    expect(errorText('SLUG_TAKEN')).toMatch(/already has this slug/);
    expect(errorText('CATEGORY_NOT_LEAF')).toMatch(/lowest categories/);
  });
});

describe('the seller’s photos on a proposal (operations-gaps.md §3, O5)', () => {
  const [a, b] = [`med_${'A'.repeat(26)}`, `med_${'B'.repeat(26)}`];

  it('serves each through Ops’ file route, in the seller’s order', () => {
    expect(sellerPhotos([a, 'not-media', b])).toEqual([
      { id: a, src: `/files/${a}`, alt: 'The seller’s photo 1 of 2' },
      { id: b, src: `/files/${b}`, alt: 'The seller’s photo 2 of 2' },
    ]);
  });

  it('states the photo limit in force, never above the route’s 8 (R2-74)', () => {
    expect(proposalPhotoLimit({ 'catalogue.proposals.max_photos': 5 })).toBe(5);
    expect(proposalPhotoLimit({})).toBe(8);
    for (const odd of [0, 2.5, '5', 12]) {
      expect(proposalPhotoLimit({ 'catalogue.proposals.max_photos': odd }), String(odd)).toBe(8);
    }
  });

  it('takes the ticked photos in the order shown: media ids, each once, at most 8', () => {
    expect(readImageChoice([b, ` ${a} `])).toEqual({ ok: true, imageIds: [b, a] });
    expect(readImageChoice([])).toEqual({ ok: true, imageIds: [] });
    const nine = Array.from({ length: 9 }, (_, i) => `med_${String(i).repeat(26)}`);
    for (const values of [[a, a], ['med_bad'], nine]) {
      expect(readImageChoice(values), JSON.stringify(values)).toEqual({
        ok: false,
        error: 'proposal_images',
      });
    }
    expect(errorText('proposal_images')).toMatch(/at most 8/);
    expect(errorText('PROPOSAL_PHOTOS')).toMatch(/not one the seller sent/);
    expect(errorText('PHOTO_NOT_READY')).toMatch(/still being processed/);
    expect(catalogueError('PHOTO_NOT_READY', 'proposal')).toBe('PHOTO_NOT_READY');
  });
});

describe('the BIS mark a category asks for (FG-04)', () => {
  it('says the scheme, the standard and where the rule comes from', () => {
    expect(bisText(null)).toBe('None: no BIS mark asked for');
    expect(
      bisText({
        scheme: 'licence',
        standard: 'IS 269',
        order: 'Cement (Quality Control) Order, 2003',
      }),
    ).toBe(
      'ISI licence (CM/L-…), IS 269, under the Cement (Quality Control) Order, 2003 (settings)',
    );
    expect(bisText({ scheme: 'registration', standard: 'IS 16102', order: null })).toBe(
      'CRS registration (R-…), IS 16102, set on the category',
    );
    expect(proposalBisText({ bisNumber: 'CM/L-7600012345', bisValidUntil: '2027-10-12' })).toBe(
      'CM/L-7600012345, valid until 2027-10-12',
    );
    expect(proposalBisText({ bisNumber: null, bisValidUntil: null })).toBeNull();
  });
});
