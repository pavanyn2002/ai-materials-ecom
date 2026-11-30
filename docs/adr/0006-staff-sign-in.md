# ADR-0006: Staff sign-in and administration

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner; Claude Code (R0-05 slice 4) |
| **Plan / design refs** | `docs/design/identity.md` §4.2, §5; PRD §16 (MFA/SSO for staff); ADR-0004, ADR-0005 |

## Context

Staff must sign in with the company identity provider (Google Workspace first, Entra later), with MFA, and Identity must never create staff accounts on its own. Ops is a separate web app; session tokens should not travel in URLs.

## Decision

- **OpenID Connect code flow with PKCE, state and nonce**, using `openid-client` 6 (discovery, ID-token validation). Identity is the relying party; its callback is registered at the IdP.
- **Provision by email, bind the subject at first sign-in.** `staff` stores an encrypted email and its lookup hash; `oidc_issuer` and `oidc_subject` are null until the first successful sign-in, then fixed. A later sign-in for the same email with a different subject is refused (`subject_mismatch`).
- **Checks in order:** email verified by the IdP, email domain allowed, MFA in `amr` when `STAFF_SSO_REQUIRE_MFA=true` (Entra; Google Workspace does not send `amr`, so it relies on the Workspace 2-step policy and the switch is set to false), an active provisioned staff row. Failures redirect to Ops with `?error=<reason>`; disabled and unknown staff both see `not_provisioned`.
- **Hand-off code, not a token in the URL.** On success Identity creates a staff session and redirects to an allow-listed Ops URL with a one-time code (60 seconds). Ops exchanges it server-side at `POST /v1/auth/staff/exchange`. Sign-in state is single-use and expires after ten minutes; return URLs must match `STAFF_SSO_RETURN_URLS` exactly.
- **Staff sessions** expire after 12 idle hours and 24 hours absolute. Principals carry the union of the staff roles' permissions.
- **Administration** (`/admin/*`, staff principals only): exact user lookup by id, phone or email; user detail with masked contacts; suspend (revokes all sessions) and reactivate; revoke all sessions; list, provision and disable staff; set staff roles; list roles. There is always at least one active admin (`LAST_ADMIN`), enforced under an advisory lock. The first admin is created with `pnpm staff:create`.

## Verification

17 tests run the full browser flow against an in-process OIDC provider that signs real RS256 ID tokens and checks PKCE: first sign-in binds the subject, unprovisioned and disabled staff are turned away, MFA, unverified email and foreign domains are refused, a second subject for the same email is refused, return URLs are allow-listed, state and hand-off codes are single-use and expire, staff sessions end at 12 idle hours and 24 hours, and the admin endpoints enforce permissions, the last-admin rule and session revocation on suspension and disabling.

## Consequences

- Staff accounts can exist before their owners have ever signed in; access is granted by provisioning, not by the IdP alone.
- Re-authentication for sensitive finance actions ("step-up", identity.md §4.2) is not built yet; it arrives with the first finance write endpoints (R0-06).
- Supporting a second IdP means allowing more than one issuer per staff row; today one issuer is configured.
