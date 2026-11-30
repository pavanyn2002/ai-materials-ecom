# ADR-0004: Identity sessions, OTP limits and roles

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner; Claude Code (R0-05 slice 1) |
| **Plan / design refs** | `docs/design/identity.md` §2–§4; plan §2 S10; ADR-0003 |

## Context

The Identity design assumed Redis for session lookups and OTP rate limits, a roles table, a salt column per OTP challenge and a cap of three open challenges per contact. Building the first slice (OTP login, sessions, `/me`) showed simpler ways to meet the same invariants.

## Decision

1. **Sessions live in Postgres with a 60-second in-process cache.** A request resolves its token by SHA-256 hash; the resolved principal is cached per instance for at most 60 seconds and dropped immediately on logout, revocation or organisation switch in that instance. Invariant I4 (revocation effective everywhere within 60 seconds) holds without Redis. Idle expiry slides at most once an hour (one write per session per hour), up to the 180-day absolute limit.
2. **OTP limits are counted in Postgres.** Cooldown (30 s), per-contact (5 per 15 min) and per-IP (20 per hour) limits are queries over `otp_challenges`, so they hold across instances. A coarse per-route burst limit (60 per minute) sits in front, and the WAF adds edge limits (R0-15).
3. **Only the latest code works.** Issuing a code voids any earlier unused one for the same contact. This replaces the design's "three open challenges" cap and removes the window where several valid codes exist.
4. **OTP digests are bound to the challenge.** The digest is an HMAC of `otp:<challengeId>:<code>`; no separate salt column. Codes are never stored.
5. **Roles are code.** `src/roles.ts` maps system roles to registered permissions (checked by the type system against `@platform/authz`). There is no roles or role-permissions table until custom roles are needed.
6. **Contact values are encrypted at rest** with AES-256-GCM using `IDENTITY_DATA_KEY`, and found by an HMAC lookup hash (`IDENTITY_HMAC_KEY`). Both keys come from Secrets Manager in AWS; moving to KMS envelope encryption is a key-management change, not a schema change.
7. **Migrations drop drizzle-kit's `"public".` qualifier.** `db:generate` runs drizzle-kit, then strips the qualifier so foreign keys resolve in the service's own schema. `migrateService` refuses any statement that still mentions `"public".`.

## Verification

- 30 Identity tests against real Postgres: first and repeat login, email login, invalid contact, five wrong codes lock the challenge, expiry, reuse, suspended users, cooldown, per-contact limit, delivery failure, logout, listing and revoking sessions (and not someone else's), 30-day sliding expiry, 180-day absolute expiry, organisation selection and switching with permission changes.
- A smoke run of the real server (`db:migrate` twice, `start`, sign in over HTTP, `/me`, logout, 401 afterwards).

## Consequences

- One less piece of infrastructure for Identity; Redis is still planned for rate limiting at the HTTP layer if instances multiply.
- A user removed from an organisation keeps that organisation's permissions for up to 60 seconds on other instances, the same bound as revocation.
- Adding a custom role later means a table and a migration; the role keys used today stay valid.
