import type { NextConfig } from 'next';

/**
 * Static security headers on every response; the CSP is per request (src/middleware.ts). Seller
 * Hub uses no camera, microphone or location.
 */
const SECURITY_HEADERS = [
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains; preload' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
  // No other window keeps a handle on ours; links Seller Hub opens elsewhere still work.
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
];

const config: NextConfig = {
  headers: async () => [{ source: '/:path*', headers: SECURITY_HEADERS }],
  // Workspace packages ship TypeScript source.
  transpilePackages: [
    '@brand/config',
    '@brand/tokens',
    '@brand/ui',
    '@platform/contracts',
    '@platform/kernel',
    '@brand/site-ui',
  ],
  poweredByHeader: false,
  // Render <title> before the body for everyone, not only bots: a page must never be untitled
  // (WCAG 2.4.2), even for the moment streamed metadata takes to arrive.
  htmlLimitedBots: /.*/,
  ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' as const } : {}),
};

export default config;
