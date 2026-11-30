import type { NextConfig } from 'next';

/** Static security headers on every response; the CSP is per request (src/middleware.ts). */
const SECURITY_HEADERS = [
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains; preload' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // WebXR on our own pages only, for the visualiser's AR preview (own-photo-visualiser.md R7).
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), payment=(), xr-spatial-tracking=(self)',
  },
  // R1-52: no other window keeps a handle on ours; popups we open (a payment page) still work.
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
];

/**
 * Search by photo's in-app camera (docs/design/pwa.md A7): the one page allowed the camera. Next
 * applies the later of two rules setting the same header.
 */
const CAMERA_PAGES = ['/search/photo'];
const CAMERA_POLICY = 'camera=(self), microphone=(), geolocation=(), payment=()';

/**
 * Common alternative addresses for public pages (TF-UI-10), kept working for links and search
 * engines: each is a permanent redirect to the page that now serves it.
 * `/case-studies/*` held dummy data, so it has no counterpart and is not redirected.
 */
export const ALIAS_REDIRECTS = [
  { source: '/contact-us', destination: '/support' },
  { source: '/help', destination: '/support' },
  { source: '/privacy-policy', destination: '/policies/privacy' },
  { source: '/terms-and-conditions', destination: '/policies/terms' },
  { source: '/add-on', destination: '/calculator' },
] as const;

const config: NextConfig = {
  redirects: async () => ALIAS_REDIRECTS.map((redirect) => ({ ...redirect, permanent: true })),
  headers: async () => [
    { source: '/:path*', headers: SECURITY_HEADERS },
    ...CAMERA_PAGES.map((source) => ({
      source,
      headers: [{ key: 'Permissions-Policy', value: CAMERA_POLICY }],
    })),
    // The service worker may control the whole site and is never cached stale (public-site.md W6).
    {
      source: '/sw.js',
      headers: [
        { key: 'Service-Worker-Allowed', value: '/' },
        { key: 'Cache-Control', value: 'no-cache' },
      ],
    },
    // Web push in the worker (docs/design/pwa.md §5.1), imported by sw.js: never stale either.
    { source: '/sw-push.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
  ],
  // Workspace packages ship TypeScript source.
  transpilePackages: [
    '@brand/config',
    '@brand/tokens',
    '@brand/ui',
    '@platform/attribution',
    '@platform/contracts',
    '@platform/kernel',
    '@brand/site-ui',
  ],
  poweredByHeader: false,
  // Render <title> before the body for everyone, not only bots: a page must never be untitled
  // (WCAG 2.4.2), even for the moment streamed metadata takes to arrive.
  htmlLimitedBots: /.*/,
  // R1-52 APP-16: every server action (sign-in, the lead form, claims, reviews) shares one body
  // limit, so it stays Next's 1 MB, stated so it is not raised again. Claim and review photos go
  // one at a time through /api/uploads, which the middleware does not see and which caps each at
  // Media's 15 MB itself.
  experimental: {
    serverActions: { bodySizeLimit: '1mb' },
  },
  ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' as const } : {}),
};

export default config;
