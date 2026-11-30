import type { NextConfig } from 'next';

/** Static security headers on every response; the CSP is per request (src/middleware.ts). */
const SECURITY_HEADERS = [
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains; preload' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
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
  experimental: {
    // A language's pack is imported as a file through a server action (R3-35): a spreadsheet
    // carries the English beside each translation, so it is up to 5 MB (lib/languages.ts).
    serverActions: { bodySizeLimit: '6mb' },
  },
  // Loaded at runtime by src/instrumentation.ts, not bundled.
  serverExternalPackages: ['@sentry/node'],
  // Render <title> before the body for everyone, not only bots: a page must never be untitled
  // (WCAG 2.4.2), even for the moment streamed metadata takes to arrive.
  htmlLimitedBots: /.*/,
  // The container image (R0-12) sets NEXT_OUTPUT=standalone; local builds skip the copy.
  ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' as const } : {}),
};

export default config;
