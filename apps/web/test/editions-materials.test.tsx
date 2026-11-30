// The Materials product's parts of the shared pages (docs/design/editions.md §4.4, §8): the home's
// shop bands in the visitor's taste, the sitemap's shop pages and trade events, the guest board and
// cart moved in at sign-in, and the coupon's cart action. What a tree without the shop reads
// instead is in editions-off.test.ts.
import { describe, expect, it, vi } from 'vitest';

const data = vi.hoisted(() => ({
  tree: vi.fn(),
  homepageCollections: vi.fn(),
  shopForSitemap: vi.fn(),
  moveGuestBoardInto: vi.fn(),
  moveGuestCartInto: vi.fn(),
}));
vi.mock('../src/lib/storefront/data', () => ({
  tree: data.tree,
  homepageCollections: data.homepageCollections,
  shopForSitemap: data.shopForSitemap,
}));
vi.mock('../src/lib/storefront/guest-move', () => ({
  moveGuestBoardInto: data.moveGuestBoardInto,
  moveGuestCartInto: data.moveGuestCartInto,
}));
vi.mock('../src/app/actions/cart', () => ({ applyCartCoupon: async () => undefined }));

const shop = await import('../src/editions/materials');
const seam = await import('../src/editions');
const { MaterialIndex } = await import('../src/components/home/bands');
const { CollectionsBand } = await import('../src/components/storefront/collections');

const category = (id: string, parentId: string | null) => ({
  id,
  parentId,
  slug: id,
  name: id,
  position: 0,
  facets: [],
});
const collection = (slug: string, styles: string[]) => ({ slug, styles, rooms: [] });
const props = (node: unknown) => (node as { props: Record<string, unknown> }).props;

describe('the home’s shop', () => {
  it('counts the top categories and orders the featured collections by the visitor’s taste', async () => {
    // Arrange
    data.tree.mockResolvedValue([
      category('tiles', null),
      category('paint', null),
      category('wall-tiles', 'tiles'),
    ]);
    data.homepageCollections.mockResolvedValue([
      collection('classic', ['classic']),
      collection('modern', ['modern']),
    ]);

    // Act
    const home = await shop.homeShop(
      Promise.resolve(['classic', 'modern']),
      Promise.resolve({
        styles: ['modern'],
        rooms: [],
      }),
    );

    // Assert
    expect(home.categories).toBe(2);
    expect((home.index as { type: unknown }).type).toBe(MaterialIndex);
    expect(props(home.index).categories).toHaveLength(2);
    expect((home.collections as { type: unknown }).type).toBe(CollectionsBand);
    expect((props(home.collections).collections as { slug: string }[]).map((c) => c.slug)).toEqual([
      'modern',
      'classic',
    ]);
    expect(props(home.collections).styled).toBe(true);
    expect(data.homepageCollections).toHaveBeenCalledWith(['classic', 'modern']);
  });

  it('shows no categories when the tree cannot be read, and no band when the CMS fails', async () => {
    // Arrange
    data.tree.mockResolvedValue(null);
    data.homepageCollections.mockClear();

    // Act
    const home = await shop.homeShop(Promise.reject(new Error('cms down')), Promise.resolve(null));

    // Assert
    expect(home.categories).toBe(0);
    expect(props(home.index).categories).toEqual([]);
    expect(props(home.collections).collections).toEqual([]);
    expect(data.homepageCollections).not.toHaveBeenCalled();
  });
});

describe('the sitemap’s shop pages', () => {
  const reader = (homepage: Promise<unknown>, events: Promise<unknown[]>) =>
    ({ global: () => homepage, all: () => events }) as never;

  it('lists the categories, products, featured collections and trade events', async () => {
    // Arrange
    data.shopForSitemap.mockResolvedValue({
      categories: [{ slug: 'tiles' }],
      products: [{ slug: 'grey-tile' }],
    });
    data.homepageCollections.mockResolvedValue([collection('modern', [])]);
    const events = [{ slug: 'expo', updatedAt: '2026-11-01T00:00:00.000Z' }];

    // Act
    const pages = await shop.sitemapShop(
      reader(Promise.resolve({ featuredCollections: ['modern'] }), Promise.resolve(events)),
    );

    // Assert
    expect(pages).toEqual({
      categories: [{ slug: 'tiles' }],
      products: [{ slug: 'grey-tile' }],
      collections: [{ slug: 'modern' }],
      events,
    });
  });

  it('leaves out the collections and events the CMS cannot give', async () => {
    // Arrange
    data.shopForSitemap.mockResolvedValue({ categories: [], products: [] });

    // Act
    const pages = await shop.sitemapShop(
      reader(Promise.reject(new Error('down')), Promise.reject(new Error('down'))),
    );

    // Assert
    expect(pages.collections).toEqual([]);
    expect(pages.events).toEqual([]);
  });
});

describe('signing in', () => {
  it('moves the guest board, then the cart, and says how many cart lines were left out', async () => {
    // Arrange
    const order: string[] = [];
    data.moveGuestBoardInto.mockImplementation(async () => {
      order.push('board');
      return 'moved';
    });
    data.moveGuestCartInto.mockImplementation(async () => {
      order.push('cart');
      return { result: 'merged', skipped: 2 };
    });

    // Act
    const moved = await shop.moveGuestShopInto('token', 'en');

    // Assert
    expect(order).toEqual(['board', 'cart']);
    expect(moved.skipped).toBe(2);
    expect(data.moveGuestBoardInto).toHaveBeenCalledWith('token', 'en');
  });
});

describe('the seam', () => {
  it('hands the shared pages the shop’s parts where the tree has the shop', () => {
    expect(seam.homeShop).toBe(shop.homeShop);
    expect(seam.sitemapShop).toBe(shop.sitemapShop);
    expect(seam.moveGuestShopInto).toBe(shop.moveGuestShopInto);
    expect(typeof seam.applyCartCoupon).toBe('function');
  });
});
