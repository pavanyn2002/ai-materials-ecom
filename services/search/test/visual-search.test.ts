// Search by photo against OpenSearch (docs/design/visual-search.md §8): the k-NN mapping; a
// product's own photo, re-encoded as a phone sends it, finds it first among other colours and
// patterns, with the shop's filters (V4); a rebuild reproduces every vector (V2); a vector stays
// only with its image (V3); a vector that fails never stops indexing (V6); and the query photo is
// gone after its request (V1). Also the route's refusals, the image reader (V5) and configuration.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  jpegOf,
  MOCK_IMAGE_MODEL,
  mockImageEmbeddings,
  type ImageEmbeddings,
} from '@platform/ai/image-embeddings';
import { drawPng, type Rgb } from '@platform/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { mediaImageReader, MAX_IMAGE_BYTES, vectorSource } from '../src/image-vectors';
import { createOpenSearch, OpenSearchError, type OpenSearch } from '../src/opensearch';
import { MAX_PHOTO_BYTES, MAX_PHOTO_EMBEDS, MAX_PHOTO_SIDE } from '../src/photo-limits';
import { imageEmbeddingsFrom, productVectorsFrom } from '../src/providers';
import {
  facet,
  fakeCatalogue,
  freshAlias,
  MEDIA_BASE,
  productChanged,
  realOpenSearch,
  startSearch,
  type FakeCatalogue,
  type TestSearch,
} from './harness';

type Pixel = (x: number, y: number) => Rgb;

/** Noise that is the same on every run: a hash of the pixel's place. */
const noise = (x: number, y: number) =>
  Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43_758.5453) % 1;

const PICTURES = {
  red: (x, y) => ((x + y) % 24 < 12 ? [200, 30, 30] : [240, 140, 40]),
  blue: (x, y) => {
    const odd = (Math.floor(x / 20) + Math.floor(y / 20)) % 2 === 1;
    return odd ? [30, 60, 200] : [250, 250, 250];
  },
  green: (x, y) => {
    const v = noise(x, y);
    return [30 + v * 40, 120 + v * 100, 40 + v * 30];
  },
  grey: (x) => [x, x, x],
  oak: (x, y) => {
    const wave = Math.sin(y / 3 + Math.sin(x / 17) * 2);
    return [150 + wave * 30, 100 + wave * 20, 60 + wave * 10];
  },
} satisfies Record<string, Pixel>;
type Picture = keyof typeof PICTURES;
const picture = (name: Picture, size = 240) => drawPng(size, size, PICTURES[name]);

/** The photo as the browser sends it: re-encoded as a JPEG of at most 160 px. */
const asSent = (name: Picture) => jpegOf(picture(name), 160);

const FINISH = facet('finish', 'enum', { options: ['matt', 'glossy'] });

/** Tiles (red, blue, grey) and laminates (green, oak), offered at different prices. */
function shop() {
  const c = fakeCatalogue();
  const tiles = c.category({ slug: 'tiles', name: 'Tiles', facets: [FINISH] });
  const laminates = c.category({ slug: 'laminates', name: 'Laminates' });
  const add = (name: Picture, input: Parameters<FakeCatalogue['product']>[0], paise: string) => {
    const p = c.product({ ...input, image: c.image(picture(name)) });
    c.offer(p.id, { pricePaise: paise });
    return p;
  };
  const tile = (title: string, brand: string, finish: string) => ({
    title,
    brand,
    categoryId: tiles.id,
    facets: { finish: [finish] },
  });
  const laminate = (title: string, brand: string) => ({ title, brand, categoryId: laminates.id });
  const ids = {
    red: add('red', tile('Red stripe tile', 'Kajaria', 'matt'), '90000'),
    blue: add('blue', tile('Blue check tile', 'Somany', 'glossy'), '120000'),
    grey: add('grey', tile('Grey fade tile', 'Kajaria', 'matt'), '60000'),
    green: add('green', laminate('Green laminate', 'Greenlam'), '300000'),
    oak: add('oak', laminate('Oak laminate', 'Merino'), '250000'),
  };
  return { c, tiles, laminates, ids };
}

let sent = 0;
/** One photo search through the route, each from its own address unless one is given. */
async function byPhoto(
  s: TestSearch,
  photo: Uint8Array | Buffer,
  query: Record<string, string | string[]> = {},
  options: { type?: string; from?: string } = {},
) {
  sent += 1;
  return s.app.inject({
    method: 'POST',
    url: '/v1/search/products/by-photo',
    query,
    payload: Buffer.from(photo),
    headers: { 'content-type': options.type ?? 'image/jpeg' },
    remoteAddress: options.from ?? `10.9.${(sent >> 8) & 255}.${sent & 255}`,
  });
}

interface Answer {
  total: number;
  hits: { id: string; title: string }[];
  brands: { value: string; count: number; selected: boolean }[];
  ignored: string[];
}
const ids = async (res: Awaited<ReturnType<typeof byPhoto>>) => {
  expect(res.statusCode, res.body).toBe(200);
  return (res.json() as Answer).hits.map((hit) => hit.id);
};

/** Every live document's vector, by product id. */
async function vectors(s: TestSearch): Promise<Record<string, unknown>> {
  await s.refresh();
  const res = await s.opensearch.call<{
    hits: { hits: { _id: string; _source: { imageVector?: number[] } }[] };
  }>('POST', `/${s.alias}/_search`, {
    size: 1_000,
    _source: ['imageVector', 'imageVectorMedia', 'imageVectorModel'],
    query: { bool: { must_not: [{ term: { removed: true } }] } },
  });
  return Object.fromEntries(res.body.hits.hits.map((hit) => [hit._id, hit._source]));
}

const open: TestSearch[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((s) => s.close()));
});
async function started(options: Parameters<typeof startSearch>[0]) {
  const s = await startSearch(options);
  open.push(s);
  return s;
}

type Mappings = Record<string, { mappings: { properties: Record<string, object> } }>;
type IndexSettings = Record<string, { settings: { index: { knn?: string } } }>;

describe('the shop by photo (§4, V4)', () => {
  let s: TestSearch;
  let world: ReturnType<typeof shop>;

  beforeAll(async () => {
    world = shop();
    // Someone else's red tile nobody offers, and a product without a photo.
    const unsold = world.c.product({
      title: 'Unsold red tile',
      categoryId: world.tiles.id,
      image: world.c.image(picture('red', 200)),
    });
    world.c.offer(unsold.id, { offered: false, pricePaise: null });
    world.c.product({ title: 'Tile without a photo', categoryId: world.tiles.id });
    s = await startSearch({ catalogue: world.c, vectors: true });
    await s.indexAll();
  });
  afterAll(async () => {
    await s?.close();
  });

  it('maps the vector as a k-NN field of the mock’s length', async () => {
    const res = await s.opensearch.call<Mappings>('GET', `/${s.alias}/_mapping`);
    const properties = Object.values(res.body)[0]!.mappings.properties;
    expect(properties.imageVector).toMatchObject({ type: 'knn_vector', dimension: 128 });
    expect(properties.imageVectorMedia).toMatchObject({ type: 'keyword' });
    const settings = await s.opensearch.call<IndexSettings>('GET', `/${s.alias}/_settings`);
    expect(Object.values(settings.body)[0]!.settings.index.knn).toBe('true');
  });

  it('finds each product first from its own photo, as a phone sends it', async () => {
    for (const name of Object.keys(world.ids) as Picture[]) {
      const found = await ids(await byPhoto(s, await asSent(name)));
      expect(found[0], name).toBe(world.ids[name].id);
    }
  });

  it('answers the word search’s shape and never a vector', async () => {
    const res = await byPhoto(s, await asSent('red'));
    expect(res.body).not.toMatch(/imageVector|embedding/);
    const body = res.json() as Answer & { hits: Record<string, unknown>[] };
    const fields = ['brand', 'category', 'dispatchDays', 'id', 'image', 'inStock', 'price'];
    expect(Object.keys(body.hits[0]!).sort()).toEqual([...fields, 'slug', 'title']);
    expect(body).toMatchObject({ page: 1, size: 24, facets: [], ignored: [] });
  });

  it('lists only offered products with a photo: never the unsold red tile', async () => {
    const res = await byPhoto(s, await asSent('red'));
    const titles = (res.json() as Answer).hits.map((hit) => hit.title);
    expect(titles).not.toContain('Unsold red tile');
    expect(titles).not.toContain('Tile without a photo');
    expect(titles).toHaveLength(Object.keys(world.ids).length);
  });

  it('narrows by category, brand, facet and price, counting brands under the others', async () => {
    const red = await asSent('red');
    const laminates = await ids(await byPhoto(s, red, { category: 'laminates' }));
    expect(laminates.sort()).toEqual([world.ids.green.id, world.ids.oak.id].sort());

    const somany = await byPhoto(s, red, { brand: 'Somany' });
    expect(await ids(somany)).toEqual([world.ids.blue.id]);
    const brands = (somany.json() as Answer).brands;
    expect(brands.find((b) => b.value === 'Kajaria')).toMatchObject({ count: 2, selected: false });
    expect(brands.find((b) => b.value === 'Somany')).toMatchObject({ count: 1, selected: true });

    const matt = await ids(await byPhoto(s, red, { category: 'tiles', 'f.finish': 'matt' }));
    expect(matt.sort()).toEqual([world.ids.red.id, world.ids.grey.id].sort());

    const cheap = await ids(await byPhoto(s, red, { maxPrice: '100000' }));
    expect(cheap.sort()).toEqual([world.ids.red.id, world.ids.grey.id].sort());
  });

  it('orders by likeness unless a sort is asked, and names what it ignored', async () => {
    const byPrice = await byPhoto(s, await asSent('red'), { sort: 'price_asc', q: 'ignored' });
    const prices = await ids(byPrice);
    expect(prices[0]).toBe(world.ids.grey.id);
    expect(prices.at(-1)).toBe(world.ids.green.id);
    const odd = await byPhoto(s, await asSent('red'), { minPrice: 'cheap' });
    expect((odd.json() as Answer).ignored).toEqual(['minPrice=cheap']);
  });

  it('answers 404 for an unknown category', async () => {
    const res = await byPhoto(s, await asSent('red'), { category: 'no-such-category' });
    expect(res.statusCode).toBe(404);
  });
});

describe('vectors in the index (V2, V3, V6)', () => {
  it('a rebuild reproduces every vector, and so does a rebuild from zero elsewhere', async () => {
    const { c } = shop();
    const s = await started({ catalogue: c, vectors: true });
    await s.indexAll();
    const before = await vectors(s);
    expect(Object.keys(before)).toHaveLength(5);
    for (const v of Object.values(before)) {
      expect(v).toMatchObject({ imageVectorModel: MOCK_IMAGE_MODEL });
    }

    await s.search.rebuild();
    expect(await vectors(s)).toEqual(before);

    const elsewhere = await started({ catalogue: c, vectors: true, ensure: false });
    await elsewhere.search.rebuild();
    expect(await vectors(elsewhere)).toEqual(before);
  });

  it('keeps a vector while the image stays, and computes a new one when it changes', async () => {
    const { c, ids: p } = shop();
    const s = await started({ catalogue: c, vectors: true });
    await s.indexAll();
    const first = (await vectors(s))[p.red.id];
    const reads = c.reads.length;

    // A new title: the image is the same, so its vector stays and nothing is read again.
    c.update(p.red.id, { title: 'Red stripe tile, 600 x 600' });
    const outcome = await s.search.indexer.handle(productChanged(c.products.get(p.red.id)!));
    expect(outcome).toBe('indexed');
    expect((await vectors(s))[p.red.id]).toEqual(first);
    expect(c.reads).toHaveLength(reads);

    // A new image: the old vector goes with it and the new one is computed.
    const image = c.image(picture('oak', 200));
    c.update(p.red.id, { image });
    await s.search.indexer.handle(productChanged(c.products.get(p.red.id)!));
    const now = (await vectors(s))[p.red.id] as { imageVectorMedia: string };
    expect(now.imageVectorMedia).toBe(image.id);
    expect(now).not.toEqual(first);
    expect(c.reads.at(-1)).toBe(image.medium);
  });

  it('writes a vector only to a document that still shows its image', async () => {
    const { c, ids: p } = shop();
    const s = await started({ catalogue: c, vectors: true });
    await s.indexAll();
    const before = (await vectors(s))[p.blue.id];
    const write = { target: s.alias, model: MOCK_IMAGE_MODEL, vector: new Array(128).fill(0.1) };
    const stale = await s.search.index.putVectors([
      { ...write, productId: p.blue.id, mediaId: 'med_00000000000000000000000000' },
      { ...write, productId: 'prd_not_indexed', mediaId: 'med_00000000000000000000000001' },
    ]);
    expect(stale).toEqual({ applied: 0 });
    expect((await vectors(s))[p.blue.id]).toEqual(before);
  });

  it('indexes a product whose image cannot be read; its next event computes it', async () => {
    const c = fakeCatalogue();
    const tiles = c.category({ slug: 'tiles', name: 'Tiles' });
    const image = c.image(picture('blue'));
    c.images.delete(image.medium!);
    const p = c.product({ title: 'Blue check tile', categoryId: tiles.id, image });
    const s = await started({ catalogue: c, vectors: true });
    await s.indexAll();

    // V6: listed by words, not by photo, and the failure reported with its product.
    const words = await s.client().GET('/v1/search/products', { params: { query: { q: 'blue' } } });
    expect(words.data?.hits.map((hit) => hit.id)).toEqual([p.id]);
    expect(s.vectorErrors.flatMap((e) => e.productIds)).toEqual([p.id]);
    expect((await vectors(s))[p.id]).toEqual({});
    expect(await ids(await byPhoto(s, await asSent('blue')))).toEqual([]);

    // The image is there now: a repeat of the same event (the stale path) computes the vector.
    c.images.set(image.medium!, picture('blue'));
    expect(await s.search.indexer.handle(productChanged(p))).toBe('indexed');
    expect(await s.search.indexer.handle(productChanged(p))).toBe('stale');
    await s.refresh();
    expect(await ids(await byPhoto(s, await asSent('blue')))).toEqual([p.id]);
  });

  it('reads the medium variant, else the original', () => {
    const image = { id: 'med_1', url: 'https://m/1', thumb: 'https://m/1-t', medium: null };
    expect(vectorSource(image)).toBe('https://m/1');
    expect(vectorSource({ ...image, medium: 'https://m/1-m' })).toBe('https://m/1-m');
  });

  it('skips an index made before vectors, which answers photos 503 until a rebuild', async () => {
    const c = fakeCatalogue();
    const tiles = c.category({ slug: 'tiles', name: 'Tiles' });
    const image = c.image(picture('red'));
    const p = c.product({ title: 'Red tile', categoryId: tiles.id, image });
    const alias = freshAlias('old');
    await started({ catalogue: c, alias });
    const refused: unknown[] = [];
    const s = await started({
      catalogue: c,
      alias,
      vectors: true,
      onPhotoError: (error) => refused.push(error),
    });
    await s.indexAll();
    // Skipped, not failed: nothing read, nothing reported, the product listed by words.
    expect(s.vectorErrors).toEqual([]);
    expect(c.reads).toEqual([]);
    const words = await s.client().GET('/v1/search/products', { params: { query: { q: 'red' } } });
    expect(words.data?.hits.map((hit) => hit.id)).toEqual([p.id]);
    const res = await byPhoto(s, await asSent('red'));
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ error: { code: 'PHOTO_SEARCH_UNAVAILABLE' } });
    // The refusal is logged with OpenSearch's reasons.
    expect(String(refused[0])).toMatch(/OpenSearch 400/);
  });

  it('first rebuild after the deploy: skips the old index, the new one gets every vector', async () => {
    const c = fakeCatalogue();
    const tiles = c.category({ slug: 'tiles', name: 'Tiles' });
    const image = c.image(picture('red'));
    const red = c.product({ title: 'Red tile', categoryId: tiles.id, image });
    const blue = c.product({ title: 'Blue tile', categoryId: tiles.id });
    const alias = freshAlias('deploy');
    await started({ catalogue: c, alias });
    const s = await started({ catalogue: c, alias, vectors: true });
    await s.indexAll();
    // While the rebuild fills, the blue tile gets its photo: the indexer writes to both indexes.
    c.beforePage(async () => {
      c.beforePage(undefined);
      c.update(blue.id, { image: c.image(picture('blue')) });
      await s.search.indexer.handle(productChanged(c.products.get(blue.id)!));
    });
    await s.search.rebuild();
    expect(s.vectorErrors).toEqual([]);
    expect(await ids(await byPhoto(s, await asSent('red')))).toEqual(
      expect.arrayContaining([red.id, blue.id]),
    );
    expect((await ids(await byPhoto(s, await asSent('blue'))))[0]).toBe(blue.id);
    expect((await ids(await byPhoto(s, await asSent('red'))))[0]).toBe(red.id);
  });

  it('answers 503 to an index of another vector length, and 500 to any other refusal', async () => {
    const c = fakeCatalogue();
    const alias = freshAlias('dims');
    await started({ catalogue: c, alias, vectors: true });
    const mock = mockImageEmbeddings();
    const shorter: ImageEmbeddings = {
      ...mock,
      dimension: 64,
      embed: async (bytes) => (await mock.embed(bytes)).slice(0, 64),
    };
    const refused: unknown[] = [];
    const s = await started({
      catalogue: c,
      alias,
      vectors: { embeddings: shorter, read: (url) => c.read(url) },
      onPhotoError: (error) => refused.push(error),
    });
    const res = await byPhoto(s, await asSent('red'));
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ error: { code: 'PHOTO_SEARCH_UNAVAILABLE' } });
    expect(refused).toHaveLength(1);

    // A refusal that is not about the vector field is this query's fault: 500, and logged.
    const inner = realOpenSearch();
    const broken: OpenSearch = {
      call(method, path, body, options) {
        if (path.endsWith('/_search')) {
          return Promise.reject(new OpenSearchError(400, 'parsing_exception', 'unknown query [x]'));
        }
        return inner.call(method, path, body, options);
      },
    };
    const faults: unknown[] = [];
    const other = await started({
      catalogue: c,
      opensearch: broken,
      vectors: true,
      onPhotoError: (error) => faults.push(error),
    });
    const failed = await byPhoto(other, await asSent('red'));
    expect(failed.statusCode).toBe(500);
    expect(faults).toHaveLength(1);
    expect(faults[0]).toMatchObject({ status: 400, type: 'parsing_exception' });
  });

  it('keeps OpenSearch’s root causes on a refusal', async () => {
    const answer = createOpenSearch({
      url: 'http://opensearch.test',
      fetch: async () =>
        Response.json(
          {
            error: {
              type: 'search_phase_execution_exception',
              reason: 'all shards failed',
              root_cause: [{ reason: "Field 'imageVector' is not knn_vector type." }],
              caused_by: { reason: 'all shards failed' },
            },
          },
          { status: 400 },
        ),
    });
    const error = (await answer.call('POST', '/x/_search', {}).catch((e: unknown) => e)) as {
      causes: string[];
      message: string;
    };
    expect(error.causes).toEqual(["Field 'imageVector' is not knn_vector type."]);
    expect(error.message).toMatch(/all shards failed; Field 'imageVector'/);
  });
});

/** Everything OpenSearch is asked, by method and path. */
function recording(inner: OpenSearch) {
  const calls: string[] = [];
  const opensearch: OpenSearch = {
    call(method, path, body, options) {
      calls.push(`${method} ${path}`);
      return inner.call(method, path, body, options);
    },
  };
  return { opensearch, calls };
}

/** The temporary directory's entries now. */
const tmpEntries = () => new Set(readdirSync(tmpdir()));

/** Errors that mean another process's file: one this process cannot open, or one already gone. */
const OTHER_PROCESS_FILE = new Set(['EACCES', 'EPERM', 'ENOENT']);

/**
 * A new temporary file's bytes, or undefined when it is not a file or belongs to another process
 * (a container runtime on a shared CI runner writes root-owned files there). A file this process
 * wrote is always readable by it, so skipping the others cannot hide the photo.
 */
function readNewTmpFile(path: string): Buffer | undefined {
  try {
    return statSync(path).isFile() ? readFileSync(path) : undefined;
  } catch (error) {
    if (OTHER_PROCESS_FILE.has((error as NodeJS.ErrnoException).code ?? '')) return undefined;
    throw error;
  }
}

describe('the query photo is gone after the request (V1)', () => {
  it('is zeroed, sent nowhere but the provider, never written to a file or the index', async () => {
    const { c, ids: p } = shop();
    const received: Uint8Array[] = [];
    const mock = mockImageEmbeddings();
    const embeddings: ImageEmbeddings = {
      ...mock,
      embed: async (bytes) => {
        received.push(bytes);
        return mock.embed(bytes);
      },
    };
    const { opensearch, calls } = recording(realOpenSearch());
    const s = await started({
      catalogue: c,
      opensearch,
      vectors: { embeddings, read: (url) => c.read(url) },
    });
    await s.indexAll();
    received.length = 0;
    calls.length = 0;

    const photo = Buffer.from(await asSent('green'));
    const before = tmpEntries();
    const res = await byPhoto(s, photo);
    expect(await ids(res)).toContain(p.green.id);

    // The provider had the photo once; the handler's buffer is all zeros now.
    expect(received).toHaveLength(1);
    expect(received[0]!.byteLength).toBe(photo.byteLength);
    expect(received[0]!.every((byte) => byte === 0)).toBe(true);
    // OpenSearch was only asked one search: no write, nothing kept there.
    expect(calls).toEqual([`POST /${s.alias}/_search`]);
    // No file in the temporary directory holds it.
    const head = photo.subarray(0, 64);
    for (const name of [...tmpEntries()].filter((entry) => !before.has(entry))) {
      const contents = readNewTmpFile(join(tmpdir(), name));
      if (contents) expect(contents.includes(head)).toBe(false);
    }
    expect(res.body).not.toContain(photo.subarray(0, 16).toString('base64'));
  });

  it('is zeroed when it cannot be read too, and the answer says so', async () => {
    const received: Uint8Array[] = [];
    const mock = mockImageEmbeddings();
    const embeddings: ImageEmbeddings = {
      ...mock,
      embed: async (bytes) => {
        received.push(bytes);
        return mock.embed(bytes);
      },
    };
    const c = fakeCatalogue();
    const s = await started({ catalogue: c, vectors: { embeddings, read: (url) => c.read(url) } });
    // A PNG whose header reads but whose pixels do not: the provider gets it, and fails on it.
    const broken = Buffer.from(picture('red', 40));
    broken.fill(0xff, 45, 90);
    const res = await byPhoto(s, broken, {}, { type: 'image/png' });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ error: { code: 'PHOTO_UNREADABLE' } });
    expect(received).toHaveLength(1);
    expect(received[0]!.every((byte) => byte === 0)).toBe(true);
    // Words are refused from their first bytes, before the provider sees them.
    const words = await byPhoto(s, Buffer.from('not a photo'), {}, { type: 'image/png' });
    expect(words.statusCode).toBe(422);
    expect(received).toHaveLength(1);
  });
});

describe('what a photo search may cost (V1, §7)', () => {
  it('refuses a photo over 2,048 px on a side from its header, decoding nothing', async () => {
    const received: Uint8Array[] = [];
    const mock = mockImageEmbeddings();
    const embeddings: ImageEmbeddings = {
      ...mock,
      embed: async (bytes) => {
        received.push(bytes);
        return mock.embed(bytes);
      },
    };
    const c = fakeCatalogue();
    const s = await started({ catalogue: c, vectors: { embeddings, read: (url) => c.read(url) } });
    const wide = drawPng(MAX_PHOTO_SIDE + 1, 2, () => [10, 20, 30]);
    const res = await byPhoto(s, wide, {}, { type: 'image/png' });
    expect(res.statusCode).toBe(413);
    expect(res.json()).toMatchObject({ error: { code: 'PHOTO_TOO_LARGE' } });
    expect(received).toHaveLength(0);
    const fits = drawPng(MAX_PHOTO_SIDE, 2, () => [10, 20, 30]);
    expect((await byPhoto(s, fits, {}, { type: 'image/png' })).statusCode).toBe(200);
  });

  it('embeds at most three photos at once and turns the next away as busy', async () => {
    let release: (value: void) => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const mock = mockImageEmbeddings();
    let waiting = 0;
    const embeddings: ImageEmbeddings = {
      ...mock,
      embed: async (bytes) => {
        waiting += 1;
        await gate;
        return mock.embed(bytes);
      },
    };
    const c = fakeCatalogue();
    const s = await started({ catalogue: c, vectors: { embeddings, read: (url) => c.read(url) } });
    const photo = await asSent('green');
    const first = [byPhoto(s, photo), byPhoto(s, photo), byPhoto(s, photo)];
    await expect.poll(() => waiting).toBe(MAX_PHOTO_EMBEDS);
    const fourth = await byPhoto(s, photo);
    expect(fourth.statusCode).toBe(503);
    expect(fourth.json()).toMatchObject({ error: { code: 'PHOTO_SEARCH_BUSY' } });
    release();
    expect((await Promise.all(first)).map((res) => res.statusCode)).toEqual([200, 200, 200]);
    // Freed: the next one is taken.
    expect((await byPhoto(s, photo)).statusCode).toBe(200);
  });
});

describe('the photo route refuses (§4, §7)', () => {
  let s: TestSearch;
  beforeAll(async () => {
    s = await startSearch({ vectors: true });
  });
  afterAll(async () => {
    await s?.close();
  });

  it('another type, no photo, and more than 5 MB', async () => {
    const json = await byPhoto(s, Buffer.from('{"photo":"x"}'), {}, { type: 'application/json' });
    expect(json.statusCode).toBe(415);
    const empty = await byPhoto(s, Buffer.alloc(0));
    expect(empty.statusCode).toBe(415);
    const huge = await byPhoto(s, Buffer.alloc(MAX_PHOTO_BYTES + 1, 0xff));
    expect(huge.statusCode).toBe(413);
  });

  it('a 31st photo from one address within the minute', async () => {
    const photo = await asSent('grey');
    const answers: number[] = [];
    for (let i = 0; i < 31; i += 1) {
      answers.push((await byPhoto(s, photo, {}, { from: '10.200.0.1' })).statusCode);
    }
    expect(answers.slice(0, 30).every((status) => status === 200)).toBe(true);
    expect(answers[30]).toBe(429);
  });

  it('every photo while the provider is off, and when it fails', async () => {
    const off = await started({});
    const res = await byPhoto(off, await asSent('red'));
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ error: { code: 'PHOTO_SEARCH_UNAVAILABLE' } });

    const failing: ImageEmbeddings = {
      name: 'failing',
      model: 'failing-v1',
      dimension: 128,
      embed: async () => {
        throw new Error('the provider is down');
      },
    };
    const c = fakeCatalogue();
    const down = await started({ catalogue: c, vectors: { embeddings: failing, read: c.read } });
    const failed = await byPhoto(down, await asSent('red'));
    expect(failed.statusCode).toBe(503);
    expect(failed.json()).toMatchObject({ error: { code: 'PHOTO_SEARCH_UNAVAILABLE' } });
  });
});

describe('the image reader (V5)', () => {
  const ok = (bytes: Uint8Array, headers: Record<string, string> = {}) =>
    new Response(Buffer.from(bytes), { status: 200, headers });

  it('reads an image under the media base URL, and nothing elsewhere', async () => {
    const asked: { url: string; init: RequestInit | undefined }[] = [];
    const read = mediaImageReader({
      baseUrl: `${MEDIA_BASE}/`,
      fetch: async (url, init) => {
        asked.push({ url: String(url), init });
        return ok(new Uint8Array([1, 2, 3]));
      },
    });
    expect(await read(`${MEDIA_BASE}/public/a.webp`)).toEqual(new Uint8Array([1, 2, 3]));
    expect(asked[0]).toMatchObject({ url: `${MEDIA_BASE}/public/a.webp` });
    expect(asked[0]!.init).toMatchObject({ redirect: 'error' });
    await expect(read('https://elsewhere.test/a.webp')).rejects.toThrow(/not under/);
    await expect(read(`${MEDIA_BASE}/../other-bucket/a.webp`)).rejects.toThrow(/not under/);
    await expect(read('https://media.test/brand-media-2/a.webp')).rejects.toThrow(/not under/);
    expect(asked).toHaveLength(1);
  });

  it('refuses a failed answer and an image over the limit, stated or streamed', async () => {
    const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
    const answers: Record<string, () => Response> = {
      missing: () => new Response('no', { status: 404 }),
      stated: () => ok(new Uint8Array(1), { 'content-length': String(MAX_IMAGE_BYTES + 1) }),
      streamed: () => ok(big),
    };
    const read = mediaImageReader({
      baseUrl: MEDIA_BASE,
      fetch: async (url) => answers[String(url).split('/').at(-1)!]!(),
    });
    await expect(read(`${MEDIA_BASE}/missing`)).rejects.toThrow(/HTTP 404/);
    await expect(read(`${MEDIA_BASE}/stated`)).rejects.toThrow(/size limit/);
    await expect(read(`${MEDIA_BASE}/streamed`)).rejects.toThrow(/size limit/);
  });
});

describe('configuration (§6)', () => {
  const env = {
    IDENTITY_URL: 'http://localhost:4001',
    SEARCH_CLIENT_ID: 'svc_search',
    SEARCH_CLIENT_SECRET: 'x'.repeat(32),
    CORE_API_URL: 'http://localhost:4002',
    OPENSEARCH_URL: 'http://localhost:9200',
  };
  const production = { ...env, NODE_ENV: 'production', OPENSEARCH_URL: 'https://os.example' };

  it('is off by default, and the provider in force otherwise', () => {
    const config = loadConfig(env);
    expect(config).toMatchObject({
      IMAGE_EMBEDDINGS_PROVIDER: 'off',
      IMAGE_EMBEDDINGS_MODEL: 'amazon.titan-embed-image-v1',
      IMAGE_EMBEDDINGS_DIMENSION: 256,
      IMAGE_EMBEDDINGS_REGION: 'ap-south-1',
    });
    expect(imageEmbeddingsFrom(config)).toBeUndefined();
    expect(productVectorsFrom(config, () => undefined)).toBeUndefined();

    const local = loadConfig({
      ...env,
      IMAGE_EMBEDDINGS_PROVIDER: 'mock',
      MEDIA_PUBLIC_BASE_URL: 'http://localhost:4566/brand-media',
    });
    expect(imageEmbeddingsFrom(local)).toMatchObject({ name: 'mock', dimension: 128 });
    expect(productVectorsFrom(local, () => undefined)?.embeddings.model).toBe(MOCK_IMAGE_MODEL);

    const live = loadConfig({
      ...production,
      IMAGE_EMBEDDINGS_PROVIDER: 'bedrock',
      IMAGE_EMBEDDINGS_DIMENSION: '1024',
      MEDIA_PUBLIC_BASE_URL: 'https://cdn.example/catalogue',
    });
    expect(imageEmbeddingsFrom(live)).toMatchObject({ name: 'bedrock', dimension: 1024 });
  });

  it('needs the base URL with a provider; refuses the mock in production, odd lengths', () => {
    expect(() => loadConfig({ ...env, IMAGE_EMBEDDINGS_PROVIDER: 'mock' })).toThrow(
      /MEDIA_PUBLIC_BASE_URL/,
    );
    const mock = { IMAGE_EMBEDDINGS_PROVIDER: 'mock', MEDIA_PUBLIC_BASE_URL: 'https://cdn.test' };
    expect(() => loadConfig({ ...production, ...mock })).toThrow(/IMAGE_EMBEDDINGS_PROVIDER/);
    expect(() => loadConfig({ ...env, IMAGE_EMBEDDINGS_DIMENSION: '512' })).toThrow(
      /IMAGE_EMBEDDINGS_DIMENSION/,
    );
  });
});
