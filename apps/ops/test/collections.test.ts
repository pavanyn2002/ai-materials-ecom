// Collections as Ops merchandise them (catalogue.md §3, marketplace-operations.md §4, M3): states
// and moves, the editor's ordered list by id or SKU, the form's reading, rows and placements.
import { describe, expect, it } from 'vitest';
import type { Category } from '../src/lib/catalogue';
import {
  addProduct,
  COLLECTION_STATUS,
  collectionMove,
  collectionMoves,
  collectionRow,
  isCollectionStatus,
  MAX_COLLECTION_PRODUCTS,
  moveProduct,
  orderItems,
  placementOptions,
  productForSku,
  productToken,
  readCollection,
  removeProduct,
  resolveTokens,
  tokenValue,
  type Collection,
  type CollectionFields,
  type CollectionStatus,
} from '../src/lib/collections';
import { errorText, noticeText } from '../src/lib/messages';
import { moment } from '../src/lib/orders';

const id = (n: number) => `prd_01JZ00000000000000000000${String(n).padStart(2, '0')}`;
const catId = (n: number) => `cat_01JZ00000000000000000000${String(n).padStart(2, '0')}`;

describe('collection states', () => {
  it('follows the collection state machine', () => {
    const expected: Record<CollectionStatus, CollectionStatus[]> = {
      draft: ['published', 'archived'],
      published: ['draft', 'archived'],
      archived: ['draft'],
    };
    for (const [from, to] of Object.entries(expected)) {
      expect(collectionMoves(from as CollectionStatus), from).toEqual(to);
    }
    expect(COLLECTION_STATUS.published.tone).toBe('success');
    expect(isCollectionStatus('published')).toBe(true);
    expect(isCollectionStatus('live')).toBe(false);
  });

  it('names each move by where it starts, with a notice for each', () => {
    expect(collectionMove('draft', 'published').label).toBe('Publish');
    expect(collectionMove('published', 'draft').label).toBe('Unpublish');
    expect(collectionMove('archived', 'draft').label).toBe('Restore as draft');
    expect(collectionMove('draft', 'archived').label).toBe('Archive');
    expect(collectionMove('draft', 'published').hint).toMatch(/Every product must be live/);
    for (const to of ['draft', 'published', 'archived']) {
      expect(noticeText(`collection_${to}`), to).toBeDefined();
    }
  });
});

describe('productToken', () => {
  it('reads a product id in any case, and a SKU upper-cased', () => {
    expect(productToken(` ${id(1).toLowerCase()} `)).toEqual({ kind: 'id', id: id(1) });
    expect(productToken('PRD_01jz0000000000000000000001')).toEqual({ kind: 'id', id: id(1) });
    expect(productToken(' jq-bm-01 ')).toEqual({ kind: 'sku', sku: 'JQ-BM-01' });
    expect(tokenValue({ kind: 'sku', sku: 'JQ-BM-01' })).toBe('JQ-BM-01');
    expect(tokenValue({ kind: 'id', id: id(1) })).toBe(id(1));
  });

  it('refuses what is neither', () => {
    for (const bad of ['', 'prd_123', 'ab', 'tile 600', '-TILE', 'x'.repeat(41)]) {
      expect(productToken(bad), bad).toBeNull();
    }
  });
});

describe('the ordered list', () => {
  it('adds at the end, once each, up to 60, without changing the list given', () => {
    const list = [id(1)];
    expect(addProduct(list, 'jq-bm-01')).toEqual({ ok: true, list: [id(1), 'JQ-BM-01'] });
    expect(list).toEqual([id(1)]);
    expect(addProduct(list, id(1).toLowerCase())).toEqual({
      ok: false,
      error: 'collection_duplicate',
    });
    expect(addProduct(list, 'no good')).toEqual({ ok: false, error: 'collection_product' });
    const full = Array.from({ length: MAX_COLLECTION_PRODUCTS }, (_, i) => `SKU-${i}00`);
    expect(addProduct(full, 'ONE-MORE')).toEqual({ ok: false, error: 'collection_full' });
    for (const code of ['collection_duplicate', 'collection_product', 'collection_full']) {
      expect(errorText(code), code).not.toBe(errorText('SOMETHING_NEW'));
    }
  });

  it('moves a product up or down, and not past either end', () => {
    const list = ['A', 'B', 'C'];
    expect(moveProduct(list, 1, -1)).toEqual(['B', 'A', 'C']);
    expect(moveProduct(list, 1, 1)).toEqual(['A', 'C', 'B']);
    expect(moveProduct(list, 0, -1)).toEqual(list);
    expect(moveProduct(list, 2, 1)).toEqual(list);
    expect(moveProduct(list, 5, -1)).toEqual(list);
    expect(list).toEqual(['A', 'B', 'C']);
  });

  it('removes a product by its place', () => {
    expect(removeProduct(['A', 'B', 'C'], 1)).toEqual(['A', 'C']);
    expect(removeProduct(['A'], 3)).toEqual(['A']);
  });
});

describe('readCollection', () => {
  const fields = (over: Partial<CollectionFields> = {}): CollectionFields => ({
    slug: 'monsoon-kitchens',
    title: 'Monsoon kitchens',
    description: '',
    products: [id(1), 'jq-bm-01'],
    categoryIds: [catId(1)],
    styles: [],
    rooms: [],
    ...over,
  });

  it('reads the form, keeping the products’ order', () => {
    expect(
      readCollection(
        fields({
          slug: ' Monsoon-Kitchens ',
          description: '  Warm woods ',
          categoryIds: [catId(1), catId(1)],
          styles: ['scandinavian', 'scandinavian', 'modern'],
          rooms: ['living'],
        }),
      ),
    ).toEqual({
      ok: true,
      body: {
        slug: 'monsoon-kitchens',
        title: 'Monsoon kitchens',
        description: 'Warm woods',
        categoryIds: [catId(1)],
        styles: ['scandinavian', 'modern'],
        rooms: ['living'],
      },
      tokens: [
        { kind: 'id', id: id(1) },
        { kind: 'sku', sku: 'JQ-BM-01' },
      ],
    });
    expect(readCollection(fields({ products: [], categoryIds: [] })).ok).toBe(true);
  });

  it('names what is wrong', () => {
    const many = Array.from({ length: MAX_COLLECTION_PRODUCTS + 1 }, (_, i) => `SKU-${i}00`);
    const placements = Array.from({ length: 21 }, (_, i) => catId(i));
    const cases: [Partial<CollectionFields>, string][] = [
      [{ slug: 'Monsoon Kitchens' }, 'slug'],
      [{ title: ' x ' }, 'collection_title'],
      [{ title: 'x'.repeat(121) }, 'collection_title'],
      [{ description: 'x'.repeat(2001) }, 'collection_description'],
      [{ products: ['prd_bad'] }, 'collection_products'],
      [{ products: ['jq-bm-01', 'JQ-BM-01'] }, 'collection_products'],
      [{ products: many }, 'collection_products'],
      [{ categoryIds: ['cat_bad'] }, 'collection_categories'],
      [{ categoryIds: placements }, 'collection_categories'],
      [{ styles: ['modern', 'boho', 'classic', 'minimal'] }, 'collection_styles'],
      [{ rooms: ['Living Room'] }, 'collection_styles'],
    ];
    for (const [over, error] of cases) {
      expect(readCollection(fields(over)), error).toEqual({ ok: false, error });
      expect(errorText(error), error).not.toBe(errorText('SOMETHING_NEW'));
    }
  });
});

describe('resolving SKUs', () => {
  it('finds the product whose active variant has exactly that SKU', () => {
    const rows = [
      { id: id(1), skus: ['JQ-BM-010'] },
      { id: id(2), skus: ['JQ-BM-01', 'JQ-BM-02'] },
    ];
    expect(productForSku(rows, 'JQ-BM-01')).toBe(id(2));
    expect(productForSku(rows, 'JQ-BM')).toBeNull();
  });

  it('puts the ids in order, refusing an unknown SKU or a product named twice', () => {
    const bySku = new Map([
      ['JQ-BM-01', id(2)],
      ['NOPE-1', null],
    ]);
    expect(
      resolveTokens(
        [
          { kind: 'sku', sku: 'JQ-BM-01' },
          { kind: 'id', id: id(1) },
        ],
        bySku,
      ),
    ).toEqual({ ok: true, productIds: [id(2), id(1)] });
    expect(resolveTokens([{ kind: 'sku', sku: 'NOPE-1' }], bySku)).toEqual({
      ok: false,
      error: 'collection_sku',
    });
    expect(resolveTokens([{ kind: 'sku', sku: 'UNSEEN-1' }], bySku)).toEqual({
      ok: false,
      error: 'collection_sku',
    });
    expect(
      resolveTokens(
        [
          { kind: 'id', id: id(2) },
          { kind: 'sku', sku: 'JQ-BM-01' },
        ],
        bySku,
      ),
    ).toEqual({ ok: false, error: 'collection_products' });
  });
});

describe('the editor’s list and placements', () => {
  it('names each product from the catalogue, and flags one that has gone', () => {
    const found = new Map([[id(1), { title: 'Basin mixer', status: 'draft' as const }]]);
    expect(orderItems([id(1), id(2)], found)).toEqual([
      { value: id(1), title: 'Basin mixer', state: { label: 'Draft', tone: 'neutral' } },
      {
        value: id(2),
        title: id(2),
        state: { label: 'Not found in the catalogue', tone: 'danger' },
      },
    ]);
  });

  it('offers every active category, and keeps one placed but archived since', () => {
    const category = (
      cid: string,
      name: string,
      parentId: string | null,
      status: 'active' | 'archived',
    ): Category => ({
      id: cid,
      parentId,
      slug: cid,
      name,
      position: 0,
      status,
      attributes: [],
      legalMetrology: false,
      bisScheme: null,
      bisStandard: null,
      bis: null,
      specKeys: [],
      installationPackageId: null,
      updatedAt: '2026-10-01T00:00:00Z',
    });
    const tree = [
      category('cat_k', 'Kitchen', null, 'active'),
      category('cat_s', 'Sinks', 'cat_k', 'active'),
      category('cat_o', 'Old', 'cat_k', 'archived'),
    ];
    expect(placementOptions(tree, ['cat_o', 'cat_x'])).toEqual([
      { value: 'cat_k', label: 'Kitchen' },
      { value: 'cat_s', label: 'Kitchen › Sinks' },
      { value: 'cat_o', label: 'Kitchen › Old (archived)' },
      { value: 'cat_x', label: 'cat_x (archived)' },
    ]);
    expect(placementOptions(tree, ['cat_s'])).toHaveLength(2);
  });
});

describe('collectionRow', () => {
  const collection = (over: Partial<Collection> = {}): Collection => ({
    id: 'col_01JZ0000000000000000000001',
    slug: 'monsoon-kitchens',
    title: 'Monsoon kitchens',
    description: '',
    status: 'published',
    productIds: [id(1), id(2)],
    categoryIds: ['cat_k', 'cat_gone'],
    styles: [],
    rooms: [],
    rule: null,
    ruleStale: false,
    publishedAt: '2026-10-10T00:00:00Z',
    updatedAt: '2026-10-17T06:30:00Z',
    ...over,
  });

  it('maps a collection with its products and the pages it shows on', () => {
    expect(collectionRow(collection(), new Map([['cat_k', 'Kitchen']]))).toEqual({
      id: 'col_01JZ0000000000000000000001',
      slug: 'monsoon-kitchens',
      title: 'Monsoon kitchens',
      status: 'published',
      statusLabel: 'Published',
      tone: 'success',
      products: '2 products',
      stale: false,
      placements: 'Kitchen; cat_gone',
      updated: moment('2026-10-17T06:30:00Z'),
    });
    expect(
      collectionRow(collection({ productIds: [id(1)], categoryIds: [] }), new Map()),
    ).toMatchObject({
      products: '1 product',
      placements: 'No category pages',
    });
  });

  it('explains the catalogue’s refusals on a collection', () => {
    expect(errorText('COLLECTION_INVALID')).toMatch(/only live products/);
    expect(errorText('COLLECTION_EMPTY')).toMatch(/at least one product/);
    expect(errorText('PRODUCT_UNKNOWN')).toMatch(/not in the catalogue/);
    expect(errorText('CATEGORY_UNKNOWN')).toMatch(/no longer in the catalogue/);
    expect(errorText('collection_sku')).toMatch(/matches no product/);
  });
});
