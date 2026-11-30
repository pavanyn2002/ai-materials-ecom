// The proxy (S7): which requests it sees, every page, so every page gets its CSP, even one
// whose path ends like a file; only Next's assets, the JSON routes and public/'s icon are left out.
// And the policy itself: scripts by nonce only, nothing connects but Seller Hub.
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { config, contentSecurityPolicy, proxy } from '../src/proxy';

const runs = (url: string) => unstable_doesMiddlewareMatch({ config, url });

describe("the proxy's matcher", () => {
  it('runs on every page, even one whose path ends like a file', () => {
    for (const path of [
      '/',
      '/sign-in',
      '/offers/cpi_x.png',
      '/listings/template',
      '/quality.svg',
      '/x.woff2',
      '/icon-page',
    ]) {
      expect(runs(path), path).toBe(true);
    }
  });

  it("skips Next's assets, the API and public/'s files", () => {
    for (const path of [
      '/_next/static/chunks/app.js',
      '/_next/static/media/font.woff2',
      '/api/listings/upload',
      '/icon-192.png',
      '/icon-512.png',
      '/favicon.ico',
    ]) {
      expect(runs(path), path).toBe(false);
    }
  });
});

describe('the content security policy', () => {
  it('runs scripts by nonce only and connects to Seller Hub alone', () => {
    const csp = contentSecurityPolicy('bm9uY2U=', false);
    expect(csp).toContain("script-src 'self' 'nonce-bm9uY2U=' 'strict-dynamic'");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).toContain("connect-src 'self';");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain('upgrade-insecure-requests');
  });

  it("shows images from Media's origin, which locally is plain http", () => {
    const csp = contentSecurityPolicy('n', false, 'http://localhost:4566/brand-media');
    expect(csp).toContain("img-src 'self' data: blob: https: http://localhost:4566;");
    expect(contentSecurityPolicy('n', false)).toContain("img-src 'self' data: blob: https:;");
  });

  it('allows the dev server its eval and socket in development only', () => {
    const csp = contentSecurityPolicy('n', true);
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain("connect-src 'self' ws:");
    expect(csp).not.toContain('upgrade-insecure-requests');
  });

  it('stamps a fresh nonce on the request and the response', () => {
    const first = proxy(new NextRequest('https://seller.example/offers'));
    const second = proxy(new NextRequest('https://seller.example/offers'));
    const policy = first.headers.get('content-security-policy') ?? '';
    expect(policy).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
    expect(policy).not.toBe(second.headers.get('content-security-policy'));
  });
});
