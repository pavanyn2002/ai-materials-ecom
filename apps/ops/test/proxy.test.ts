// Which requests the proxy sees (R1-52 APP-15): every page, so every page gets its CSP and
// the sign-in gate, even one whose path ends like a file; only Next's assets and the files in
// public/ that the browser fetches itself are left out.
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { describe, expect, it } from 'vitest';
import { config, contentSecurityPolicy } from '../src/proxy';

const runs = (url: string) => unstable_doesMiddlewareMatch({ config, url });

describe("the proxy's matcher", () => {
  it('runs on every page, even one whose path ends like a file', () => {
    for (const path of [
      '/',
      '/field',
      '/projects/x.png',
      '/projects/x.svg',
      '/support/a.ico',
      '/x.woff2',
      '/reports/m.webmanifest',
      '/favicon-page',
      '/sw.json',
    ]) {
      expect(runs(path), path).toBe(true);
    }
  });

  it("skips Next's assets and public/'s files", () => {
    for (const path of [
      '/_next/static/chunks/app.js',
      '/_next/static/media/font.woff2',
      '/_next/image?url=%2Ficon.svg&w=64&q=75',
      '/sw.js',
      '/icon-192.png',
      '/icon-512.png',
      '/manifest.webmanifest',
      '/favicon.ico',
    ]) {
      expect(runs(path), path).toBe(false);
    }
  });
});

describe('the content security policy', () => {
  it("shows images from Media's origin and nothing else over plain http in production", () => {
    const csp = contentSecurityPolicy('n', false, 'http://localhost:4566/brand-media');
    expect(csp).toContain("script-src 'self' 'nonce-n' 'strict-dynamic';");
    expect(csp).toContain("img-src 'self' data: blob: https: http://localhost:4566;");
    expect(csp).toContain('upgrade-insecure-requests');
    expect(contentSecurityPolicy('n', false)).toContain("img-src 'self' data: blob: https:;");
    expect(contentSecurityPolicy('n', false, 'not a url')).toContain(
      "img-src 'self' data: blob: https:;",
    );
  });
});
