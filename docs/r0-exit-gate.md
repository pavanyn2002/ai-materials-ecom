# R0 exit gate (R0-16)

Status of each R0-16 item as of 2026-10-13. The items that need AWS wait until the owner sets up AWS and deploys, after R0 and R1 pass locally (owner, 2026-10-13).

| Item | Status |
|---|---|
| Staging smoke suite, green on two consecutive days | **Written, waiting on staging.** `pnpm smoke --env=staging` uses the staging-only test hooks (ADR-0021), and every staging deploy runs it, rolling back if it fails. Checked locally against bundled services with the hooks on: every step up to the payment intent passed, and it stopped at the SES delivery step as expected (no SES locally). Payment capture, hold and release on staging are a manual check per release (below). The local suite is green. |
| Rename rehearsal | **Done locally**, see below. Repeat on staging after the first apply. |
| Coverage report archived | **Done**, see below. CI now keeps every run's reports for 90 days, one `coverage-<n>` artifact per test group (core-api, the other services, apps and packages). |
| ADRs accepted | **Done.** ADR-0001 to ADR-0020 are all Accepted. |
| D2, D4, D5 recorded in PRD §20.3 | **Done.** D4 and D5 are decided. D2 is decided for R0; shim or cut-over remains open for R1. |
| R1 kickoff note | **Done:** `docs/r1-kickoff.md`. |

## Release check: a Razorpay test payment (by hand)

The staging smoke suite cannot pay through Razorpay's checkout, so once per release, before calling the release done:

1. In staging, create a payment for a milestone from the customer app. Before the apps exist, use the smoke client and `POST /v1/payment-intents`.
2. Pay it on Razorpay's test checkout with a test card, or with UPI `success@razorpay`.
3. Check through the Payments API (Ops has no payment screens in R0) that:
   - the hold is `held`;
   - the customer got "Payment held safely";
   - releasing it produces the payout breakdown;
   - Razorpay shows the transfer to the vendor's linked account.
4. Record it below.

While staging runs the mock aggregator (no Razorpay test keys yet, ADR-0021), record "mock aggregator" instead. The local smoke suite covers the money flow.

| Release | Date | Who | Result |
|---|---|---|---|
| R0 | 2026-10-13 | — | Mock aggregator: no Razorpay test keys yet |

## Rename rehearsal (local, 2026-10-13)

**Change.** In `brand.config.ts`:
- every name became "Nestwise";
- the legal entity name, the email sender name and the WhatsApp sender name changed with it;
- the primary and neutral seed colours changed.

`pnpm tokens:build` then regenerated the tokens. The asset files keep their keys, so swapping assets means uploading new files under the same keys; there is nothing in the repository to change.

**Diff.** Exactly three files:
- `packages/brand-config/src/brand.config.ts`
- `packages/design-tokens/src/generated/theme.ts`
- `packages/design-tokens/src/generated/tokens.css`

**Result.**
- The smoke suite passed. The customer email came from `Nestwise <no-reply@brand.example>` with the subject "Nestwise: Payment held safely", and the vendor email was "Nestwise: Payout sent".
- The Ops sign-in page was titled "Sign in · Nestwise Ops".
- The Ops e2e suite passed 6 of 6 in two runs. The first run after a cold start failed two tests on dev-server compile time; that is unrelated to the rename, and CI retries once.

**Leaks the rehearsal found, fixed before it ran:**
- The core-api template seeds used a hard-coded "Brand" in preview data. They now read `@brand/config`.
- The smoke suite checked a hard-coded sender address. It now checks the configured sender.

The local staff accounts and the local Ops env still use `brand.example` addresses. That is the company's email domain, which a product rename does not change; in AWS it is a Terraform variable.

## Coverage (2026-10-13)

`pnpm turbo run test`: 19 of 19 suites and 424 tests pass. Each package's threshold is 80% for lines, branches, functions and statements (§5.8).

| Package | Lines | Branches | Functions | Statements |
|---|---|---|---|---|
| `packages/analytics` | 100.0 | 100.0 | 100.0 | 100.0 |
| `packages/authz` | 100.0 | 90.9 | 100.0 | 98.2 |
| `packages/brand-config` | 100.0 | 100.0 | 100.0 | 100.0 |
| `packages/db-kit` | 97.7 | 95.7 | 88.9 | 97.9 |
| `packages/http` | 100.0 | 86.1 | 100.0 | 100.0 |
| `packages/kernel` | 100.0 | 97.2 | 100.0 | 100.0 |
| `packages/outbox` | 93.5 | 83.6 | 88.6 | 93.4 |
| `packages/telemetry` | 100.0 | 85.3 | 100.0 | 100.0 |
| `packages/templating` | 100.0 | 81.3 | 100.0 | 100.0 |
| `packages/ui` | 100.0 | 96.1 | 100.0 | 100.0 |
| `services/comms` | 95.4 | 81.7 | 93.0 | 93.2 |
| `services/core-api` | 97.6 | 92.8 | 94.3 | 97.8 |
| `services/identity` | 96.6 | 80.2 | 94.2 | 95.0 |
| `services/payments` | 94.6 | 81.2 | 91.0 | 91.0 |
| `services/workers` | 98.1 | 92.6 | 100.0 | 98.3 |

`packages/contracts` (8 tests) and `packages/design-tokens` (5 tests) run without coverage reports: they test generated output.

Identity's branch coverage had fallen to 77.7%, below its threshold, after R0-09 added the Ops audit and search routes. A test now covers the audit filters (actor, aggregate) and paging past 50 entries. Identity's local seed script is excluded from coverage like its other entry scripts. Identity sits just above the line, at 80.2%. The least-covered files are `src/admin.ts` and `src/routes-admin.ts`, and they are the first place to add tests.
