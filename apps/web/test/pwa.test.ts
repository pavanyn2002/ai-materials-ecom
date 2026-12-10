// The installable site (public-site.md W6): a manifest a browser accepts for installing, a service
// worker and manifest the CSP allows, and an offline shell that holds nothing personal.
import { readFileSync } from 'node:fs';
import { partsOf } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import { OFFLINE_SHELL, PAPER, webManifest } from '../src/lib/pwa';
import { config, contentSecurityPolicy } from '../src/proxy';

describe('the installable site', () => {
  it('has what browsers need to offer installing', () => {
    const manifest = webManifest('en');
    expect(manifest).toMatchObject({
      display: 'standalone',
      start_url: '/account/orders',
      scope: '/',
    });
    expect(manifest.theme_color).toBe(PAPER);
    const sizes = manifest.icons?.map((icon) => icon.sizes);
    expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
    expect(manifest.icons?.some((icon) => icon.purpose === 'maskable')).toBe(true);
    expect(manifest.shortcuts?.map((s) => s.url)).toContain('/account/orders');
  });

  it('opens and offers only what the edition has (editions.md §4.4)', () => {
    const view = (edition: 'combined' | 'materials' | 'projects') => ({
      edition,
      parts: partsOf(edition),
    });
    const materials = webManifest('en', undefined, view('materials'));
    expect(materials.start_url).toBe('/account/orders');
    expect(materials.shortcuts?.map((s) => s.url)).toEqual(['/account/orders']);
    const projects = webManifest('hi', undefined, view('projects'));
    expect(projects.start_url).toBe('/account/projects');
    expect(projects.shortcuts?.map((s) => s.url)).toEqual([
      '/account/projects',
      '/account/jobs',
      '/hi/quick-jobs',
    ]);
    // Combined, as before editions; and this product where no edition is read.
    expect(webManifest('en', undefined, view('combined')).shortcuts).toHaveLength(3);
    expect(webManifest('en').shortcuts).toHaveLength(1);
  });

  it('lets the service worker and the manifest load under the CSP', () => {
    const csp = contentSecurityPolicy('n', false);
    expect(csp).toContain("worker-src 'self'");
    expect(csp).toContain("manifest-src 'self'");
  });

  it('keeps the worker’s shell in step with the app, and caches no page but the offline one', () => {
    const worker = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
    const shell = /const SHELL = (\[.*?\]);/.exec(worker)?.[1];
    expect(JSON.parse((shell ?? '[]').replace(/'/g, '"'))).toEqual([...OFFLINE_SHELL]);
    expect(worker).toContain("startsWith('/_next/static/')");
    // Navigations go to the network, falling back to the offline page; only build assets are put.
    expect(worker).toContain(
      "event.respondWith(fromNetwork(request).catch(() => caches.match('/offline')))",
    );
    expect(worker.match(/cache\.put\(/g)).toHaveLength(1);
    expect(worker.indexOf('cache.put(')).toBeGreaterThan(worker.indexOf('if (isBuildAsset('));
    // A navigation to a route handler (the sponsored click route) is the browser's own, so it
    // keeps its Sec-Fetch headers: the worker returns before answering it.
    expect(worker).toContain("url.pathname.startsWith('/api/')");
    expect(worker.indexOf('if (isRouteHandler(new URL(request.url))) return;')).toBeLessThan(
      worker.indexOf(
        "event.respondWith(fromNetwork(request).catch(() => caches.match('/offline')))",
      ),
    );
  });

  it('runs the middleware on pages only, not the worker, the manifest or the icons', () => {
    const matcher = new RegExp(`^${config.matcher[0]}$`);
    expect(matcher.test('/quick-jobs')).toBe(true);
    for (const path of ['/sw.js', '/manifest.webmanifest', '/icon-192.png', '/_next/static/x.js']) {
      expect(matcher.test(path)).toBe(false);
    }
  });
});
