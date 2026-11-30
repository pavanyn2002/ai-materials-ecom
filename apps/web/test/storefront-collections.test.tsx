// Collections in the shop (docs/design/marketplace-operations.md M3, §9 Q1): Catalogue's reads and
// how they fail, the CMS's featured slugs in its order, what a shelf shows, the category page's
// rule for showing its collections, the sitemap's entries, and the shelves, the homepage's band
// and the collection's page as they render.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  CollectionShelf,
  CollectionsBand,
  CollectionView,
  PlacedCollections,
} from '../src/components/storefront/collections';
import {
  BAND_CARDS,
  bandCards,
  collectionDescription,
  collectionPage,
  featuredCollections,
  featuredSlugs,
  MAX_FEATURED,
  placedCollections,
  productCountText,
  shownCollections,
  showsPlacements,
  type Collection,
} from '../src/lib/storefront/collections';
import { collectionPath } from '../src/lib/storefront/paths';
import { searchRequest } from '../src/lib/storefront/search';
import { sitemapEntries } from '../src/lib/sitemap';

const answer = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));

const card = (n: number, withImage = true) => ({
  id: `prd_${n}`,
  slug: `tile-${n}`,
  title: `Tile ${n}`,
  brand: 'Kajaria',
  image: withImage
    ? {
        id: `img_${n}`,
        url: `https://media.test/${n}.webp`,
        thumb: `https://media.test/${n}-320.webp`,
        medium: `https://media.test/${n}-1280.webp`,
      }
    : null,
  variantCount: 1,
});

const collectionOf = (
  slug: string,
  count: number,
  extra: Partial<Collection> = {},
): Collection => ({
  slug,
  title: `Warm floors ${slug}`,
  description: 'Matt tiles that stay warm underfoot.',
  styles: [],
  rooms: [],
  products: Array.from({ length: count }, (_, i) => card(i + 1, i !== 1)),
  ...extra,
});

describe('reading a collection (M3)', () => {
  it('reads a published collection by slug, cached for a minute under its tags', async () => {
    const body = collectionOf('warm-floors', 2);
    const fetchOne = answer(200, body);
    expect(await collectionPage('http://core.test', 'warm-floors', fetchOne)).toEqual(body);
    expect(fetchOne).toHaveBeenCalledWith('http://core.test/v1/catalogue/collections/warm-floors', {
      next: { tags: ['catalogue:collections', 'collection:warm-floors'], revalidate: 60 },
    });
  });

  it('answers none for an unknown, unpublished or refused slug, without asking for a bad one', async () => {
    expect(await collectionPage('http://core.test', 'draft-one', answer(404, {}))).toBeNull();
    expect(await collectionPage('http://core.test', 'x', answer(400, {}))).toBeNull();
    const never = answer(200, collectionOf('a', 1));
    expect(await collectionPage('http://core.test', '../admin', never)).toBeNull();
    expect(await collectionPage('http://core.test', '', never)).toBeNull();
    expect(never).not.toHaveBeenCalled();
  });

  it('lets core-api failing reach the error page', async () => {
    await expect(
      collectionPage('http://core.test', 'warm-floors', answer(503, {})),
    ).rejects.toThrow('503');
    await expect(
      collectionPage('http://core.test', 'warm-floors', answer(200, { slug: 'x' })),
    ).rejects.toThrow();
  });
});

describe('the collections placed on a category (M3)', () => {
  it('asks by the category’s slug and keeps those with a product on sale, at most three', async () => {
    const placed = [
      collectionOf('a', 2),
      collectionOf('empty', 0),
      collectionOf('b', 1),
      collectionOf('c', 5),
      collectionOf('d', 1),
    ];
    const fetchPlaced = answer(200, { collections: placed });
    const found = await placedCollections('http://core.test', 'floor-tiles', fetchPlaced);
    expect(found.map((c) => c.slug)).toEqual(['a', 'b', 'c']);
    expect(fetchPlaced).toHaveBeenCalledWith(
      'http://core.test/v1/catalogue/collections?category=floor-tiles',
      { next: { tags: ['catalogue:collections'], revalidate: 60 } },
    );
  });

  it('shows none when core-api cannot answer, so the category page still renders', async () => {
    expect(await placedCollections('http://core.test', 'tiles', answer(404, {}))).toEqual([]);
    expect(await placedCollections('http://core.test', 'tiles', answer(500, {}))).toEqual([]);
    expect(
      await placedCollections('http://core.test', 'tiles', answer(200, { collections: 'x' })),
    ).toEqual([]);
    expect(
      await placedCollections(
        'http://core.test',
        'tiles',
        vi.fn(async () => Promise.reject(new Error('down'))),
      ),
    ).toEqual([]);
    const never = answer(200, { collections: [] });
    expect(await placedCollections('http://core.test', 'Tiles!', never)).toEqual([]);
    expect(never).not.toHaveBeenCalled();
  });
});

describe('the homepage’s featured collections (Q1)', () => {
  it('takes the CMS’s slugs in its order: well formed, each once, at most six', () => {
    expect(featuredSlugs(null)).toEqual([]);
    expect(featuredSlugs(undefined)).toEqual([]);
    expect(featuredSlugs('warm-floors')).toEqual([]);
    expect(
      featuredSlugs([' warm-floors ', 'bath', 7, 'bath', 'Not A Slug', '../x', '', 'kitchen']),
    ).toEqual(['warm-floors', 'bath', 'kitchen']);
    const many = Array.from({ length: 9 }, (_, i) => `c-${i}`);
    expect(featuredSlugs(many)).toEqual(many.slice(0, MAX_FEATURED));
  });

  it('reads each in order and leaves out one that is gone, empty or failing', async () => {
    const read = vi.fn(async (slug: string) => {
      if (slug === 'gone') return null;
      if (slug === 'broken') throw new Error('core-api down');
      if (slug === 'empty') return collectionOf(slug, 0);
      return collectionOf(slug, 3);
    });
    const shown = await featuredCollections(['kitchen', 'gone', 'broken', 'empty', 'bath'], read);
    expect(shown.map((c) => c.slug)).toEqual(['kitchen', 'bath']);
    expect(read.mock.calls.map(([slug]) => slug)).toEqual([
      'kitchen',
      'gone',
      'broken',
      'empty',
      'bath',
    ]);
    expect(await featuredCollections(null, read)).toEqual([]);
  });

  it('keeps only collections found with a product on sale', () => {
    const a = collectionOf('a', 1);
    expect(shownCollections([null, a, collectionOf('b', 0)])).toEqual([a]);
  });
});

describe('what a shelf and a page say', () => {
  it('shows the first four products as the shop’s cards', () => {
    const cards = bandCards(collectionOf('a', 6));
    expect(cards).toHaveLength(BAND_CARDS);
    expect(cards[0]).toEqual({
      href: '/products/tile-1',
      title: 'Tile 1',
      brand: 'Kajaria',
      category: null,
      image: card(1).image,
    });
    expect(bandCards(collectionOf('a', 6), 2)).toHaveLength(2);
    expect(bandCards(collectionOf('a', 2))).toHaveLength(2);
    expect(bandCards(collectionOf('a', 2), -1)).toEqual([]);
  });

  it('counts products in Indian figures', () => {
    expect(productCountText(1, 'en')).toBe('1 product');
    expect(productCountText(0, 'en')).toBe('0 products');
    expect(productCountText(1240, 'en')).toBe('1,240 products');
    expect(productCountText(250000, 'en')).toBe('2,50,000 products');
  });

  it('describes the page in Ops’ words, else a plain line, within 160 characters', () => {
    expect(collectionDescription(collectionOf('a', 1), 'en')).toBe(
      'Matt tiles that stay warm underfoot.',
    );
    expect(collectionDescription(collectionOf('a', 1, { description: '  ' }), 'en')).toBe(
      'Warm floors a: materials from checked sellers, priced with GST.',
    );
    expect(
      collectionDescription(collectionOf('a', 1, { description: 'x'.repeat(400) }), 'en'),
    ).toHaveLength(160);
  });

  it('links a collection’s page', () => {
    expect(collectionPath('warm-floors')).toBe('/collections/warm-floors');
  });
});

describe('when a category shows its collections', () => {
  it('shows them on its first page, before the visitor narrows it', () => {
    expect(showsPlacements(searchRequest({}, 'tiles'))).toBe(true);
    expect(showsPlacements(searchRequest({ page: '1' }, 'tiles'))).toBe(true);
    expect(showsPlacements(searchRequest({ q: 'matt' }, 'tiles'))).toBe(false);
    expect(showsPlacements(searchRequest({ 'f.finish': 'matt' }, 'tiles'))).toBe(false);
    expect(showsPlacements(searchRequest({ brand: 'Kajaria' }, 'tiles'))).toBe(false);
    expect(showsPlacements(searchRequest({ page: '2' }, 'tiles'))).toBe(false);
    expect(showsPlacements(searchRequest({}, 'tiles'), 'prd_01M4T00000000000000000PRD1')).toBe(
      false,
    );
  });
});

describe('the sitemap', () => {
  it('lists the featured collections’ pages', () => {
    const urls = sitemapEntries('https://brand.example', {
      pages: {},
      cities: [],
      localities: [],
      services: [],
      collections: [{ slug: 'warm-floors' }],
    }).map((e) => e.url);
    expect(urls).toContain('https://brand.example/collections/warm-floors');
    expect(
      sitemapEntries('https://brand.example', {
        pages: {},
        cities: [],
        localities: [],
        services: [],
      }).some((e) => e.url.includes('/collections/')),
    ).toBe(false);
  });
});

describe('collections as they render', () => {
  it('shows a shelf: its title, words, first four cards (lazy) and a named "See all"', () => {
    const html = renderToStaticMarkup(
      <CollectionShelf collection={collectionOf('warm-floors', 6)} heading="h2" />,
    );
    expect(html).toContain('<h2 id="collection-warm-floors" data-slot="shelf-title"');
    expect(html).toContain('aria-labelledby="collection-warm-floors"');
    expect(html).toContain('Matt tiles that stay warm underfoot.');
    expect(html).toContain('href="/collections/warm-floors"');
    expect(html).toContain('aria-label="See all 6 products in Warm floors warm-floors"');
    expect(html).toContain('See all 6 products');
    expect(html.match(/data-slot="product-card"/g)).toHaveLength(4);
    expect(html).toContain('href="/products/tile-4"');
    expect(html).not.toContain('href="/products/tile-5"');
    expect(html).not.toContain('loading="eager"');
    // The second product has no photo: the drawn material says so.
    expect(html).toContain('No photo yet');
  });

  it('leaves out the words when Ops gave none, and takes a class for motion', () => {
    const html = renderToStaticMarkup(
      <CollectionShelf
        collection={collectionOf('bare', 1, { description: '' })}
        className="ui-reveal"
      />,
    );
    expect(html).toContain('<h3 id="collection-bare"');
    expect(html).toMatch(/data-slot="collection-shelf" class="[^"]* ui-reveal"/);
    expect(html).not.toContain('data-slot="shelf-text"');
    expect(html).toContain('See all 1 product');
  });

  it('renders the homepage’s band in the CMS’s order, and nothing without collections', () => {
    expect(renderToStaticMarkup(<CollectionsBand collections={[]} />)).toBe('');
    const html = renderToStaticMarkup(
      <CollectionsBand collections={[collectionOf('kitchen', 2), collectionOf('bath', 3)]} />,
    );
    expect(html).toContain('aria-labelledby="home-collections"');
    expect(html).toMatch(/<h2 id="home-collections"[^>]*>Collections<\/h2>/);
    expect(html.match(/<h3 /g)).toHaveLength(2);
    expect(html.indexOf('/collections/kitchen')).toBeLessThan(html.indexOf('/collections/bath'));
  });

  it('renders the collections placed on a category above its results, else nothing', () => {
    expect(renderToStaticMarkup(<PlacedCollections collections={[]} category="Tiles" />)).toBe('');
    const html = renderToStaticMarkup(
      <PlacedCollections collections={[collectionOf('warm-floors', 2)]} category="Tiles" />,
    );
    expect(html).toContain('aria-label="Collections in Tiles"');
    expect(html).toContain('<h2 id="collection-warm-floors"');
    expect(html.match(/data-slot="product-card"/g)).toHaveLength(2);
  });

  it('renders a collection’s page with every product, the first row eager', () => {
    const html = renderToStaticMarkup(
      <CollectionView collection={collectionOf('warm-floors', 6)} />,
    );
    expect(html).toMatch(/<h1[^>]*>Warm floors warm-floors<\/h1>/);
    expect(html).toContain('Collection · 6 products');
    expect(html).toMatch(/data-slot="lede"[^>]*>Matt tiles that stay warm underfoot.<\/p>/);
    expect(html).toContain('aria-label="Warm floors warm-floors"');
    expect(html.match(/data-slot="product-card"/g)).toHaveLength(6);
    expect(html.match(/loading="eager"/g)).toHaveLength(1);
    expect(html).not.toContain('data-slot="empty"');
  });

  it('says so when nothing in the collection is on sale, with a way on', () => {
    const html = renderToStaticMarkup(
      <CollectionView collection={collectionOf('sold-out', 0, { description: '' })} />,
    );
    expect(html).toMatch(/<p[^>]*>Collection<\/p>/);
    expect(html).toContain('Nothing in this collection is on sale right now.');
    expect(html).toContain('href="/products"');
    expect(html).not.toContain('data-slot="product-grid"');
    expect(html).not.toContain('data-slot="lede"');
  });
});
