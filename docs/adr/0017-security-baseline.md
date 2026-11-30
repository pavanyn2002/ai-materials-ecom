# ADR-0017: Security baseline

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner; Claude Code (R0-15) |
| **Plan / design refs** | `R0_IMPLEMENTATION_PLAN.md` R0-15, §5.1, §5.7, §5.8; PRD §16; `docs/security/` |

## Context

R1 brings real customers and real money. The baseline must be in code and CI before then, not in a checklist that drifts. Some parts need AWS (WAF) or the pipeline (Trivy, CI scans), and land in R0-11 and R0-12. This ADR fixes what the repository itself enforces.

## Decision

**Response headers everywhere.**
- **APIs:** `@platform/http` adds the following to every response, errors included:
  - `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` (the APIs serve JSON only);
  - HSTS with preload, `nosniff`, `X-Frame-Options: DENY`;
  - `Referrer-Policy: no-referrer`, a closed Permissions-Policy, `Cross-Origin-Resource-Policy: same-site`;
  - `Cache-Control: no-store`.
  A route that sets one of these itself keeps its own value; Identity's cacheable JWKS is the case.
- **Ops:**
  - Middleware issues a per-request nonce and a CSP of `script-src 'self' 'nonce-…' 'strict-dynamic'`, with `frame-ancestors 'none'`, `form-action 'self'`, `base-uri 'self'`, `object-src 'none'` and `upgrade-insecure-requests`.
  - Only development adds `'unsafe-eval'` and websocket connects, for React refresh. `style-src` allows inline styles, because `next/font` and React style props use them.
  - Every page renders per request so it carries the nonce.
  - Static headers: HSTS, `nosniff`, `DENY`, `strict-origin-when-cross-origin`, COOP and a Permissions-Policy.
  - The sign-in button is a link rather than a form, because CSP `form-action` would also bind every redirect of the IdP round trip.
  - Metadata is rendered before the body for every client, so no page is ever untitled, not even briefly (WCAG 2.4.2).

**Secrets.**
- `.gitleaks.toml` uses the default rules and allow-lists only named test values and generated files, never whole test folders.
- A pre-commit hook (`.githooks`, enabled by `pnpm install`) scans staged changes with a local gitleaks, or the pinned gitleaks container when none is installed. CI scans every push (R0-12).

**Dependencies.**
- Renovate opens weekly grouped PRs in IST (React and Next, AWS SDK, Storybook, Terraform providers, GitHub Actions pinned by digest). Majors need dashboard approval; security fixes open at once.
- `pnpm audit --prod` gates CI. Overrides pin Next's bundled PostCSS (four advisories) and Handlebars (via the lint plugin) to patched releases. Two dev-only findings with no fix are recorded in `docs/security/asvs-l2.md`.

**Threat models and ASVS.**
- One-page STRIDE models for Identity and the Ledger.
- An ASVS 4.0.3 L2 checklist, with R0 items ticked against evidence and the rest assigned to R0-11, R0-12, R0-13 or R1.

## Alternatives considered

| Option | Why not |
|---|---|
| `helmet` for the APIs | Eight fixed headers do not need a dependency; one constant is easier to review |
| A host-allow-list CSP for Ops | Breaks when a host changes and is weaker than a nonce with `strict-dynamic` |
| CSP in report-only mode first | Ops is new and has no third-party scripts; the e2e suite proves there are no violations |
| Husky for hooks | `core.hooksPath` plus one shell script does the job without a dependency |

## Verification

- **`@platform/http`:** a test that health and 404 responses both carry the headers. Identity checks that JWKS keeps `public, max-age=300`.
- **Ops e2e:** a sixth test checks the CSP nonce, the headers, and zero CSP console violations across sign-in and navigation. All 6 tests pass twice against a production build (`next start`) and pass on repeat runs against the dev server.
- **Gitleaks:**
  - full history: no leaks;
  - working tree: findings only in gitignored files (`.local/`, `.next/`, the Storybook bundle);
  - a planted AWS key, staged, makes the scan exit 1.
- **`pnpm audit --prod`:** no known vulnerabilities.

## Consequences

- R0-11 adds the WAF: AWS managed rule groups, and rate rules on `/v1/auth/otp/*` and `/v1/auth/*`. Its Verify is the edge 429 on a burst.
- R0-12 adds gitleaks, `pnpm audit --prod` and Trivy image scans to CI, and the "CI fails on a planted secret" check.
- A new third-party script in Ops needs either a nonce-bearing loader or an ADR to widen the CSP.
