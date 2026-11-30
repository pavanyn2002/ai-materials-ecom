// Estimators (public-site.md §3, W2): prices are Catalogue's, read with a cached package list and
// an uncached preview; the answer is a sentence with the lines on demand and the next step.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Estimator } from '../src/components/estimator';
import * as estimate from '../src/lib/estimate';

const offer = (overrides: Partial<estimate.Offer> = {}): estimate.Offer => ({
  slug: 'floor-tiling',
  serviceCode: 'tiling',
  name: 'Floor tiling',
  summary: 'Labour and adhesive',
  tier: null,
  kind: 'measured',
  unit: 'sqft',
  minQuantity: '50',
  maxQuantity: '2000',
  jobMinutes: null,
  perUnitPaise: '10620',
  fromTotalPaise: '531000',
  ...overrides,
});
const repair = offer({
  slug: 'tile-repair',
  name: 'Tile repair',
  kind: 'fixed',
  unit: 'nos',
  minQuantity: '1',
  maxQuantity: '1',
  jobMinutes: 120,
  perUnitPaise: '106200',
  fromTotalPaise: '106200',
});
const paint = offer({ slug: 'wall-paint', serviceCode: 'painting', name: 'Wall painting' });

const preview: estimate.Preview = {
  packageName: 'Floor tiling',
  city: 'Bengaluru',
  quantity: '1200.5',
  unit: 'sqft',
  lines: [
    {
      name: 'Tile laying',
      unit: 'sqft',
      quantity: '1200.5',
      ratePaise: '9000',
      amountPaise: '10804500',
    },
    { name: null, unit: null, quantity: '1', ratePaise: '100', amountPaise: '100' },
  ],
  sacRateBps: 1800,
  totals: { taxablePaise: '10804600', gstPaise: '1944828', totalPaise: '12749428' },
};

function fakeFetch(status: number, body: unknown) {
  const calls: { url: URL; init: unknown }[] = [];
  const fetchImpl = vi.fn(async (input: string, init?: unknown) => {
    calls.push({ url: new URL(input), init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  });
  return { calls, fetchImpl };
}

describe('reading prices from Catalogue', () => {
  it('lists the city’s packages, cached, for a service or quick jobs only', async () => {
    const { calls, fetchImpl } = fakeFetch(200, { packages: [offer(), repair] });
    const offers = await estimate.offeredPackages(
      'http://core.test',
      'Bengaluru',
      { service: 'tiling', quickJobs: true },
      fetchImpl,
    );
    expect(offers?.map((o) => o.slug)).toEqual(['floor-tiling', 'tile-repair']);
    expect(calls[0]?.url.search).toBe('?city=Bengaluru&service=tiling&quickJobs=true');
    expect(calls[0]?.init).toEqual({ next: { tags: ['catalogue:packages'], revalidate: 300 } });
  });

  it('says prices are unavailable rather than failing the page', async () => {
    expect(
      await estimate.offeredPackages('http://core.test', 'X', {}, fakeFetch(500, {}).fetchImpl),
    ).toBeNull();
    expect(
      await estimate.offeredPackages(
        'http://core.test',
        'X',
        {},
        fakeFetch(200, { packages: [{}] }).fetchImpl,
      ),
    ).toBeNull();
    const broken = vi.fn(async () => {
      throw new Error('down');
    });
    expect(await estimate.offeredPackages('http://core.test', 'X', {}, broken)).toBeNull();
  });

  it('previews a price uncached, or names why there is none', async () => {
    const ok = fakeFetch(200, { price: preview });
    expect(
      await estimate.pricePreview(
        'http://core.test',
        'floor-tiling',
        'Bengaluru',
        '1200.5',
        ok.fetchImpl,
      ),
    ).toEqual({
      ok: true,
      preview,
    });
    expect(ok.calls[0]?.url.pathname).toBe('/v1/packages/floor-tiling/price');
    expect(ok.calls[0]?.init).toEqual({ cache: 'no-store' });
    const refused = fakeFetch(422, { error: { code: 'QUANTITY_OUT_OF_RANGE' } });
    expect(
      await estimate.pricePreview('http://core.test', 'x', 'B', '1', refused.fetchImpl),
    ).toEqual({
      ok: false,
      error: 'QUANTITY_OUT_OF_RANGE',
    });
    expect(
      await estimate.pricePreview(
        'http://core.test',
        'x',
        'B',
        '1',
        fakeFetch(502, 'oops').fetchImpl,
      ),
    ).toEqual({ ok: false, error: 'UNAVAILABLE' });
    expect(
      await estimate.pricePreview(
        'http://core.test',
        'x',
        'B',
        '1',
        fakeFetch(200, { price: {} }).fetchImpl,
      ),
    ).toEqual({ ok: false, error: 'UNAVAILABLE' });
    const broken = vi.fn(async () => {
      throw new Error('down');
    });
    expect(await estimate.pricePreview('http://core.test', 'x', 'B', '1', broken)).toEqual({
      ok: false,
      error: 'UNAVAILABLE',
    });
  });

  it("passes the visitor's address on, so the public limit counts the visitor (R1-52)", async () => {
    const ok = fakeFetch(200, { price: preview });
    await estimate.pricePreview('http://core.test', 'x', 'B', '1', ok.fetchImpl, '203.0.113.7');
    expect(ok.calls[0]?.init).toEqual({
      cache: 'no-store',
      headers: { 'x-forwarded-for': '203.0.113.7' },
    });
  });
});

describe('the estimate in words', () => {
  it('takes the visitor’s quantity for measured work and the one quantity of a fixed job', () => {
    const offers = [offer(), repair];
    expect(estimate.estimateRequest(offers, 'floor-tiling', '1,200.5')).toEqual({
      offer: offers[0],
      quantity: '1200.5',
    });
    expect(estimate.estimateRequest(offers, 'floor-tiling', 'lots')).toEqual({
      offer: offers[0],
      quantity: '50',
    });
    expect(estimate.estimateRequest(offers, 'floor-tiling', undefined)?.quantity).toBe('50');
    expect(estimate.estimateRequest(offers, 'tile-repair', '7')).toEqual({
      offer: repair,
      quantity: '1',
    });
    expect(estimate.estimateRequest(offers, 'missing', '7')).toBeNull();
  });

  it('says the total first, with the amount in Indian grouping', () => {
    expect(estimate.estimateSentence(preview, offer(), 'en')).toBe(
      '₹1,27,494.28 for 1,200.5 sq ft of floor tiling in Bengaluru, GST included',
    );
    expect(
      estimate.estimateSentence({ ...preview, packageName: 'Tile repair' }, repair, 'en'),
    ).toBe('₹1,27,494.28 for Tile repair in Bengaluru, GST included');
    expect(estimate.gstLine(preview, 'en')).toBe('₹19,448.28 GST at 18%');
    expect(estimate.priceLabel(offer(), 'en')).toBe('₹106.20 per sq ft + GST');
    expect(estimate.priceLabel(repair, 'en')).toBe('₹1,062');
    expect(estimate.amountOf('1000', 'rft', 'en')).toBe('1,000 running ft');
  });

  it('says a job’s length and groups packages by service', () => {
    expect(estimate.duration(120, 'en')).toBe('2 hours');
    expect(estimate.duration(60, 'en')).toBe('1 hour');
    expect(estimate.duration(30, 'en')).toBe('30 minutes');
    expect(estimate.duration(90, 'en')).toBe('1 h 30 min');
    expect(
      estimate.byService([offer(), paint, repair]).map(([code, list]) => [code, list.length]),
    ).toEqual([
      ['tiling', 2],
      ['painting', 1],
    ]);
    expect(estimate.estimateCity('Pune', ['Bengaluru', 'Pune'])).toBe('Pune');
    expect(estimate.estimateCity('Goa', ['Bengaluru'])).toBe('Bengaluru');
    expect(estimate.estimateCity(undefined, ['Ahmedabad', 'Bengaluru'])).toBe('Bengaluru');
    expect(estimate.estimateCity(undefined, ['Ahmedabad'])).toBe('Ahmedabad');
    expect(estimate.estimateCity(undefined, [])).toBe('Bengaluru');
    expect(estimate.estimateError('PACKAGE_NOT_OFFERED', 'en')).toContain('not offered');
    expect(estimate.estimateError('WHAT', 'en')).toBe(
      'Prices are unavailable for a moment; try again, or ask us to call.',
    );
  });
});

describe('the estimator', () => {
  const names = new Map([['tiling', 'Tiling']]);
  const base = {
    path: '/services/tiling',
    city: 'Bengaluru',
    cities: ['Bengaluru'],
    serviceNames: names,
  };

  it('shows the price list before a question, and a city picker only with a choice', () => {
    const html = renderToStaticMarkup(
      <Estimator
        {...base}
        cities={['Bengaluru', 'Pune']}
        offers={[offer(), paint, repair]}
        request={null}
        result={null}
      />,
    );
    expect(html).toContain('action="/services/tiling#estimate"');
    expect(html).toContain('<optgroup label="Tiling">');
    expect(html).toContain('<optgroup label="painting">');
    expect(html).toContain('name="city"');
    expect(html).toMatch(/Floor tiling<\/span><span [^>]*>₹106.20 per sq ft \+ GST/);
    expect(
      renderToStaticMarkup(<Estimator {...base} offers={[offer()]} request={null} result={null} />),
    ).not.toContain('name="city"');
  });

  it('answers with the amount, the lines and the next step', () => {
    const request = { offer: offer(), quantity: '1200.5' };
    const html = renderToStaticMarkup(
      <Estimator {...base} offers={[offer()]} request={request} result={{ ok: true, preview }} />,
    );
    expect(html).toMatch(/data-slot="estimate-amount"[^>]*>₹1,27,494.28/);
    expect(html).toContain('How much (sq ft)');
    expect(html).toContain('Tile laying');
    expect(html).toContain('Work item');
    expect(html).toContain('₹19,448.28 GST at 18%');
    expect(html).not.toContain('Book it');
    // With nothing to book, asking us to call is the one call to action.
    expect(html).toMatch(/class="[^"]*\bbg-signal\b[^"]*" href="#lead">Ask us to call/);
  });

  it('offers to book a quick job, keeping a measured quantity', () => {
    const quick = offer({ jobMinutes: 90 });
    const html = renderToStaticMarkup(
      <Estimator
        {...base}
        offers={[quick, repair]}
        request={{ offer: quick, quantity: '1200.5' }}
        result={{ ok: true, preview }}
      />,
    );
    expect(html).toContain('href="/quick-jobs/floor-tiling?city=Bengaluru&amp;quantity=1200.5"');
    expect(html).toContain('Book it · takes 1 h 30 min');
    const fixed = renderToStaticMarkup(
      <Estimator
        {...base}
        offers={[repair]}
        request={{ offer: repair, quantity: '1' }}
        result={{ ok: true, preview: { ...preview, packageName: 'Tile repair' } }}
      />,
    );
    expect(fixed).toContain('href="/quick-jobs/tile-repair?city=Bengaluru"');
  });

  it('says when there is no price, no package, or no answer from Catalogue', () => {
    const refused = renderToStaticMarkup(
      <Estimator
        {...base}
        offers={[offer()]}
        request={{ offer: offer(), quantity: '5' }}
        result={{ ok: false, error: 'QUANTITY_OUT_OF_RANGE' }}
      />,
    );
    expect(refused).toContain('outside what this package covers');
    expect(
      renderToStaticMarkup(<Estimator {...base} offers={[]} request={null} result={null} />),
    ).toContain('No fixed-price packages here yet');
    expect(
      renderToStaticMarkup(<Estimator {...base} offers={null} request={null} result={null} />),
    ).toContain('Prices are unavailable');
  });
});
