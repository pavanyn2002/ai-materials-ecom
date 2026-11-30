# ADR-0021: Staging-only test hooks for the smoke suite

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner (chose staging-only hooks); Claude Code (R0-16) |
| **Plan / design refs** | `R0_IMPLEMENTATION_PLAN.md` R0-16; ADR-0004, ADR-0006, ADR-0019, ADR-0020 |

## Context

The R0 exit gate needs a smoke suite that runs against staging after every deploy and stays green on two consecutive days. It has to sign in a customer with OTP, sign in a staff member, see an email arrive, and find analytics events in Athena.

In a deployed environment a script cannot do any of that unaided:
- OTP codes go to a phone.
- Staff sign in through Google with 2-step verification.
- The test inbox is a real mailbox.

## Decision

**Two hooks in Identity, accepted only when `APP_ENV=staging`.** Config refuses them anywhere else, so production cannot start with them.
- **OTP test contacts** (`OTP_TEST_CONTACTS`, `OTP_TEST_CODE`): a listed contact gets the fixed six-digit code, and nothing is sent. Expiry, attempt limits and rate limits still apply.
- **Staff test sign-in** (`STAFF_TEST_EMAIL`, `STAFF_TEST_SECRET`):
  - `POST /v1/auth/staff/test-session`, registered only when configured, so it is absent from the published contract and from production;
  - it needs the secret in a header, compared in constant time, and the one configured email;
  - that email must belong to an active staff member, with `ops` and `support` only;
  - it creates the same session and audit row as a real sign-in, with `after: { test: true }`.

The suite still checks that staff sign-in starts at the real IdP with PKCE and `state`. Only the Google round trip itself is replaced.

**One secret, `<env>/smoke`, holds everything the suite needs:**
- the smoke service client;
- the four hook values;
- the SES test inbox.

Terraform creates it only where `test_hooks = true` (staging) and generates `STAFF_TEST_SECRET`. Identity's task definition reads its four keys from that secret. The deploy role may read it, but cannot read any service's own secret.

**The suite** is `pnpm smoke --env=staging` (`scripts/smoke-staging.ts`), and the deploy runs it after the health checks. If it fails, every service rolls back. It checks:
- OTP sign-in;
- the staff IdP redirect and the test sign-in;
- organisation creation and an invite, then the invite in the audit log;
- a payment intent at Razorpay;
- an email that SES reports delivered to the test inbox;
- Athena returning events from the last day.

**Payment capture, hold, release and payout are checked by hand once per release** (owner, 2026-10-13). A Razorpay test-mode payment has to go through Razorpay's checkout page, because Razorpay offers no server-side capture. The suite reports this as skipped and points to the release check in `docs/r0-exit-gate.md`. The full money flow is covered automatically, locally against the mock aggregator.

**Until Razorpay test keys exist, staging runs the mock aggregator** (`payments_provider = "mock"`). Payments refused the mock whenever `NODE_ENV=production`, which staging also sets, so it now refuses it unless `APP_ENV=staging`. That keeps the rule default-safe: a production task without `APP_ENV` still refuses it. The Terraform module also validates that only staging may choose the mock. Without this, Payments could not start on staging, and every deploy would fail its health check and roll back. During this period there is no Razorpay test payment to make, so the release check records "mock aggregator" instead.

## Alternatives considered

| Option | Why not |
|---|---|
| Read the OTP from the SMS or WhatsApp provider's logs | There is no provider in R0, and it would couple the suite to a vendor's API. |
| Automate the Google sign-in | Fragile, it needs a Google account without 2-step verification, and it goes against Google's terms for automated sign-in. |
| Run the mock IdP in staging | It would be another public service with its own sign-in path, and staging would no longer match production's IdP. |
| Run staging on the mock aggregator | Staging would stop proving the Razorpay integration, which is its main reason to exist for payments. |

## Consequences

- Staging has a sign-in path that skips the IdP, behind a 44-character secret held in Secrets Manager. Anyone with that secret can sign in as the smoke staff member, who has read-only roles. Rotate it monthly (`infra/docs/rotate-secrets.md`).
- The OTP test phone and its fixed code work only on staging, and only for that number. It must be a number nobody owns.
- Production cannot enable either hook: config refuses them, Terraform only creates the secret with `test_hooks`, and the route does not exist without configuration.
- The automated staging gate covers sign-in, organisations, audit, email and analytics. Money movement on staging is a manual check per release; drive Razorpay's test checkout with Playwright if that becomes a burden.
- While staging runs the mock aggregator, its public `/v1/webhooks/mock` accepts webhooks signed with staging's mock secret. That is acceptable for staging, and the route does not exist in production.

## Addendum (R3-39, 2026-10-27): the fixed-clock hook

Staging is also the sandbox for configuration changes (`docs/design/adaptability.md` §10.4), and a dated change (a rate from next month) has to be tried before its date. A third hook follows the same rules:
- core-api's `STAGING_CLOCK_HOOK=true`, which config refuses unless `APP_ENV=staging`; Terraform sets it only with `test_hooks`.
- With it, a staff request carrying `x-staging-clock: <ISO instant>` runs at that instant. It needs `config:read` and only reads: anything but GET and HEAD (bar two POST previews that store nothing) is refused `400 CLOCK_READ_ONLY`, so nothing is stored dated at a moved time (an approval's due date, a link's expiry, an idempotency key's age). Jobs, the outbox, the audit log, authentication and other requests keep the real time.
- `GET /admin/staging/clock` is registered only with the hook, so it is absent from the published contract and from production; an app without the hook answers the header `400 CLOCK_HOOK_OFF`.
