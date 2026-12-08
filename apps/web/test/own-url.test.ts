// A route handler's redirect to one of the site's own pages (FI-12): behind a reverse proxy that ends TLS
// the request's URL carries the server's inner address, so the page's address is built from the
// configured one and the browser is never sent to `localhost`. The click's report and the configuration are faked.
import { describe, expect, it, vi } from 'vitest';
import { GET as click } from '../src/app/api/ads/click/route';
import { ownUrl } from '../src/lib/own-url';

const fake = vi.hoisted(() => ({ report: vi.fn(async () => undefined) }));

vi.mock('../src/lib/config', () => ({ env: () => ({ WEB_URL: 'https://www.example.org' }) }));
vi.mock('../src/lib/storefront/report', () => ({ reportAdClick: fake.report }));

describe("one of the site's own pages", () => {
  it('is at the configured address, with its query and fragment kept', () => {
    expect(ownUrl('/account/orders/c1?receipt=m1#receipt').href).toBe(
      'https://www.example.org/account/orders/c1?receipt=m1#receipt',
    );
  });

  it('is where a route handler sends the browser, not the inner address it was asked on', async () => {
    const res = await click(new Request('http://localhost:3000/api/ads/click'));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('https://www.example.org/search');
    expect(fake.report).not.toHaveBeenCalled();
  });

  it('reports a click that carries a token before sending the shopper on', async () => {
    const res = await click(new Request('http://localhost:3000/api/ads/click?t=not%20a%20token'));
    expect(fake.report).toHaveBeenCalledWith('not a token');
    expect(res.headers.get('location')).toBe('https://www.example.org/search');
  });
});
