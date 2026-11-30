# ADR-0015: The Ops console shell

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner; Claude Code (R0-09) |
| **Plan / design refs** | `R0_IMPLEMENTATION_PLAN.md` R0-09, §5.1, §10; ADR-0001 (S6), ADR-0006, ADR-0014 |

## Context

Staff need one console for every R1 back-office module. R0 builds only the shell: sign-in, navigation, the work-queue primitive, search, staff and roles, configuration and the audit log. The plan warns against over-building it before R1 modules exist.

## Decision

**Next.js 15 App Router, server-rendered by default.**
- Pages are server components that call the services as the signed-in staff member, through the generated clients in `@platform/contracts`.
- Client components are limited to the interactive pieces: navigation state, the search shortcut, the work queue, role editing and toasts.
- **React Query is not used yet.** Nothing in R0 needs client-side caching, so ADR-0001's S6 applies when an R1 module does.

**Sessions.**
- `/auth/start` sends staff to Identity's OIDC flow. `/auth/callback` exchanges the one-time hand-off code server-side and stores the session token in an `httpOnly`, `SameSite=Lax` cookie, which is `Secure` on HTTPS.
- Middleware only spares a round trip for visitors with no cookie. Each page asks Identity who the person is (`GET /admin/me`), so a revoked session or disabled staff member is signed out on their next click.
- Sign-out revokes the session at Identity.

**Module registry.** `src/modules.ts` lists each module with the permission that shows it. The navigation and the home redirect are derived from it. Every page also re-checks its permission and returns 404 otherwise, and the services enforce permissions again (rule 1).

**Work-queue primitive.** It provides:
- columns with an SLA badge;
- saved views (choosing works; saving is a stub until R1);
- a preview pane;
- keyboard control: `j`/`k` to move, `Enter` to open, `/` to search.

The first queue is real: open reconciliation breaks, with a 72-hour SLA (payments-ledger.md §10). R1 queues reuse the component with their own columns.

**Identity gains three staff reads.**
- `GET /admin/me`.
- `GET /admin/audit`: filters by actor, action prefix and record type; cursor paging. LIKE wildcards are escaped.
- `GET /admin/orgs?q=`: organisation name or id.

Global search sends ids, phones and emails to the user lookup and anything else to organisation names. It is a stub until the search service exists (R1).

**Look.** The `@brand/ui` direction (ADR-0014) applies: a dark primary rail, a light work area, dense tables. IBM Plex is self-hosted through `next/font` at build time, so no request goes to Google when staff open Ops. The `@brand/ui` component modules are marked `'use client'`, because they use hooks and are rendered from server components.

**Builds.**
- `next build` skips its own lint, because the root `pnpm lint` applies the workspace boundary rules.
- The `standalone` output is produced only when `NEXT_OUTPUT=standalone`, for the container image (R0-12). On Windows that step needs symlink rights.

## Alternatives considered

| Option | Why not |
|---|---|
| Client-side SPA calling services with a bearer token in the browser | The session token would be reachable from JavaScript; server components keep it in an httpOnly cookie |
| One audit endpoint aggregating every service | Each service owns its audit log (decision S4). R0's staff and role changes live in Identity; a cross-service view waits for the R1 analytics lake |
| Build saved views now | No R1 queue exists to save views of; the stub keeps the space in the design |

## Verification

- **Playwright, 5 tests**, run twice against the local stack:
  - sign-in page accessibility and error message;
  - the unauthenticated redirect;
  - admin assigns a role, the toast confirms, and the row appears in the filtered audit log (R0-09 Verify);
  - the Finance queue with `j`/`k`/`Enter` over real `AMOUNT_MISMATCH` breaks;
  - search finds the demo vendor, configuration renders, and sign-out works.
- **axe:** zero serious or critical violations (WCAG 2.1 AA tags) on every page visited.
- **Lighthouse accessibility:** 100 on `/login`, the queue, staff, audit, configuration and search (signed-in pages measured with a session cookie).
- **Bundle:** first-load JS is about 105 kB, within the 300 kB app budget.
- **Identity:** 3 tests for the new endpoints, covering staff-only access, prefix filtering with escaped wildcards, cursor paging, and organisation search permissions.

## Consequences

- CI (R0-12) runs the Playwright suite against the compose stack, and Lighthouse CI against the same pages.
- An R1 module is an entry in `modules.ts`, a route folder and, if it is a queue, `WorkQueue` with its columns.
- Resolving a break from Ops (explain or write off) is an R1 Finance task. The payments API already supports it (ADR-0012).
