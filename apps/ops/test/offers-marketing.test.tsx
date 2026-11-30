// Sellers' offers and marketing in Ops (offers-marketing-screens.md; FS-07): an offer's page
// (its stock movements and the buy box for its product, asked again for a city and quantity), a
// disputed ad day voided and the month's ad invoices issued by hand, a seller's promotion ended by
// its id, and a platform template marked advanced. Each action checks its permission before
// core-api is called. The session, core-api and the redirect are faked.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn() };
const permissions = { list: [] as string[] };

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('../src/lib/server', () => ({
  coreApi: () => api,
  requireStaff: async () => ({
    token: 'tok',
    userId: 'usr_1',
    displayName: null,
    roles: ['ops'],
    permissions: permissions.list,
  }),
  can: (staff: { permissions: string[] }, p: string) => staff.permissions.includes(p),
}));

const { buyBoxQuery, signed, wordFor, MOVEMENT_WORDS } = await import('../src/lib/offers');
const { default: OfferPage } = await import('../src/app/(shell)/commerce/offers/[offerId]/page');
const ads = await import('../src/app/(shell)/admin/ads/actions');
const { endSellerPromotion } = await import('../src/app/(shell)/admin/promotions/actions');
const { setTemplateAdvanced } =
  await import('../src/app/(shell)/admin/templates/[templateId]/actions');
const { errorText, noticeText } = await import('../src/lib/messages');

const OFFER = 'cpi_0123456789ABCDEFGHJKMNPQRS';
const RIVAL = 'cpi_0123456789ABCDEFGHJKMNPQ02';
const SELLER = 'org_0123456789ABCDEFGHJKMNPQRS';
const CAMPAIGN = 'adc_0123456789ABCDEFGHJKMNPQRS';
const PROMOTION = 'prm_0123456789ABCDEFGHJKMNPQRS';

const form = (entries: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.append(k, v);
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

const offer = {
  id: OFFER,
  sellerOrgId: SELLER,
  variantId: 'var_0123456789ABCDEFGHJKMNPQRS',
  sku: 'PLY-18',
  title: 'BWP plywood 18 mm',
  locationId: 'slo_0123456789ABCDEFGHJKMNPQRS',
  locationCode: 'BLR-1',
  city: 'Bengaluru',
  pricePaise: '245000',
  mrpPaise: null,
  unit: 'NOS',
  leadDays: 2,
  minQuantity: 1,
  maxQuantity: null,
  stock: { tracked: true, onHand: 40, reserved: 2, available: 38 },
  lowStockThreshold: 5,
  lowStock: false,
  status: 'active',
  blocked: null,
};

const ranked = (offerId: string, pricePaise: string) => ({
  offerId,
  sellerOrgId: SELLER,
  pricePaise,
  mrpPaise: null,
  unit: 'NOS',
  gstRateBps: 1800,
  minQuantity: 1,
  maxQuantity: null,
  deliveryDays: 3,
  freightPaise: null,
  landedPricePaise: null,
  unitWithGstPaise: null,
  lineGstPaise: null,
  lineTotalPaise: null,
  locationId: null,
  city: 'Bengaluru',
  leadDays: 2,
  ratingTenths: 43,
  available: 38,
  stockCountedAt: null,
});

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
  api.PUT.mockReset();
  permissions.list = [];
});

describe('an offer’s words', () => {
  it('reads the buy box’s question from the link, falling back to the offer’s city', () => {
    expect(buyBoxQuery({}, 'Bengaluru')).toEqual({ city: 'Bengaluru', quantity: 1 });
    expect(
      buyBoxQuery({ city: ['Mysuru'], pincode: '570001', quantity: '12' }, 'Bengaluru'),
    ).toEqual({
      city: 'Mysuru',
      pincode: '570001',
      quantity: 12,
    });
    expect(buyBoxQuery({ city: 'X', pincode: '0123', quantity: '-2' }, 'Pune')).toEqual({
      city: 'Pune',
      quantity: 1,
    });
  });

  it('signs a change and names a code it knows', () => {
    expect([signed(5), signed(-3), signed(0)]).toEqual(['+5', '−3', '0']);
    expect(wordFor(MOVEMENT_WORDS, 'sold')).toBe('Sold');
    expect(wordFor(MOVEMENT_WORDS, 'teleported')).toBe('teleported');
  });
});

describe('an offer’s page', () => {
  const answer = () =>
    api.GET.mockImplementation(async (path: string, init: { params: { query?: unknown } }) => {
      if (path === '/admin/commerce/offers') return { data: { offers: [offer] } };
      if (path === '/admin/commerce/offers/{offerId}/movements') {
        return {
          data: {
            movements: [
              {
                id: 'smv_1',
                kind: 'sold',
                source: 'checkout',
                onHandDelta: -2,
                reservedDelta: -2,
                onHandBefore: 42,
                onHandAfter: 40,
                reservedAfter: 0,
                reservationId: null,
                reason: null,
                observedAt: null,
                superseded: null,
                createdAt: '2026-11-25T06:00:00.000Z',
              },
              {
                id: 'smv_2',
                kind: 'counted',
                source: 'tally',
                onHandDelta: 0,
                reservedDelta: 0,
                onHandBefore: 42,
                onHandAfter: 42,
                reservedAfter: 2,
                reservationId: null,
                reason: null,
                observedAt: '2026-11-24T06:00:00.000Z',
                superseded: { proposedOnHand: 30, newerAt: '2026-11-24T07:00:00.000Z' },
                createdAt: '2026-11-24T08:00:00.000Z',
              },
            ],
          },
        };
      }
      if (path === '/admin/commerce/buy-box') {
        expect(init.params.query).toMatchObject({
          variantId: offer.variantId,
          city: 'Mysuru',
          quantity: 3,
        });
        return {
          data: {
            variantId: offer.variantId,
            city: 'Mysuru',
            quantity: 3,
            winner: ranked(RIVAL, '240000'),
            others: [ranked(OFFER, '245000')],
            excluded: [
              {
                offerId: 'cpi_X',
                sellerOrgId: SELLER,
                locationId: null,
                pricePaise: '200000',
                reasons: ['out_of_stock', 'location_closed'],
              },
            ],
          },
        };
      }
      throw new Error(path);
    });

  const page = async (query: Record<string, string>) =>
    renderToStaticMarkup(
      await OfferPage({
        params: Promise.resolve({ offerId: OFFER }),
        searchParams: Promise.resolve(query),
      }),
    );

  it('shows the movements and the buy box with who is left out and why', async () => {
    permissions.list = ['commerce:read'];
    answer();
    const html = await page({ sellerOrgId: SELLER, city: 'Mysuru', quantity: '3' });
    expect(html).toContain('BWP plywood 18 mm');
    expect(html).toContain('Sold');
    expect(html).toContain('(checkout)');
    expect(html).toContain('−2 → 40');
    expect(html).toContain('Older count of 30, not applied');
    expect(html).toContain('Winner');
    expect(html).toContain('2, this offer');
    expect(html).toContain('Not enough stock; Its location is closed');
    expect(html).toContain('4.3');
  });

  it('is absent without commerce:read, for a bad id, or an offer not the seller’s', async () => {
    await expect(page({ sellerOrgId: SELLER })).rejects.toThrow('not found');
    permissions.list = ['commerce:read'];
    await expect(page({ sellerOrgId: 'nope' })).rejects.toThrow('not found');
    api.GET.mockImplementation(async (path: string) =>
      path === '/admin/commerce/offers' ? { data: { offers: [] } } : { data: { movements: [] } },
    );
    await expect(page({ sellerOrgId: SELLER })).rejects.toThrow('not found');
  });
});

describe('sponsored campaigns by hand', () => {
  it('voids a disputed day with ads:manage, and refuses a role without it', async () => {
    expect(
      await redirectOf(
        ads.voidCampaignDay(form({ id: CAMPAIGN, day: '2026-11-20', reason: 'Bot clicks' })),
      ),
    ).toBe('redirect:/admin/ads?error=ads_forbidden');
    permissions.list = ['ads:manage'];
    expect(
      await redirectOf(
        ads.voidCampaignDay(form({ id: CAMPAIGN, day: 'today', reason: 'Bot clicks' })),
      ),
    ).toBe('redirect:/admin/ads?error=ad_void_form');
    api.POST.mockResolvedValue({
      data: { campaignId: CAMPAIGN, day: '2026-11-20', clicks: 7, amountPaise: '3500' },
    });
    expect(
      await redirectOf(
        ads.voidCampaignDay(form({ id: CAMPAIGN, day: '2026-11-20', reason: 'Bot clicks' })),
      ),
    ).toBe('redirect:/admin/ads?notice=ad_day_voided');
    expect(api.POST).toHaveBeenCalledWith('/admin/ads/campaigns/{id}/days/{day}/void', {
      params: { path: { id: CAMPAIGN, day: '2026-11-20' } },
      body: { reason: 'Bot clicks' },
    });
    api.POST.mockResolvedValue({ error: { error: { code: 'AD_DAY_INVOICED' } } });
    expect(
      await redirectOf(
        ads.voidCampaignDay(form({ id: CAMPAIGN, day: '2026-10-20', reason: 'Bot clicks' })),
      ),
    ).toBe('redirect:/admin/ads?error=AD_DAY_INVOICED');
    expect(errorText('AD_DAY_INVOICED')).toMatch(/already invoiced/);
  });

  it('issues the month’s ad invoices for Finance only', async () => {
    permissions.list = ['ads:manage'];
    expect(await redirectOf(ads.issueAdStatements())).toBe(
      'redirect:/admin/ads?error=ads_invoices_forbidden',
    );
    permissions.list = ['ads:invoices:issue'];
    api.POST.mockResolvedValue({ data: { written: 3, issued: 3, pending: 0 } });
    expect(await redirectOf(ads.issueAdStatements())).toBe(
      'redirect:/admin/ads?notice=ad_statements_issued',
    );
    api.POST.mockResolvedValue({ data: { written: 3, issued: 1, pending: 2 } });
    expect(await redirectOf(ads.issueAdStatements())).toBe(
      'redirect:/admin/ads?notice=ad_statements_pending',
    );
    expect(noticeText('ad_statements_pending')).toMatch(/Nothing is issued twice/);
  });
});

describe('a seller’s promotion ended by Ops', () => {
  it('ends it by id with a reason, for promotions:manage only', async () => {
    const send = form({ sellerPromotionId: PROMOTION, reason: 'Misleading MRP' });
    expect(await redirectOf(endSellerPromotion(send))).toBe(
      'redirect:/admin/promotions?error=promotions_forbidden#seller-promotion',
    );
    permissions.list = ['promotions:manage'];
    expect(
      await redirectOf(
        endSellerPromotion(form({ sellerPromotionId: 'prm_x', reason: 'Misleading' })),
      ),
    ).toBe('redirect:/admin/promotions?error=seller_promotion_form#seller-promotion');
    api.POST.mockResolvedValue({ data: { id: PROMOTION, status: 'ended', version: 4 } });
    expect(await redirectOf(endSellerPromotion(send))).toBe(
      'redirect:/admin/promotions?notice=seller_promotion_ended#seller-promotion',
    );
    expect(api.POST).toHaveBeenCalledWith('/admin/pricing/seller-promotions/{id}/end', {
      params: { path: { id: PROMOTION } },
      body: { reason: 'Misleading MRP' },
    });
    api.POST.mockResolvedValue({ error: { error: { code: 'NOT_FOUND' } } });
    expect(await redirectOf(endSellerPromotion(send))).toBe(
      'redirect:/admin/promotions?error=NOT_FOUND#seller-promotion',
    );
  });
});

describe('a platform template marked advanced', () => {
  const TEMPLATE = 'tpl_0123456789ABCDEFGHJKMNPQRS';
  it('marks and unmarks it for templates:manage only', async () => {
    expect(
      await redirectOf(setTemplateAdvanced(form({ templateId: TEMPLATE, advanced: 'true' }))),
    ).toBe(`redirect:/admin/templates/${TEMPLATE}?error=templates_forbidden`);
    permissions.list = ['templates:manage'];
    api.PUT.mockResolvedValue({ data: { id: TEMPLATE, advanced: true } });
    expect(
      await redirectOf(setTemplateAdvanced(form({ templateId: TEMPLATE, advanced: 'true' }))),
    ).toBe(`redirect:/admin/templates/${TEMPLATE}?notice=template_advanced_on`);
    expect(api.PUT).toHaveBeenCalledWith('/v1/platform/templates/{templateId}/advanced', {
      params: { path: { templateId: TEMPLATE } },
      body: { advanced: true },
    });
    expect(
      await redirectOf(setTemplateAdvanced(form({ templateId: TEMPLATE, advanced: 'false' }))),
    ).toBe(`redirect:/admin/templates/${TEMPLATE}?notice=template_advanced_off`);
  });
});
