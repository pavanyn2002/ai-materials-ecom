// A route handler's redirect to one of Seller Hub's own pages (FI-12): behind a reverse proxy that ends TLS
// the request's URL carries the server's inner address, so the page's address is built from the
// configured one and the browser is never sent to `localhost`. The session and the configuration are faked.
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { GET as template } from '../src/app/(hub)/listings/template/route';
import { ownUrl } from '../src/lib/own-url';

vi.mock('../src/lib/config', () => ({ env: () => ({ SELLER_URL: 'https://seller.example.org' }) }));
vi.mock('../src/lib/session', () => ({ sellerOrNull: async () => null, coreApi: () => ({}) }));

describe("one of Seller Hub's own pages", () => {
  it('is at the configured address, with its query and fragment kept', () => {
    expect(ownUrl('/listings/upload?error=X#rows').href).toBe(
      'https://seller.example.org/listings/upload?error=X#rows',
    );
  });

  it('is where a route handler sends the browser, not the inner address it was asked on', async () => {
    const res = await template(new NextRequest('http://localhost:3002/listings/template'));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe(
      'https://seller.example.org/sign-in?next=/listings/upload',
    );
  });
});
