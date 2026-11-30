// Compare's limits (docs/design/storefront.md SF5): four at most, one category, each once; the
// tray as stored in the browser and the page's URL; the rows side by side.
import { describe, expect, it } from 'vitest';
import type { Product, Variant } from '../src/lib/storefront/catalogue';
import {
  addToCompare,
  compareHref,
  compareRows,
  decodeState,
  EMPTY,
  encodeState,
  MAX_COMPARE,
  oneCategory,
  parseItems,
  removeFromCompare,
  startWith,
  type CompareState,
} from '../src/lib/storefront/compare';

const item = (n: number) => ({ slug: `tile-${n}`, sku: `TILE-${n}00` });

describe('the tray (SF5)', () => {
  it('holds four of one category, refusing a fifth, another category and a repeat', () => {
    let state: CompareState = EMPTY;
    for (let n = 1; n <= MAX_COMPARE; n += 1) {
      const added = addToCompare(state, item(n), 'floor-tiles');
      expect(added.ok).toBe(true);
      if (added.ok) state = added.state;
    }
    expect(state.items).toHaveLength(4);
    expect(addToCompare(state, item(5), 'floor-tiles')).toEqual({ ok: false, reason: 'full' });
    expect(addToCompare(state, item(1), 'floor-tiles')).toEqual({ ok: false, reason: 'already' });
    expect(addToCompare(state, item(6), 'paints')).toEqual({ ok: false, reason: 'other_category' });
    // Refused means unchanged.
    expect(state.items.map((i) => i.slug)).toEqual(['tile-1', 'tile-2', 'tile-3', 'tile-4']);

    const fewer = removeFromCompare(state, item(2));
    expect(fewer.items).toHaveLength(3);
    expect(addToCompare(fewer, item(5), 'floor-tiles').ok).toBe(true);
    // An empty tray takes any category.
    const emptied = [1, 2, 3, 4].reduce((s, n) => removeFromCompare(s, item(n)), state);
    expect(emptied).toEqual(EMPTY);
    expect(addToCompare(emptied, item(6), 'paints')).toEqual({
      ok: true,
      state: { category: 'paints', items: [item(6)] },
    });
    expect(startWith(item(7), 'paints')).toEqual({ category: 'paints', items: [item(7)] });
  });

  it('reads back only a well-formed tray from storage', () => {
    const state = { category: 'floor-tiles', items: [item(1), item(2)] };
    expect(decodeState(encodeState(state))).toEqual(state);
    for (const bad of [
      null,
      'not json',
      '[]',
      JSON.stringify({ category: 'Bad Slug', items: [item(1)] }),
      JSON.stringify({ category: 'floor-tiles', items: 'x' }),
      JSON.stringify({ category: 'floor-tiles', items: [] }),
    ]) {
      expect(decodeState(bad)).toEqual(EMPTY);
    }
    const tooMany = { category: 'floor-tiles', items: [1, 2, 3, 4, 5, 6].map(item) };
    expect(decodeState(JSON.stringify(tooMany)).items).toHaveLength(4);
    const mixed = { category: 'floor-tiles', items: [item(1), { slug: '../x', sku: 'a' }] };
    expect(decodeState(JSON.stringify(mixed)).items).toEqual([item(1)]);
  });

  it('carries the items in the compare page’s URL, each once, the first four', () => {
    const href = compareHref([item(1), item(2)]);
    expect(href).toBe('/compare?items=tile-1~TILE-100,tile-2~TILE-200');
    expect(parseItems('tile-1~TILE-100,tile-2~TILE-200')).toEqual([item(1), item(2)]);
    expect(parseItems('tile-1~TILE-100,tile-1~TILE-100,bad~,~X,UP~TILE-1,a~b')).toEqual([item(1)]);
    expect(parseItems([1, 2, 3, 4, 5].map((n) => `tile-${n}~TILE-${n}00`).join(','))).toHaveLength(
      4,
    );
    expect(parseItems(undefined)).toEqual([]);
    expect(compareHref([])).toBe('/compare');
  });
});

const variant = (sku: string, attributes: Record<string, unknown>, net = '1.44'): Variant => ({
  id: `var_01M4T0000000000000000000${sku.slice(-2)}`,
  sku,
  attributes,
  gtin: null,
  mrpPaise: null,
  netQuantity: net,
  netQuantityUnit: 'm2',
});

const product = (
  slug: string,
  leaf: string,
  attributes: Record<string, unknown>,
  v: Variant,
): Product => ({
  id: `prd_${slug}`,
  slug,
  title: slug,
  brand: 'Kajaria',
  description: '',
  path: [
    { slug: 'tiles', name: 'Tiles' },
    { slug: leaf, name: leaf },
  ],
  attributes,
  attributeDefs: [
    { key: 'material', label: 'Material', type: 'enum', level: 'product' },
    { key: 'finish', label: 'Finish', type: 'enum', level: 'variant' },
    { key: 'thickness', label: 'Thickness', type: 'number', unit: 'mm', level: 'variant' },
    { key: 'colour', label: 'Colour', type: 'text', level: 'variant' },
  ],
  images: [],
  variants: [v],
  declarations: null,
  bis: null,
});

describe('side by side', () => {
  const a = product(
    'a',
    'floor-tiles',
    { material: 'vitrified' },
    variant('A-01', { finish: 'matt', thickness: 9 }),
  );
  const b = product(
    'b',
    'floor-tiles',
    { material: 'vitrified' },
    variant('B-02', { finish: 'glossy', thickness: 9 }, '1.08'),
  );
  const c = product(
    'c',
    'wall-tiles',
    { material: 'ceramic' },
    variant('C-03', { finish: 'matt' }),
  );
  const column = (p: Product) => ({
    item: { slug: p.slug, sku: p.variants[0]!.sku },
    product: p,
    variant: p.variants[0]!,
  });

  it('keeps the first column’s category and counts the others out (SF5)', () => {
    const { kept, refused } = oneCategory([column(a), column(c), column(b)]);
    expect(kept.map((k) => k.product.slug)).toEqual(['a', 'b']);
    expect(refused).toBe(1);
    expect(oneCategory([])).toEqual({ kept: [], refused: 0 });
  });

  it('lines up the category’s attributes, marks what differs and leaves out what nobody has', () => {
    expect(compareRows([column(a), column(b)], 'en')).toEqual([
      { label: 'Material', values: ['Vitrified', 'Vitrified'], differs: false },
      { label: 'Finish', values: ['Matt', 'Glossy'], differs: true },
      { label: 'Thickness', values: ['9 mm', '9 mm'], differs: false },
      { label: 'Net quantity', values: ['1.44 m²', '1.08 m²'], differs: true },
    ]);
  });
});
