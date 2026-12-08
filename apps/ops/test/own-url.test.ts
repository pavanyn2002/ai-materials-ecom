// A route handler's redirect to one of Ops' own pages (FI-12): behind a reverse proxy that ends TLS
// the request's URL carries the server's inner address, so the page's address is built from the
// configured one and the browser is never sent to `localhost`. The session and the configuration are faked.
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { GET as openFile } from '../src/app/files/[mediaId]/route';
import { ownUrl } from '../src/lib/own-url';

vi.mock('server-only', () => ({}));
vi.mock('../src/lib/server', () => ({
  config: () => ({ OPS_URL: 'https://ops.example.org' }),
  staffOrNull: async () => null,
  coreApi: () => ({}),
}));

const MEDIA = 'med_0123456789ABCDEFGHJKMNPQRS';

describe("one of Ops' own pages", () => {
  it('is at the configured address, with its query and fragment kept', () => {
    expect(ownUrl('/projects/p1?notice=X#files').href).toBe(
      'https://ops.example.org/projects/p1?notice=X#files',
    );
  });

  it('is where a route handler sends the browser, not the inner address it was asked on', async () => {
    const res = await openFile(new NextRequest(`http://localhost:3003/files/${MEDIA}`), {
      params: Promise.resolve({ mediaId: MEDIA }),
    });
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('https://ops.example.org/login');
  });
});
