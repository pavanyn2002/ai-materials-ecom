import { withPayload } from '@payloadcms/next/withPayload';
import type { NextConfig } from 'next';

/**
 * The same static security headers as Ops; the CMS admin is never framed. The CSP leaves scripts
 * to Payload's admin (R1-52) and closes what it never needs: plugins, framing, other bases and
 * form targets.
 */
const SECURITY_HEADERS = [
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains; preload' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  {
    key: 'Content-Security-Policy',
    value: "object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  },
];

const config: NextConfig = {
  headers: async () => [{ source: '/:path*', headers: SECURITY_HEADERS }],
  // Workspace packages ship TypeScript source.
  transpilePackages: ['@brand/config', '@platform/contracts', '@platform/kernel'],
  poweredByHeader: false,
  // Payload names an error by its class (APIError sets `name` from `constructor.name`) and shows
  // an unnamed one as "An unknown error occurred.": a minified server bundle mangles the class
  // names, so editors would never see why a publish was refused. The client stays minified.
  experimental: { turbopackMinify: { server: false }, serverMinification: false },
  // The container image sets NEXT_OUTPUT=standalone; local builds skip the copy.
  ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' as const } : {}),
};

export default withPayload(config);
