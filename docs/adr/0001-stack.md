# ADR-0001: Platform stack and workspace structure

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner; Claude Code (R0-00) |
| **Plan / design refs** | `R0_IMPLEMENTATION_PLAN.md` §2 (S1–S14), §4, §5.6; `PRODUCT_REQUIREMENTS.md` §14 |

## Context

The PRD (§14.3) fixes the language (TypeScript), database (PostgreSQL), web framework family (Next.js) and infrastructure tool (Terraform), and leaves several choices open: NestJS or Fastify, Drizzle or Prisma. It also requires strict domain boundaries from day one while deploying as a few consolidated units. R0 cannot start until these are fixed, and changing them after R1 feature work begins is expensive.

## Decision

| # | Area | Choice |
|---|---|---|
| S1 | Workspace and build | pnpm 9 workspaces + Turborepo 2 |
| S2 | HTTP | Fastify 5 with `fastify-type-provider-zod` |
| S3 | Data access | Drizzle ORM + drizzle-kit, plain SQL migrations in git |
| S4 | Database isolation | One RDS PostgreSQL instance, one schema and one DB role per service, no cross-schema grants |
| S5 | Events | Transactional outbox per service → SQS (queue + DLQ per consumer) and EventBridge |
| S6 | Web | Next.js 15 App Router + React Query + `@brand/ui` |
| S7 | Validation | Zod at every boundary: HTTP, events, config, environment |
| S8 | Tests | Vitest (with Testcontainers), Playwright, OpenAPI contract tests |
| S9 | IDs | Prefixed ULIDs stored as `text` |
| S10 | Auth tokens | Opaque sessions in Redis for users; OIDC → short-lived JWT for staff and services |
| S11 | Brand | `brand.config.ts` validated by Zod; assets by key; rename = config + assets + redeploy |
| S12 | Deployables at R0 | `identity`, `payments`, `comms`, `core-api`, `workers`, `apps/ops`; `search` stubbed, not deployed |
| S13 | Cloud | AWS `ap-south-1`, four accounts under Organizations, Terraform workspaces per account |
| S14 | Boundaries | Enforced by ESLint in CI (details below) |

### Tool versions pinned at bootstrap

| Tool | Version | Note |
|---|---|---|
| Node.js | ≥ 22 (`.nvmrc` = 22) | Local machines on 24 work |
| pnpm | 9.15.9 (`packageManager`) | Matches `suite-platform` |
| TypeScript | ~6.0 | TypeScript 7 exists but typescript-eslint 8 supports `<6.1`; revisit when it does |
| ESLint | 10, flat config | With typescript-eslint 8 and eslint-plugin-boundaries 7 |
| Turborepo | 2 | |
| Prettier | 3 | Markdown is excluded so hand-laid tables in plans and designs stay as written |

### Workspace naming

- `apps/*` → `@app/<folder>`; `services/*` → `@svc/<folder>`. Both are deployables and are never imported by anything.
- `packages/*` → `@brand/*` when brand-dependent (`config`, `tokens`, `ui`), `@platform/*` otherwise.
- Library packages are consumed as TypeScript source (`"exports": { ".": "./src/index.ts" }`); deployables build them.

### Boundary rules (S14), enforced in `eslint.config.js`

| From \ may import | brand-config | brand-ui | platform-shared | platform-server | service | app |
|---|---|---|---|---|---|---|
| **app** | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ |
| **service** | ✓ | ✗ | ✓ | ✓ | ✗ | ✗ |
| **brand-config** | — | ✗ | ✓ | ✗ | ✗ | ✗ |
| **brand-ui** | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ |
| **platform-shared** | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ |
| **platform-server** | ✗ | ✗ | ✓ | ✓ | ✗ | ✗ |

- platform-shared = `contracts`, `kernel`, `analytics` (safe in browsers and servers).
- platform-server = `db-kit`, `outbox`, `authz`, `http`, `testing`.
- Imports inside one element, and imports of external npm packages, are not restricted by this table.
- `@svc/*` and `@app/*` imports are banned outright, so a service without a resolvable entry point cannot slip past the table.
- A file in a folder that matches no element fails lint (`boundaries/no-unknown-files`): every new package must be classified in `eslint.config.js` in the same pull request.
- Verified at bootstrap with fixtures: app → platform-server, platform-shared → brand-config, service → service (relative path) and service → `@svc/*` all fail; service → `@platform/kernel` passes; an unclassified package fails.

## Alternatives considered

| Option | Why not |
|---|---|
| NestJS | Modules, guards and decorators would replace our authz plugin, but it adds a DI container and decorator-driven OpenAPI where we want Zod as the single schema source. Revisit if the team that joins already knows Nest well |
| Prisma | Better tooling and onboarding; weaker for hand-written ledger SQL (`FOR UPDATE`, CTEs) and its schema file sits apart from the per-service SQL migrations we want |
| npm or Yarn workspaces | pnpm's strict linking means an undeclared workspace import does not resolve, which backs up the boundary rules |
| dependency-cruiser | Equivalent power; ESLint keeps one tool, one config and editor feedback |
| TypeScript 7 now | Faster compiler, but typescript-eslint does not support it yet |

## Consequences

- Validation, OpenAPI and typed clients come from one Zod source.
- Boundary violations fail CI from the first commit; moving a module out of `core-api` later stays mechanical.
- The authz plugin, error envelope and module conventions are ours to maintain (R0-03, R0-04).
- Revisit TypeScript 7 when typescript-eslint supports it, and the `analytics` package's placement if it grows server-only code.
