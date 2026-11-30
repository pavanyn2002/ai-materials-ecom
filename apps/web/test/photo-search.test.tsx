// Search by photo in `web` (docs/design/visual-search.md §4, §8): the browser's scaled size, the
// filters the page sends and web's route passes on (the shop's own parsing, never words), the
// answers turned into results or words, and the page's first render.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PhotoSearch } from '../src/components/storefront/photo-search';
import {
  fitWithin,
  MAX_PHOTO_SEARCH_BYTES,
  photoErrorOf,
  photoNotice,
  photoQuery,
  photoRequest,
  photoResultText,
  photoServiceQuery,
  searchOf,
  sendPhoto,
  type PhotoError,
} from '../src/lib/storefront/photo-search';
import { forwardPhoto } from '../src/lib/storefront/photo-search-server';

const RESULT = {
  total: 2,
  page: 1,
  size: 48,
  hits: [
    {
      id: 'prd_1',
      slug: 'red-stripe-tile',
      title: 'Red stripe tile',
      brand: 'Kajaria',
      image: null,
      category: { id: 'cat_1', slug: 'tiles', name: 'Tiles' },
      price: '90000',
      inStock: true,
      dispatchDays: 2,
    },
  ],
  facets: [],
  brands: [{ value: 'Kajaria', count: 1, selected: false }],
  price: [{ from: 0, to: 50_000, count: 1 }],
  inStock: 1,
  ignored: [],
};

const jpeg = (size = 10) => new Blob([new Uint8Array(size)], { type: 'image/jpeg' });

/** A fetch that answers `status` with `body`, keeping what it was asked. */
function fakeFetch(status: number, body: unknown = RESULT) {
  const asked: { url: string; init: RequestInit | undefined }[] = [];
  const send = async (url: string | URL | Request, init?: RequestInit) => {
    asked.push({ url: String(url), init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
  return { send: send as typeof fetch, asked };
}

describe('the photo the browser sends', () => {
  it('fits within 1,024 px on its longer side, never enlarged', () => {
    expect(fitWithin(4_000, 3_000)).toEqual({ width: 1_024, height: 768 });
    expect(fitWithin(3_000, 6_000)).toEqual({ width: 512, height: 1_024 });
    expect(fitWithin(500, 300)).toEqual({ width: 500, height: 300 });
    expect(fitWithin(0, 0)).toEqual({ width: 1, height: 1 });
    expect(fitWithin(2_000, 1, 100)).toEqual({ width: 100, height: 1 });
  });
});

describe('the filters (§4)', () => {
  it('reads a form or a query string as the shop’s pages do, repeats as lists', () => {
    const form = [
      ['brand', 'Kajaria'],
      ['brand', 'Somany'],
      ['price', '500-2000'],
      ['photo', { name: 'not a string' }],
    ] as const;
    expect(searchOf(form)).toEqual({ brand: ['Kajaria', 'Somany'], price: '500-2000' });
    expect(searchOf(new URLSearchParams('inStock=true&f.finish=matt'))).toEqual({
      inStock: 'true',
      'f.finish': 'matt',
    });
  });

  it('keeps the shop’s filters and a valid category, never words, from the first page', () => {
    const request = photoRequest({
      q: 'red tile',
      category: 'tiles',
      brand: 'Kajaria',
      price: '500-2000',
      inStock: 'true',
      dispatchWithin: '3',
      sort: 'price_asc',
      page: '4',
      'f.finish': 'matt',
    });
    expect(request).toMatchObject({
      q: '',
      category: 'tiles',
      brands: ['Kajaria'],
      price: { min: 50_000, max: 200_000 },
      inStock: true,
      dispatchWithin: 3,
      sort: 'price_asc',
      page: 1,
      facets: [['finish', 'matt']],
    });
    expect(photoRequest({ category: '../admin' }).category).toBeNull();
    expect(photoRequest({}).sort).toBeNull();
  });

  it('sends them to web’s route in the shop’s form, and on to Search in paise', () => {
    const request = photoRequest({ category: 'tiles', price: '500-2000', brand: 'Kajaria' });
    const page = photoQuery(request);
    expect(page.get('category')).toBe('tiles');
    expect(page.get('price')).toBe('500-2000');
    expect(page.has('q')).toBe(false);
    const service = photoServiceQuery(request);
    expect(Object.fromEntries(service)).toMatchObject({
      category: 'tiles',
      minPrice: '50000',
      maxPrice: '200000',
      brand: 'Kajaria',
      size: '48',
    });
    expect(service.has('q')).toBe(false);
  });
});

describe('sending the photo from the page', () => {
  it('posts the JPEG to web’s route with the filters and answers the result', async () => {
    const { send, asked } = fakeFetch(200);
    const request = photoRequest({ brand: 'Kajaria' });
    const answer = await sendPhoto(jpeg(), request, send);
    expect(answer).toEqual({ ok: true, result: RESULT });
    expect(asked[0]!.url).toBe('/api/search/photo?brand=Kajaria');
    expect(asked[0]!.init).toMatchObject({
      method: 'POST',
      headers: { 'content-type': 'image/jpeg' },
    });
  });

  it('refuses another type or size before sending, and says each failure', async () => {
    const { send, asked } = fakeFetch(200);
    const text = new Blob(['hello'], { type: 'text/plain' });
    const other = await sendPhoto(text, photoRequest({}), send);
    expect(other).toEqual({ ok: false, error: 'unreadable' });
    const big = await sendPhoto(jpeg(MAX_PHOTO_SEARCH_BYTES + 1), photoRequest({}), send);
    expect(big).toEqual({ ok: false, error: 'too_large' });
    expect(asked).toHaveLength(0);

    const cases: [number, unknown, PhotoError][] = [
      [422, { error: 'PHOTO_UNREADABLE' }, 'unreadable'],
      [429, { error: 'RATE_LIMITED' }, 'busy'],
      [413, { error: 'PHOTO_TOO_LARGE' }, 'too_large'],
      [503, { error: 'PHOTO_SEARCH_UNAVAILABLE' }, 'unavailable'],
      [200, 'not json', 'unavailable'],
      [200, { hits: 'no' }, 'unavailable'],
    ];
    for (const [status, body, error] of cases) {
      const answer = await sendPhoto(jpeg(), photoRequest({}), fakeFetch(status, body).send);
      expect(answer, String(status)).toEqual({ ok: false, error });
    }
    const offline = (async () => {
      throw new TypeError('offline');
    }) as typeof fetch;
    expect(await sendPhoto(jpeg(), photoRequest({}), offline)).toEqual({
      ok: false,
      error: 'failed',
    });
  });

  it('puts each failure and each count in words', () => {
    const errors: PhotoError[] = ['unreadable', 'too_large', 'busy', 'unavailable', 'failed'];
    for (const error of errors) expect(photoNotice(error, 'en')).toMatch(/\w+\./);
    expect(photoErrorOf(415)).toBe('unreadable');
    expect(photoErrorOf(500)).toBe('unavailable');
    expect(photoResultText({ total: 0, hits: [] }, 'en')).toMatch(/Nothing like your photo/);
    expect(photoResultText({ total: 1, hits: RESULT.hits }, 'en')).toBe(
      '1 product like your photo.',
    );
    const many = Array.from({ length: 48 }, () => RESULT.hits[0]!);
    expect(photoResultText({ total: 48, hits: many }, 'en')).toBe('48 products like your photo.');
    expect(photoResultText({ total: 100, hits: many }, 'en')).toBe(
      'The 48 products most like your photo, of 100.',
    );
  });
});

describe('web’s route passing the photo to Search (V1)', () => {
  const photo = { bytes: new Uint8Array([0xff, 0xd8, 0xff, 1]), type: 'image/jpeg' };

  it('sends the bytes under their type, the visitor’s address and Search’s filters', async () => {
    const { send, asked } = fakeFetch(200);
    const request = photoRequest({ category: 'tiles', inStock: 'true' });
    const answer = await forwardPhoto('http://search.test', photo, request, {
      fetch: send,
      forwardedFor: '203.0.113.9',
    });
    expect(answer).toEqual({ status: 200, body: RESULT });
    const url = new URL(asked[0]!.url);
    expect(url.pathname).toBe('/v1/search/products/by-photo');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      category: 'tiles',
      inStock: 'true',
      size: '48',
    });
    expect(asked[0]!.init).toMatchObject({
      method: 'POST',
      body: photo.bytes,
      cache: 'no-store',
      headers: { 'content-type': 'image/jpeg', 'x-forwarded-for': '203.0.113.9' },
    });
  });

  it('answers Search’s refusals by code, and anything else as unavailable', async () => {
    const cases: [number, unknown, number, string][] = [
      [404, {}, 404, 'NOT_FOUND'],
      [413, {}, 413, 'PHOTO_TOO_LARGE'],
      [415, {}, 415, 'UNSUPPORTED_MEDIA_TYPE'],
      [422, {}, 422, 'PHOTO_UNREADABLE'],
      [429, {}, 429, 'RATE_LIMITED'],
      [500, {}, 503, 'PHOTO_SEARCH_UNAVAILABLE'],
      [200, { total: 'many' }, 503, 'PHOTO_SEARCH_UNAVAILABLE'],
    ];
    for (const [status, body, answered, error] of cases) {
      const { send, asked } = fakeFetch(status, body);
      const answer = await forwardPhoto('http://search.test', photo, photoRequest({}), {
        fetch: send,
      });
      expect(answer, String(status)).toEqual({ status: answered, body: { error } });
      expect(asked[0]!.init?.headers).not.toHaveProperty('x-forwarded-for');
    }
    const down = (async () => {
      throw new TypeError('connection refused');
    }) as typeof fetch;
    const unreachable = await forwardPhoto('http://search.test', photo, photoRequest({}), {
      fetch: down,
    });
    expect(unreachable).toEqual({ status: 503, body: { error: 'PHOTO_SEARCH_UNAVAILABLE' } });
  });
});

describe('the page', () => {
  it('offers the camera and the gallery, says the photo is not kept, and announces', () => {
    const html = renderToStaticMarkup(
      <PhotoSearch categories={[{ slug: 'tiles', name: 'Tiles' }]} dispatchWindows={[1, 3, 7]} />,
    );
    expect(html).toContain('Take a photo');
    expect(html).toContain('Choose a photo');
    expect(html).toContain('capture="environment"');
    expect(html).toContain('It is not kept.');
    expect(html).toContain('role="status"');
    // No results, so no filters, until a photo is chosen.
    expect(html).not.toContain('Filters');
  });
});
