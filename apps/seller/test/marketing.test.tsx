// Sellers' offers and marketing in Seller Hub (offers-marketing-screens.md; FS-07): a promotion's
// and a campaign's form read into core-api's body and read back, what a running one may still
// change, the offer file written and its outcome summed up; the pages (a promotion's and a
// campaign's own page, the file page) and the actions sending each form to its route. The session,
// core-api and the redirect are faked.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  campaignTermsFrom,
  campaignValues,
  draftCampaignBody,
  istDate,
  lastDayOf,
  promotionTermsFrom,
  promotionValues,
  runningCampaignBody,
  runningPromotionBody,
} from '../src/lib/marketing';
import { offersCsv, syncSummary } from '../src/lib/offer-sync';
import type { AdCampaignView, OfferView, SellerPromotionView } from '../src/lib/types';

const fake = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  isOwner: true,
  org: 'org_0123456789ABCDEFGHJKMNPQRS',
}));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('../src/lib/session', () => ({
  requireSeller: async () => ({ token: 't', org: { id: fake.org }, isOwner: fake.isOwner }),
  requireOwner: async (next: string) => {
    if (!fake.isOwner) throw new Error(`redirect ${next}?error=owners_only`);
    return { token: 't', org: { id: fake.org }, isOwner: true };
  },
  coreApi: () => ({ GET: fake.get, POST: fake.post, PUT: fake.put }),
}));

const promotionActions = await import('../src/app/(hub)/promotions/actions');
const adActions = await import('../src/app/(hub)/ads/actions');
const { syncOffers } = await import('../src/app/(hub)/offers/sync/actions');
const { default: PromotionPage } = await import('../src/app/(hub)/promotions/[id]/page');
const { default: CampaignPage } = await import('../src/app/(hub)/ads/[id]/page');
const { default: SyncPage } = await import('../src/app/(hub)/offers/sync/page');

const PROMOTION = 'prm_0123456789ABCDEFGHJKMNPQRS';
const CAMPAIGN = 'adc_0123456789ABCDEFGHJKMNPQRS';
const OFFER = 'cpi_0123456789ABCDEFGHJKMNPQRS';
const CATEGORY = 'cat_0123456789ABCDEFGHJKMNPQRS';
const OTHER_CATEGORY = 'cat_0123456789ABCDEFGHJKMNPQ02';

const promotion = (over: Partial<SellerPromotionView> = {}): SellerPromotionView => ({
  id: PROMOTION,
  sellerOrgId: fake.org,
  name: 'Tile week',
  kind: 'coupon',
  code: '7K3QTILES',
  benefit: { kind: 'percent', bps: 1000, capPaise: '50000' },
  minGoodsPaise: '0',
  offerIds: [OFFER],
  // 1 Dec to 7 Dec in IST.
  startsAt: '2026-11-30T18:30:00.000Z',
  endsAt: '2026-12-07T18:30:00.000Z',
  budgetPaise: '1000000',
  perCustomer: 1,
  totalUses: null,
  status: 'draft',
  reservedPaise: '0',
  spentPaise: '0',
  uses: 0,
  version: 3,
  createdAt: '2026-11-25T06:00:00.000Z',
  ...over,
});

const campaign = (over: Partial<AdCampaignView> = {}): AdCampaignView => ({
  id: CAMPAIGN,
  sellerOrgId: fake.org,
  name: 'Plywood search',
  status: 'draft',
  offerIds: [OFFER],
  productIds: ['prd_0123456789ABCDEFGHJKMNPQRS'],
  dailyBudgetPaise: '50000',
  startsOn: '2026-12-01',
  endsOn: null,
  keywords: [
    { id: 'adb_1', keyword: 'marine plywood', bidPaise: '500' },
    { id: 'adb_2', keyword: 'bwp ply', bidPaise: '500' },
  ],
  categories: [
    { id: 'adb_3', categoryId: CATEGORY, bidPaise: '300' },
    { id: 'adb_4', categoryId: OTHER_CATEGORY, bidPaise: '400' },
  ],
  reviewNote: null,
  suspendedReason: null,
  today: { day: '2026-12-01', budgetPaise: '50000', spentPaise: '1200', clicks: 3 },
  version: 2,
  createdAt: '2026-11-25T06:00:00.000Z',
  updatedAt: '2026-11-25T06:00:00.000Z',
  ...over,
});

const offer = (over: Partial<OfferView> = {}): OfferView =>
  ({
    id: OFFER,
    sellerOrgId: fake.org,
    variantId: 'var_0123456789ABCDEFGHJKMNPQRS',
    sku: 'PLY-18',
    title: 'BWP plywood 18 mm',
    locationId: 'slo_0123456789ABCDEFGHJKMNPQRS',
    locationCode: 'BLR-1',
    city: 'Bengaluru',
    pricePaise: '245050',
    mrpPaise: '300000',
    unit: 'NOS',
    leadDays: 2,
    minQuantity: 1,
    maxQuantity: null,
    stock: { tracked: true, onHand: 40, reserved: 0, available: 40 },
    lowStockThreshold: 5,
    lowStock: false,
    status: 'active',
    ...over,
  }) as OfferView;

const form = (entries: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) {
    for (const one of [v].flat()) f.append(k, one);
  }
  return f;
};

const redirectOf = async (run: Promise<unknown>) => {
  try {
    await run;
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('no redirect');
};

beforeEach(() => {
  fake.get.mockReset();
  fake.post.mockReset();
  fake.put.mockReset();
  fake.isOwner = true;
});

describe('promotion forms', () => {
  const fields = {
    name: 'Tile week',
    kind: 'coupon' as const,
    code: 'TILES',
    benefitKind: 'percent' as const,
    percent: '10',
    cap: '500',
    starts: '2026-12-01',
    ends: '2026-12-07',
    budget: '10,000',
    perCustomer: 1,
    codePrefix: '7K3Q',
  };

  it('reads the form into paise, IST days and a prefixed code', () => {
    const body = promotionTermsFrom(fields, [OFFER])!;
    expect(body).toMatchObject({
      code: '7K3QTILES',
      benefit: { kind: 'percent', bps: 1000, capPaise: '50000' },
      budgetPaise: '1000000',
      minGoodsPaise: '0',
      startsAt: '2026-11-30T18:30:00.000Z',
      endsAt: '2026-12-07T18:30:00.000Z',
      totalUses: null,
    });
    expect(promotionTermsFrom({ ...fields, kind: 'automatic' }, [])!.code).toBeNull();
    expect(promotionTermsFrom({ ...fields, code: '7K3QTILES' }, [])!.code).toBe('7K3QTILES');
    expect(
      promotionTermsFrom({ ...fields, benefitKind: 'amount', amount: '250', minimum: '1000' }, [])!,
    ).toMatchObject({ benefit: { kind: 'amount', paise: '25000' }, minGoodsPaise: '100000' });
  });

  it('refuses what does not read', () => {
    expect(promotionTermsFrom({ ...fields, percent: '95' }, [])).toBeNull();
    expect(promotionTermsFrom({ ...fields, benefitKind: 'amount', amount: 'x' }, [])).toBeNull();
    expect(promotionTermsFrom({ ...fields, cap: 'lots' }, [])).toBeNull();
    expect(promotionTermsFrom({ ...fields, budget: '0' }, [])).toBeNull();
    expect(promotionTermsFrom({ ...fields, totalUses: '1.5' }, [])).toBeNull();
  });

  it('reads a saved promotion back into the same form', () => {
    const values = promotionValues(promotion());
    expect(values).toMatchObject({
      percent: '10',
      cap: '500',
      amount: '',
      minimum: '',
      starts: '2026-12-01',
      ends: '2026-12-07',
      budget: '10000',
      totalUses: '',
    });
    const amount = promotionValues(
      promotion({
        benefit: { kind: 'amount', paise: '25000' },
        minGoodsPaise: '100000',
        totalUses: 9,
      }),
    );
    expect(amount).toMatchObject({ amount: '250', percent: '', minimum: '1000', totalUses: '9' });
    // The round trip gives back what was saved.
    const again = promotionTermsFrom(
      { ...fields, ...values, kind: 'coupon', benefitKind: 'percent' },
      [OFFER],
    )!;
    expect(again.startsAt).toBe(promotion().startsAt);
    expect(again.endsAt).toBe(promotion().endsAt);
  });

  it('changes only the name, a later end and the budget of a running one', () => {
    const running = promotion({ status: 'active' });
    const same = runningPromotionBody(running, {
      name: 'Tile fortnight',
      ends: '2026-12-07',
      budget: '20000',
    })!;
    expect(same).toMatchObject({
      name: 'Tile fortnight',
      endsAt: running.endsAt,
      budgetPaise: '2000000',
      benefit: running.benefit,
      code: running.code,
      offerIds: running.offerIds,
    });
    const later = runningPromotionBody(running, {
      name: 'x',
      ends: '2026-12-14',
      budget: '10000',
    })!;
    expect(later.endsAt).toBe('2026-12-14T18:30:00.000Z');
    expect(runningPromotionBody(running, { name: 'x', ends: 'soon', budget: '1' })).toBeNull();
    expect(runningPromotionBody(running, { name: 'x', ends: '2026-12-14', budget: '' })).toBeNull();
  });

  it('gives days in IST', () => {
    expect(istDate('2026-11-30T18:30:00.000Z')).toBe('2026-12-01');
    expect(lastDayOf('2026-12-07T18:30:00.000Z')).toBe('2026-12-07');
  });
});

describe('campaign forms', () => {
  const fields = {
    name: 'Plywood search',
    keywords: 'marine plywood, bwp ply, marine plywood',
    keywordBid: '5',
    categoryId: CATEGORY,
    categoryBid: '3',
    budget: '500',
    starts: '2026-12-01',
    ends: '',
  };

  it('reads the form, each keyword once, one bid for them', () => {
    expect(campaignTermsFrom(fields, [OFFER])).toEqual({
      name: 'Plywood search',
      offerIds: [OFFER],
      dailyBudgetPaise: '50000',
      startsOn: '2026-12-01',
      endsOn: null,
      keywords: [
        { keyword: 'marine plywood', bidPaise: '500' },
        { keyword: 'bwp ply', bidPaise: '500' },
      ],
      categories: [{ categoryId: CATEGORY, bidPaise: '300' }],
    });
    expect(campaignTermsFrom({ ...fields, keywordBid: '' }, [OFFER])).toBeNull();
    expect(campaignTermsFrom({ ...fields, categoryBid: '' }, [OFFER])).toBeNull();
    expect(campaignTermsFrom({ ...fields, categoryId: 'nope' }, [OFFER])!.categories).toEqual([]);
  });

  it('reads a saved campaign back, keeping a category the form does not show', () => {
    const current = campaign();
    expect(campaignValues(current)).toMatchObject({
      keywords: 'marine plywood, bwp ply',
      keywordBid: '5',
      categoryId: CATEGORY,
      categoryBid: '3',
      budget: '500',
      ends: '',
    });
    const body = draftCampaignBody(current, fields, [OFFER])!;
    expect(body.categories).toEqual([
      { categoryId: CATEGORY, bidPaise: '300' },
      { categoryId: OTHER_CATEGORY, bidPaise: '400' },
    ]);
    expect(draftCampaignBody(current, { ...fields, budget: '' }, [OFFER])).toBeNull();
    expect(
      campaignValues(campaign({ keywords: [], categories: [], endsOn: '2026-12-31' })),
    ).toMatchObject({
      keywordBid: '',
      categoryId: '',
      ends: '2026-12-31',
    });
  });

  it('keeps an approved campaign’s targets and changes its bids, budget and end', () => {
    const running = campaign({ status: 'active' });
    const body = runningCampaignBody(running, {
      name: 'Plywood search 2',
      budget: '800',
      starts: '2026-12-05',
      ends: '2026-12-31',
      keywordBid: '6',
      categoryBid: '',
    })!;
    expect(body).toMatchObject({
      name: 'Plywood search 2',
      offerIds: [OFFER],
      dailyBudgetPaise: '80000',
      startsOn: '2026-12-01',
      endsOn: '2026-12-31',
    });
    expect(body.keywords.map((k) => k.bidPaise)).toEqual(['600', '600']);
    expect(body.categories.map((c) => c.bidPaise)).toEqual(['300', '400']);
    // In review, its start may still move.
    const inReview = runningCampaignBody(campaign({ status: 'review' }), {
      name: 'x',
      budget: '500',
      starts: '2026-12-05',
    })!;
    expect(inReview.startsOn).toBe('2026-12-05');
    expect(
      runningCampaignBody(running, {
        name: 'x',
        budget: '500',
        starts: '2026-12-01',
        keywordBid: 'a',
      }),
    ).toBeNull();
  });
});

describe('the offer file', () => {
  it('writes the located offers as the sync file, quoting what needs it', () => {
    const csv = offersCsv([
      offer(),
      offer({
        sku: 'PLY,12',
        locationCode: 'BLR-1',
        stock: { tracked: false, onHand: 0, reserved: 0, available: null },
        mrpPaise: null,
        maxQuantity: 10,
        lowStockThreshold: null,
      }),
      offer({ sku: 'CITY', locationCode: null }),
    ]);
    expect(csv.split('\n')).toEqual([
      'sku,location_code,price,mrp,stock,lead_days,min_quantity,max_quantity,unit,low_stock_at,status',
      'PLY-18,BLR-1,2450.50,3000,40,2,1,,NOS,5,active',
      '"PLY,12",BLR-1,2450.50,,,2,1,10,NOS,,active',
      '',
    ]);
  });

  it('sums a sync up', () => {
    expect(
      syncSummary([{ outcome: 'create' }, { outcome: 'create' }, { outcome: 'failed' }], true),
    ).toBe('Checked 3 rows: 2 to add, 1 with problems. Nothing was saved.');
    expect(syncSummary([{ outcome: 'updated' }], false)).toBe('Applied 1 row: 1 changed.');
    expect(syncSummary([{ outcome: 'created' }, { outcome: 'failed' }], false)).toBe(
      'Applied 2 rows: 1 added, 1 with problems (those not applied).',
    );
  });

  it('checks then applies the file through the seller’s own route', async () => {
    fake.post.mockResolvedValue({
      data: {
        results: [
          {
            line: 2,
            sku: 'PLY-18',
            locationCode: 'BLR-1',
            outcome: 'update',
            offerId: OFFER,
            problems: [],
          },
          {
            line: 3,
            sku: 'NOPE',
            locationCode: 'BLR-1',
            outcome: 'failed',
            offerId: null,
            problems: [{ field: 'sku', code: 'UNKNOWN_SKU', message: 'No product has this SKU.' }],
          },
        ],
      },
    });
    const state = await syncOffers(
      null,
      form({ csv: 'sku,location_code,price\nPLY-18,BLR-1,2400', mode: 'check' }),
    );
    expect(fake.post).toHaveBeenCalledWith('/v1/orgs/{orgId}/offers/sync', {
      params: { path: { orgId: fake.org } },
      body: { csv: 'sku,location_code,price\nPLY-18,BLR-1,2400', dryRun: true },
    });
    expect(state).toMatchObject({ ok: false, dryRun: true });
    expect(state.message).toBe('Checked 2 rows: 1 to change, 1 with problems. Nothing was saved.');

    fake.post.mockResolvedValue({
      data: {
        results: [
          {
            line: 2,
            sku: 'PLY-18',
            locationCode: 'BLR-1',
            outcome: 'updated',
            offerId: OFFER,
            problems: [],
          },
        ],
      },
    });
    const applied = await syncOffers(null, form({ csv: 'x', mode: 'apply' }));
    expect(fake.post.mock.calls[1]![1].body.dryRun).toBe(false);
    expect(applied).toMatchObject({ ok: true, dryRun: false });
  });

  it('refuses an empty or oversized file, and says why core-api refused one', async () => {
    expect((await syncOffers(null, form({ csv: '  ' }))).message).toMatch(/Paste the file/);
    expect((await syncOffers(null, form({ csv: 'x'.repeat(262_145) }))).message).toMatch(/256 KB/);
    fake.post.mockResolvedValue({
      error: {
        error: {
          code: 'SYNC_FILE_INVALID',
          details: { problems: [{ message: 'No header row.' }] },
        },
      },
    });
    const refused = await syncOffers(null, form({ csv: 'garbage' }));
    expect(refused.ok).toBe(false);
    expect(refused.message).toMatch(/No header row\.$/);
    expect(fake.post).toHaveBeenCalledTimes(1);
  });

  it('shows the owner the file page with the current offers to copy, and sends a member back', async () => {
    fake.get.mockResolvedValue({ data: { offers: [offer()] } });
    const html = renderToStaticMarkup(await SyncPage());
    expect(html).toContain('Offers from a file');
    expect(html).toContain('Send the file');
    expect(html).toContain('Copy your offers in');
    fake.isOwner = false;
    await expect(SyncPage()).rejects.toThrow('redirect /offers?error=owners_only');
  });
});

/** A record's read as its page gets it: the page tells a missing record from a failed read. */
const found = (data: unknown) => ({ data, response: { status: 200 } });

describe('a promotion’s page and its edit', () => {
  const answer = (p: SellerPromotionView) =>
    fake.get.mockImplementation(async (path: string) => {
      if (path === '/v1/orgs/{orgId}/promotions/{id}') return found(p);
      if (path === '/v1/orgs/{orgId}/promotions')
        return { data: { codePrefix: '7K3Q', promotions: [p] } };
      return { data: { offers: [offer()] } };
    });
  const page = async () =>
    renderToStaticMarkup(
      await PromotionPage({
        params: Promise.resolve({ id: PROMOTION }),
        searchParams: Promise.resolve({}),
      }),
    );

  it('shows a draft’s whole form, a running one’s short form, and none to a member', async () => {
    answer(promotion());
    let html = await page();
    expect(html).toContain('Change the draft');
    expect(html).toContain('value="7K3QTILES"');
    expect(html).toContain('checked=""');
    answer(promotion({ status: 'active', uses: 4, spentPaise: '20000' }));
    html = await page();
    expect(html).toContain('Change it');
    expect(html).not.toContain('name="benefitKind"');
    expect(html).toContain('min="2026-12-07"');
    fake.isOwner = false;
    html = await page();
    expect(html).not.toContain('<form');
    answer(promotion({ status: 'ended' }));
    fake.isOwner = true;
    expect(await page()).not.toContain('<form');
  });

  it('is absent for a bad id or another seller’s promotion', async () => {
    await expect(
      PromotionPage({ params: Promise.resolve({ id: 'nope' }), searchParams: Promise.resolve({}) }),
    ).rejects.toThrow('not found');
    answer(promotion());
    fake.get.mockImplementation(async (path: string) =>
      path === '/v1/orgs/{orgId}/promotions/{id}'
        ? { error: { error: { code: 'NOT_FOUND' } }, response: { status: 404 } }
        : path === '/v1/orgs/{orgId}/promotions'
          ? { data: { codePrefix: '7K3Q', promotions: [] } }
          : { data: { offers: [] } },
    );
    await expect(page()).rejects.toThrow('not found');
  });

  it('saves a draft in full with the version the page read', async () => {
    answer(promotion());
    fake.put.mockResolvedValue({ data: promotion({ version: 4 }) });
    const to = await redirectOf(
      promotionActions.updatePromotion(
        form({
          id: PROMOTION,
          version: '3',
          name: 'Tile week',
          kind: 'automatic',
          benefitKind: 'amount',
          amount: '200',
          starts: '2026-12-01',
          ends: '2026-12-10',
          budget: '5000',
          perCustomer: '2',
          codePrefix: '7K3Q',
          offerIds: [OFFER],
        }),
      ),
    );
    expect(to).toBe(`redirect /promotions/${PROMOTION}?notice=promotion_saved`);
    const [route, { body }] = fake.put.mock.calls[0]!;
    expect(route).toBe('/v1/orgs/{orgId}/promotions/{id}');
    expect(body).toMatchObject({
      version: 3,
      kind: 'automatic',
      code: null,
      benefit: { kind: 'amount', paise: '20000' },
      perCustomer: 2,
    });
  });

  it('saves a running one’s open fields only, and shows refusals', async () => {
    answer(promotion({ status: 'paused' }));
    fake.put.mockResolvedValue({ error: { error: { code: 'PROMOTION_FROZEN' } } });
    const to = await redirectOf(
      promotionActions.updatePromotion(
        form({
          id: PROMOTION,
          version: '3',
          name: 'Tile week',
          ends: '2026-12-07',
          budget: '9000',
        }),
      ),
    );
    expect(to).toBe(`redirect /promotions/${PROMOTION}?error=PROMOTION_FROZEN`);
    expect(fake.put.mock.calls[0]![1].body).toMatchObject({
      budgetPaise: '900000',
      code: '7K3QTILES',
      version: 3,
    });
    expect(
      await redirectOf(
        promotionActions.updatePromotion(form({ id: PROMOTION, version: '3', name: 'x' })),
      ),
    ).toBe(`redirect /promotions/${PROMOTION}?error=form`);
    expect(await redirectOf(promotionActions.updatePromotion(form({ id: 'nope' })))).toBe(
      'redirect /promotions',
    );
    expect(
      await redirectOf(promotionActions.updatePromotion(form({ id: PROMOTION, version: 'x' }))),
    ).toBe(`redirect /promotions/${PROMOTION}?error=form`);
  });

  it('refuses a member', async () => {
    fake.isOwner = false;
    expect(
      await redirectOf(promotionActions.updatePromotion(form({ id: PROMOTION, version: '3' }))),
    ).toBe(`redirect /promotions/${PROMOTION}?error=owners_only`);
    expect(fake.put).not.toHaveBeenCalled();
  });
});

describe('a campaign’s page and its edit', () => {
  const answer = (c: AdCampaignView) =>
    fake.get.mockImplementation(async (path: string) => {
      if (path === '/v1/orgs/{orgId}/ads/campaigns/{id}') return found(c);
      if (path === '/v1/orgs/{orgId}/network/categories') {
        return {
          data: { categories: [{ categoryId: CATEGORY, name: 'Plywood', status: 'approved' }] },
        };
      }
      return { data: { offers: [offer()] } };
    });
  const page = async () =>
    renderToStaticMarkup(
      await CampaignPage({
        params: Promise.resolve({ id: CAMPAIGN }),
        searchParams: Promise.resolve({ notice: 'campaign_saved' }),
      }),
    );

  it('shows a draft’s whole form and an approved one’s bids, budget and end', async () => {
    answer(campaign());
    let html = await page();
    expect(html).toContain('Change the draft');
    expect(html).toContain('marine plywood, bwp ply');
    expect(html).toContain('Campaign saved.');
    answer(campaign({ status: 'active', reviewNote: 'Looks good' }));
    html = await page();
    expect(html).toContain('Change it');
    expect(html).not.toContain('name="keywords"');
    expect(html).toContain('type="hidden" name="starts"');
    expect(html).toContain('Looks good');
    answer(campaign({ status: 'review', suspendedReason: null }));
    html = await page();
    expect(html).toContain('Starts on');
    expect(html).not.toContain('type="hidden" name="starts"');
    answer(campaign({ status: 'ended' }));
    expect(await page()).not.toContain('<form');
  });

  it('saves a draft in full and an approved one’s open fields', async () => {
    answer(campaign());
    fake.put.mockResolvedValue({ data: campaign() });
    const draft = await redirectOf(
      adActions.updateCampaign(
        form({
          id: CAMPAIGN,
          version: '2',
          name: 'Ply',
          keywords: 'ply',
          keywordBid: '4',
          budget: '400',
          starts: '2026-12-02',
          offerIds: [OFFER],
        }),
      ),
    );
    expect(draft).toBe(`redirect /ads/${CAMPAIGN}?notice=campaign_saved`);
    expect(fake.put.mock.calls[0]![1].body).toMatchObject({
      version: 2,
      keywords: [{ keyword: 'ply', bidPaise: '400' }],
      categories: [{ categoryId: OTHER_CATEGORY, bidPaise: '400' }],
    });
    answer(campaign({ status: 'paused' }));
    await redirectOf(
      adActions.updateCampaign(
        form({
          id: CAMPAIGN,
          version: '2',
          name: 'Ply',
          budget: '600',
          starts: '2026-12-01',
          categoryBid: '5',
        }),
      ),
    );
    expect(fake.put.mock.calls[1]![1].body).toMatchObject({
      offerIds: [OFFER],
      keywords: [
        { keyword: 'marine plywood', bidPaise: '500' },
        { keyword: 'bwp ply', bidPaise: '500' },
      ],
      categories: [
        { categoryId: CATEGORY, bidPaise: '500' },
        { categoryId: OTHER_CATEGORY, bidPaise: '500' },
      ],
    });
  });

  it('refuses a draft with no offer, a bad sum, or core-api’s refusal', async () => {
    answer(campaign());
    expect(
      await redirectOf(
        adActions.updateCampaign(
          form({ id: CAMPAIGN, version: '2', name: 'Ply', budget: '400', starts: '2026-12-02' }),
        ),
      ),
    ).toBe(`redirect /ads/${CAMPAIGN}?error=AD_CAMPAIGN_INVALID`);
    expect(
      await redirectOf(
        adActions.updateCampaign(
          form({
            id: CAMPAIGN,
            version: '2',
            name: 'Ply',
            budget: 'x',
            starts: '2026-12-02',
            offerIds: [OFFER],
          }),
        ),
      ),
    ).toBe(`redirect /ads/${CAMPAIGN}?error=AD_CAMPAIGN_INVALID`);
    answer(campaign({ status: 'active' }));
    fake.put.mockResolvedValue({ error: { error: { code: 'STALE' } } });
    expect(
      await redirectOf(
        adActions.updateCampaign(
          form({ id: CAMPAIGN, version: '1', name: 'Ply', budget: '400', starts: '2026-12-01' }),
        ),
      ),
    ).toBe(`redirect /ads/${CAMPAIGN}?error=STALE`);
    fake.get.mockResolvedValue({ error: { error: { code: 'NOT_FOUND' } } });
    expect(await redirectOf(adActions.updateCampaign(form({ id: CAMPAIGN, version: '1' })))).toBe(
      'redirect /ads?error=NOT_FOUND',
    );
  });
});
