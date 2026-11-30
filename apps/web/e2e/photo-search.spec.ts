// R2-12's search by photo (docs/design/visual-search.md §8): three tiles with distinct photos (red
// stripes, blue checks, green speckles), offered by the smoke run's anchor seller in Bengaluru; a
// visitor chooses the red tile's photo on /search/photo and that tile comes first, and stays first
// with a brand filter on. Axe finds no serious violation. Then the plan's budget: 50 photo searches
// on the seeded catalogue answer with a p95 under 300 ms.
//
// Needs the local stack with search (as storefront-gaps.spec.ts): `docker compose --profile search
// up -d`, `pnpm db:reset` (Search's mock image embeddings and LocalStack's media URL), `pnpm dev`,
// and the smoke run (global setup). Reruns upload new photos and re-import the same three tiles.
import { deflateSync } from 'node:zlib';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { expect, test } from '@playwright/test';
import { noSeriousViolations } from './journey';
import { cachedSellerToken, coreApi, staffToken } from './stack';

const CORE_API = 'http://localhost:4002';
const SEARCH = 'http://localhost:4006';
const BRAND = 'E2E Photo Tiles';
const BUDGET_MS = 300;
const RUNS = 50;

type Rgb = readonly [number, number, number];
type Pixel = (x: number, y: number) => Rgb;

const PICTURES: Record<'red' | 'blue' | 'green', Pixel> = {
  red: (x, y) => ((x + y) % 24 < 12 ? [200, 30, 30] : [240, 140, 40]),
  blue: (x, y) => {
    const odd = (Math.floor(x / 20) + Math.floor(y / 20)) % 2 === 1;
    return odd ? [30, 60, 200] : [250, 250, 250];
  },
  green: (x, y) => {
    const v = Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43_758.5453) % 1;
    return [30 + v * 40, 120 + v * 100, 40 + v * 30];
  },
};

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (bytes: Buffer) => {
  let c = 0xffffffff;
  for (const byte of bytes) c = (CRC[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};

/** A 240 × 240 RGB PNG drawn pixel by pixel, as a phone's photo of the tile. */
function png(pixel: Pixel, size = 240): Buffer {
  const rows = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 3 + 1);
    for (let x = 0; x < size; x += 1) {
      const rgb = pixel(x, y);
      for (let c = 0; c < 3; c += 1) rows[row + 1 + x * 3 + c] = Math.round(rgb[c]!);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const PHOTOS = { red: png(PICTURES.red), blue: png(PICTURES.blue), green: png(PICTURES.green) };

const PRODUCTS = {
  red: { slug: 'e2e-photo-red', title: 'Photo spec red stripe tile', sku: 'E2E-PHOTO-1' },
  blue: { slug: 'e2e-photo-blue', title: 'Photo spec blue check tile', sku: 'E2E-PHOTO-2' },
  green: { slug: 'e2e-photo-green', title: 'Photo spec green speckle tile', sku: 'E2E-PHOTO-3' },
} as const;
type Name = keyof typeof PRODUCTS;

type Api = ReturnType<typeof coreApi>;

/** A catalogue image through Media's presigned PUT, once its variants are ready. */
async function catalogueImage(api: Api, bytes: Buffer): Promise<string> {
  const upload = await api.POST('/v1/media/uploads', {
    body: { purpose: 'catalogue_image', contentType: 'image/png', sizeBytes: bytes.byteLength },
  });
  expect(upload.data, JSON.stringify(upload.error)).toBeTruthy();
  await fetch(upload.data!.upload.url, {
    method: 'PUT',
    headers: upload.data!.upload.headers as Record<string, string>,
    body: bytes,
  });
  const mediaId = upload.data!.id;
  await api.POST('/v1/media/{mediaId}/complete', { params: { path: { mediaId } } });
  await expect(async () => {
    const { data } = await api.GET('/v1/media/{mediaId}', { params: { path: { mediaId } } });
    expect(data?.status).toBe('ready');
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  return mediaId;
}

const tile = (categoryId: string, name: Name, imageId: string) => ({
  categoryId,
  slug: PRODUCTS[name].slug,
  title: PRODUCTS[name].title,
  brand: BRAND,
  description: 'A glazed vitrified tile for floors, listed by the photo search run.',
  hsn: '69072100',
  attributes: { material: 'vitrified', room: ['living'] },
  imageIds: [imageId],
  genericName: 'Floor tile',
  manufacturerName: 'E2E Photo Tiles Ltd',
  manufacturerAddress: 'Plot 3, Ceramic Zone, Morbi, Gujarat 363642',
  countryOfOrigin: 'IN',
  consumerCare: 'care@e2e-photo.example',
  variants: [
    {
      sku: PRODUCTS[name].sku,
      attributes: { finish: 'matt', size: '600 x 600', pieces_per_box: 4, coverage_per_box: 15.5 },
      mrpPaise: '600000',
      netQuantity: '1.440',
      netQuantityUnit: 'm2',
    },
  ],
});

/** Seller Hub's category approval (seller-hub.md S2): the seller asks for tiles, Ops approve. */
async function approveTiles(ops: Api, orgId: string, categoryId: string) {
  const seller = coreApi(await cachedSellerToken());
  const path = { params: { path: { orgId } } };
  const mine = await seller.GET('/v1/orgs/{orgId}/network/categories', path);
  const status = mine.data?.categories.find((c) => c.categoryId === categoryId)?.status;
  if (status === 'approved') return;
  if (status !== 'requested') {
    const asked = await seller.POST('/v1/orgs/{orgId}/network/categories', {
      ...path,
      body: { categoryId, note: 'E2E run: we stock floor tiles.' },
    });
    expect(asked.data, JSON.stringify(asked.error)).toBeTruthy();
  }
  const decided = await ops.POST(
    '/admin/network/parties/{orgId}/categories/{categoryId}/decision',
    {
      params: { path: { orgId, categoryId } },
      body: { decision: 'approve', note: 'E2E run: approved by Ops.' },
    },
  );
  expect(decided.data?.status, JSON.stringify(decided.error)).toBe('approved');
}

/** One photo search straight to Search, from its own address (the limit is per client). */
let sent = 0;
async function byPhoto(photo: Buffer) {
  sent += 1;
  const started = performance.now();
  const res = await fetch(`${SEARCH}/v1/search/products/by-photo`, {
    method: 'POST',
    headers: {
      'content-type': 'image/png',
      'x-forwarded-for': `10.66.${(sent >> 8) & 255}.${sent & 255}`,
    },
    body: photo,
  });
  const body = (await res.json()) as { hits?: { slug: string }[] };
  const ms = performance.now() - started;
  return { status: res.status, ms, slugs: body.hits?.map((hit) => hit.slug) };
}

test.beforeAll(async () => {
  test.setTimeout(240_000);
  const ops = coreApi(await staffToken());
  await ops.POST('/admin/pricing/tax-rates', {
    body: { code: '69072100', rateBps: 1800, effectiveFrom: new Date().toISOString() },
  });
  const tree = await ops.GET('/admin/catalogue/categories');
  const tiles = tree.data?.categories.find((c) => c.slug === 'tiles');
  expect(tiles, 'the seeded tiles category').toBeTruthy();

  const products: ReturnType<typeof tile>[] = [];
  for (const name of Object.keys(PRODUCTS) as Name[]) {
    products.push(tile(tiles!.id, name, await catalogueImage(ops, PHOTOS[name])));
  }
  const imported = await ops.POST('/admin/catalogue/import', {
    body: { dryRun: false, products: products as never },
  });
  const results = imported.data?.results ?? [];
  expect(
    results.every((r) => r.productId && !r.error),
    JSON.stringify(imported.error ?? results),
  ).toBe(true);
  const variantOf = new Map<string, string>();
  for (const { productId } of results) {
    const detail = (
      await ops.GET('/admin/catalogue/products/{id}', { params: { path: { id: productId! } } })
    ).data!;
    if (detail.product.status !== 'active') {
      const published = await ops.POST('/admin/catalogue/products/{id}/status', {
        params: { path: { id: productId! } },
        body: { status: 'active' },
      });
      expect(published.data, JSON.stringify(published.error)).toBeTruthy();
    }
    for (const v of detail.product.variants) variantOf.set(v.sku, v.id);
  }

  // The smoke run's anchor seller, found through its own tile's buy box, offers all three.
  const anon = createCoreApiClient({ baseUrl: CORE_API });
  const smoke = await anon.GET('/v1/catalogue/products/{slug}', {
    params: { path: { slug: 'smoke-floor-tile' } },
  });
  const box = await anon.GET('/v1/commerce/variants/{variantId}/buy-box', {
    params: { path: { variantId: smoke.data!.variants[0]!.id }, query: { city: 'Bengaluru' } },
  });
  const sellerOrgId = box.data?.winner?.sellerOrgId;
  expect(sellerOrgId, 'the smoke seller sells in Bengaluru').toBeTruthy();
  await approveTiles(ops, sellerOrgId!, tiles!.id);
  const prices = await ops.PUT('/admin/commerce/price-list', {
    body: {
      sellerOrgId: sellerOrgId!,
      city: 'Bengaluru',
      items: Object.values(PRODUCTS).map((p) => ({
        variantId: variantOf.get(p.sku)!,
        pricePaise: '50000',
        unit: 'BOX' as const,
      })),
    },
  });
  expect(prices.data, JSON.stringify(prices.error)).toBeTruthy();

  // The indexer lists the three with their photos' vectors: each one's own photo finds it first.
  await expect(async () => {
    for (const name of Object.keys(PRODUCTS) as Name[]) {
      const { status, slugs } = await byPhoto(PHOTOS[name]);
      expect(status).toBe(200);
      expect(slugs?.[0], name).toBe(PRODUCTS[name].slug);
    }
  }).toPass({ timeout: 120_000, intervals: [2_000, 5_000] });
});

test('a tile’s own photo finds it first, and a brand filter keeps it first @materials', async ({
  page,
}) => {
  await page.goto('/search/photo');
  await expect(page.getByRole('heading', { level: 1, name: 'Search by photo' })).toBeVisible();
  await page.getByLabel('Choose a photo').setInputFiles({
    name: 'tile.png',
    mimeType: 'image/png',
    buffer: PHOTOS.red,
  });
  await expect(page.getByAltText('The photo you chose')).toBeVisible();
  await expect(page.getByText(/like your photo/)).toBeVisible();
  const results = page.getByRole('list', { name: 'Similar products' });
  await expect(results.getByRole('listitem').first()).toContainText(PRODUCTS.red.title);

  await page.locator('[data-slot="photo-filters"] summary').click();
  await page.getByRole('checkbox', { name: BRAND }).check();
  await expect(page.getByRole('checkbox', { name: BRAND })).toBeChecked();
  await expect(results.getByRole('listitem').first()).toContainText(PRODUCTS.red.title);
  await expect(results.getByRole('listitem')).toHaveCount(3);
  await noSeriousViolations(page);
});

test('photo searches answer within 300 ms at p95 on the seeded catalogue @materials', async () => {
  const photos = Object.values(PHOTOS);
  // The first searches load the image library and warm the index's graph.
  for (let i = 0; i < 5; i += 1) await byPhoto(photos[i % photos.length]!);
  const times: number[] = [];
  for (let i = 0; i < RUNS; i += 1) {
    const { status, ms } = await byPhoto(photos[i % photos.length]!);
    expect(status).toBe(200);
    times.push(ms);
  }
  times.sort((a, b) => a - b);
  const p95 = times[Math.ceil(0.95 * times.length) - 1]!;
  test.info().annotations.push({ type: 'photo search p95', description: `${p95.toFixed(1)} ms` });
  expect(p95).toBeLessThan(BUDGET_MS);
});
