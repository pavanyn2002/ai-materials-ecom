// The Fees page per edition (docs/design/editions.md §4.4, FE-05): trade tiers are the store's
// (`pricing.tradePricing`) and rate cards Projects' (`pricing.rateCards`). Without the store the
// page neither reads trade tiers (core-api refuses them) nor shows their lists; without Projects it
// names no rate cards. Combined reads and shows everything, as before (E4).
import { editionFrom, type Edition } from '@platform/kernel';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const core = { GET: vi.fn(), POST: vi.fn() };
let current: Edition = 'combined';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
  notFound: () => {
    throw new Error('not found');
  },
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock('../src/lib/server', () => ({
  coreApi: () => core,
  edition: async () => editionFrom({ edition: current }),
  publicSettings: async () => ({}),
  settingInForce: async () => undefined,
  requireStaff: async () => ({
    token: 'tok',
    userId: 'usr_me',
    displayName: null,
    roles: ['admin'],
    permissions: ['pricing:read'],
  }),
  can: (staff: { permissions: string[] }, p: string) => staff.permissions.includes(p),
}));

const { default: PricingPage } = await import('../src/app/(shell)/admin/pricing/page');

/** Every list empty: what a fresh stack answers. */
const ANSWERS: Record<string, unknown> = {
  '/admin/pricing/rules': { rules: [] },
  '/admin/pricing/tax-rates': { taxRates: [] },
  '/admin/pricing/levies': { levies: [], rates: [] },
  '/admin/pricing/trade-tiers': { tradeTiers: [] },
  '/admin/pricing/trade-volume-rules': { rules: [] },
};

async function render(edition: Edition) {
  current = edition;
  return renderToStaticMarkup(await PricingPage({ searchParams: Promise.resolve({}) }));
}

const asked = () => core.GET.mock.calls.map(([path]) => path as string);

beforeEach(() => {
  core.GET.mockReset();
  core.GET.mockImplementation(async (path: string) => ({ data: ANSWERS[path] }));
});

describe('the Fees page per edition', () => {
  it('reads and shows trade tiers and names rate cards in Combined', async () => {
    const html = await render('combined');
    expect(asked()).toContain('/admin/pricing/trade-tiers');
    expect(asked()).toContain('/admin/pricing/trade-volume-rules');
    expect(html).toContain('id="trade-tiers"');
    expect(html).toContain('id="volume-rules"');
    expect(html).toContain('href="/admin/rate-cards"');
  });

  it('neither reads nor shows trade tiers without the store', async () => {
    const html = await render('projects');
    expect(asked()).not.toContain('/admin/pricing/trade-tiers');
    expect(asked()).not.toContain('/admin/pricing/trade-volume-rules');
    expect(html).not.toContain('id="trade-tiers"');
    expect(html).not.toContain('id="volume-rules"');
    expect(html).not.toContain('trade tiers');
    expect(html).toContain('href="/admin/rate-cards"');
    expect(html).toContain('Commission, platform fees and GST rates');
  });

  it('names no rate cards without Projects, and keeps trade tiers', async () => {
    const html = await render('materials');
    expect(asked()).toContain('/admin/pricing/trade-tiers');
    expect(html).toContain('id="trade-tiers"');
    expect(html).not.toContain('href="/admin/rate-cards"');
  });
});
