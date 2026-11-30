# Identity & Accounts service — design

| | |
|---|---|
| **Status** | Draft v0.1, 2026-10-13 |
| **Plan task** | R0-05 |
| **Inputs** | PRD §4 (one account, many organisations), §14.1, §14.3 rule 1, §16 (OTP caps, MFA/SSO for staff, DPDP); plan §2 (S9, S10), §3 (D2), §5.1; compliance note §5.7 |
| **Deployable** | `services/identity` |

---

## Changes during build (2026-10-13)

Slice 1 (OTP login, sessions, `/me`) changed these points; ADR-0004 has the reasoning.

- Sessions are resolved from Postgres with a 60-second in-process cache, not Redis; I4 still holds.
- OTP limits are counted in Postgres. Issuing a code voids earlier unused codes for that contact, replacing the "three open challenges" cap.
- `otp_challenges` has no `salt` column; digests are HMACs bound to the challenge id. It stores `value_enc` so a first login can create the identity.
- `identities.value_normalised` is `value_enc` (AES-256-GCM). There are no `roles` or `role_permissions` tables: roles are code in `src/roles.ts`, and `memberships.role` and `staff_roles.role` hold role keys.
- Invitations store `invite_value_hash` so an invite can be matched to the invitee's phone or email at sign-in.
- Slice 5: login, step-up and contact verification share one challenge mechanism (`src/auth/challenges.ts`); step-up and contact codes are bound to the user (`otp_challenges.user_id`) and a contact change can replace existing contacts of that kind (`replace_existing`). Step-up is recorded on the session (`sessions.step_up_at`) and lasts ten minutes. The last contact cannot be removed (`LAST_IDENTITY`). Consents: account and transactional at sign-up; marketing and analytics can be given and withdrawn at `/v1/me/consents`. Erasure remains an R1 endpoint.
- Slice 4 (ADR-0006): staff are provisioned by email (`staff.email_hash`, `email_enc`) and their IdP subject is bound at first sign-in, so `oidc_issuer`/`oidc_subject` are nullable. Sign-in uses `/v1/auth/staff/start`, `/callback` and a one-time hand-off code exchanged at `/v1/auth/staff/exchange` (tables `staff_logins`, `staff_handoffs`). Staff sessions: 12 h idle, 24 h absolute. Admin routes add reactivate, staff disable and a last-admin guard.
- Slice 3: invitations are matched to the invitee's verified phone or email and listed at `GET /v1/me/invitations`; the invitee accepts or declines explicitly (no invite token link). Re-inviting the same contact refreshes the pending invitation. The last owner cannot be removed or demoted (`LAST_OWNER`). Self-service organisation kinds exclude `platform`. Addresses use ISO 3166-2:IN state codes and are archived, not deleted. Membership changes clear that user's cached principals on the same instance at once.
- Slice 2 (ADR-0005): service clients authenticate with a JSON body (`clientId`, `clientSecret`) rather than HTTP Basic; introspection requires the `sessions:introspect` permission and answers `{ active, principal }`. Other services use `remoteAuthenticator` from `@platform/authz`.
- R1-52 (2026-10-17): the one-year retention is enforced by a purge (§2 notes). Sessions are counted from their last use rather than their creation, since a session can be used for up to 180 days after it is issued.
- 2026-10-21: there are no users to migrate (owner), so the imports (`/internal/users/import`, `/internal/orgs/import`, `/internal/staff/import`), `/internal/legacy/status` and `/internal/legacy/rollback`, their permissions, `LEGACY_IMPORT_ENABLED` and `pnpm service-client:disable` were removed, and migration 0007 drops `legacy_subject` from users and organisations. `pnpm seed:local` writes its demo users directly.

---

## 1. Purpose and boundary

Identity answers three questions for every other service: **who is calling**, **in which organisation context**, and **what are they allowed to do**. It owns:

- Users and their verified identities (phone, email).
- OTP login for customers, vendors, sellers and trade buyers; OIDC login for staff.
- Sessions and their revocation.
- Organisations, memberships and org roles; staff roles and the permission registry binding.
- Addresses (shared by orders, projects and vendor coverage).
- Consent records (DPDP).

It does **not** own vendor verification, GST classification, KYC documents or capacity (R1 Vendor Network, D13), seller onboarding (R1 Seller Hub), or customer profile preferences beyond consent (Growth, Comms).

Invariants:

| # | Invariant |
|---|---|
| I1 | A verified phone or email belongs to at most one active user |
| I2 | A session always resolves to exactly one user and at most one active organisation the user is a member of |
| I3 | No OTP code is stored in clear; a challenge is single-use and expires |
| I4 | A revoked session is rejected everywhere within 60 seconds |
| I5 | Permissions reach other services only through `introspect`; no service reads Identity's tables |
| I6 | Every mutation is audited with actor and masked diff |

---

## 2. Data model

PostgreSQL schema `identity`, role `identity_rw`. IDs: `usr_`, `idn_`, `otp_`, `ses_`, `org_`, `mem_`, `rol_`, `stf_`, `adr_`, `cns_`.

```
users             (id PK, status ('active'|'suspended'|'deleted'), display_name NULL, locale 'en-IN',
                   last_active_at, created_at, updated_at, deleted_at NULL)
identities        (id PK, user_id FK, kind ('phone'|'email'), value_normalised, value_hash UNIQUE WHERE verified,
                   verified_at NULL, is_primary BOOL, created_at)
otp_challenges    (id PK, identity_kind, value_normalised, purpose ('login'|'verify_identity'|'step_up'),
                   code_hash, salt, attempts INT, max_attempts INT, expires_at, consumed_at NULL, locked_at NULL,
                   ip_hash, user_agent_hash, delivery_notification_id NULL, created_at)
sessions          (id PK, user_id FK, kind ('user'|'staff'|'service'), token_hash UNIQUE, active_org_id NULL,
                   issued_at, last_seen_at, expires_at, absolute_expires_at, revoked_at NULL, revoke_reason NULL,
                   ip_hash, user_agent, device_label NULL)
organisations     (id PK, kind ('household'|'vendor'|'seller'|'trade_buyer'|'platform'), legal_name NULL,
                   display_name, status ('active'|'suspended'|'closed'), created_by, created_at, updated_at)
memberships       (id PK, org_id FK, user_id FK, role_id FK, status ('invited'|'active'|'removed'),
                   invited_by NULL, invite_token_hash NULL, invite_expires_at NULL, created_at, updated_at,
                   UNIQUE (org_id, user_id))
roles             (id PK, scope ('org'|'staff'), org_kind NULL, key, name, is_system BOOL)
role_permissions  (role_id FK, permission, PK(role_id, permission))
staff             (user_id PK FK, oidc_issuer, oidc_subject UNIQUE, email_domain, department NULL,
                   status ('active'|'disabled'), mfa_verified_at NULL, created_at, updated_at)
staff_roles       (user_id FK, role_id FK, granted_by, granted_at, PK(user_id, role_id))
service_clients   (id PK ('svc_…'), name, secret_hash, permissions TEXT[], status, rotated_at)
addresses         (id PK, owner_kind ('user'|'org'), owner_id, label, line1, line2 NULL, landmark NULL,
                   city, state_code, pincode, geo POINT NULL, contact_name NULL, contact_phone NULL,
                   floor_note NULL, is_default BOOL, status ('active'|'archived'), created_at, updated_at)
consents          (id PK, user_id FK, purpose ('account'|'transactional'|'marketing'|'analytics'),
                   notice_version, given_at, withdrawn_at NULL, channel, ip_hash)
audit_log, outbox_events, consumed_events   (shared shapes)
```

Notes
- `value_hash` on `identities` is an HMAC with a service key so the unique index does not expose raw phone numbers; `value_normalised` is encrypted at rest (KMS column key) and only decrypted for delivery.
- `last_active_at` exists from day one for the DPDP three-year rule, even though it does not apply at launch.
- Retention classes (compliance note §5.7): sign-in codes, sessions and access logs are kept a year, then erased; `users`/`identities` are kept until an erasure request. The retention purge (`src/retention.ts`, R1-52) enforces the first class. It runs at start-up and then every `RETENTION_INTERVAL_MS` (default hourly), and deletes rows at least 366 days old, so a year with a leap day still counts in full (DPDP Rule 8(3) asks for at least a year):
  - `otp_challenges`, `staff_logins` and `staff_handoffs` by `created_at`;
  - `audit_log` rows that are access logs (`session.*` and `staff.signed_in`) by `created_at`. Rows of staff administration (provisioning, disabling, role changes, service clients, organisations) and account creation are not access logs and are kept: PRD §16 asks for an audit log of staff actions (how long: `security-and-load.md` Q2);
  - `sessions` that can no longer be used (revoked, or past `expires_at` or `absolute_expires_at`) and were issued, last seen and, if revoked, revoked at least that long ago, so a session goes a year after its last use, never while it works. The `staff_handoffs` that point at them go in the same transaction.

  It deletes in batches of 1,000 rows (`FOR UPDATE SKIP LOCKED`, so several instances can run it at once), stops between batches at shutdown, logs the counts per table and emits `RetentionPurgedRows` (`platform/identity`). Indexes on `otp_challenges.created_at`, `sessions.issued_at`, `audit_log.created_at` and `staff_handoffs.session_id` keep each run cheap (migrations 0004 and 0005).

---

## 3. Roles and permissions

Permissions are string constants in `@platform/authz` registry, namespaced `domain:resource:action`. Roles are data; system roles are seeded and cannot be deleted.

Org roles (`scope = org`):

| Role key | org_kind | Representative permissions (R0 subset) |
|---|---|---|
| `owner` | any | `org:manage`, `org:members:invite`, `org:members:remove`, `org:addresses:manage`, plus all `member` permissions |
| `member` | any | `org:read`, `org:addresses:read`; R1 adds domain permissions per org kind |

Staff roles (`scope = staff`):

| Role key | R0 permissions |
|---|---|
| `admin` | `staff:manage`, `roles:assign`, `config:read`, `audit:read`, plus everything below |
| `finance` | `finance:*`, `ledger:balance:read`, `ledger:entry:read`, `ledger:entry:create` |
| `support` | `audit:read`, `users:read`, `users:sessions:revoke`, `payments:hold:read`, `payments:hold:dispute` (raise only: clearing needs Finance's `finance:hold:clear_dispute`, R1-52) |
| `ops` | `users:read`, `orgs:read`, `audit:read` |

Service clients get explicit permission lists (for example `svc_payments`: `users:read`, `orgs:read`; `svc_projects`: `payments:hold:release`, `payments:hold:schedule`, `payments:intent:create`).

---

## 4. Flows

### 4.1 OTP login (customers, vendors, sellers, trade buyers)

```
POST /auth/otp/request {kind, value, purpose:'login'}
  → normalise (E.164 for phone, lowercase for email)
  → rate limits: 5 per identity / 15 min, 20 per IP / hour, 3 concurrent open challenges per identity
  → create challenge: 6-digit code, 5-minute expiry, max 5 attempts
  → deliver via Comms direct-send API (sync, high priority; SMS/WhatsApp for phone, email for email)
  → 200 {challenge_id, expires_at, resend_after}

POST /auth/otp/verify {challenge_id, code}
  → challenge must be unexpired, unconsumed, unlocked
  → constant-time compare of HMAC(code, salt); on mismatch attempts++, lock at max → 423 OTP_LOCKED
  → on match: consume; find identity by value_hash
      - existing verified identity → user
      - none → create user (status active), identity (verified), consent 'account' + 'transactional'
  → create session (user kind), set active_org = user's only org if exactly one, else null
  → emit identity.session.created.v1; if new user, identity.user.created.v1
  → 200 {session_token, user, organisations[], active_org_id}
```

Tokens: 32 random bytes, base64url, returned once; stored as SHA-256 hash. Sliding expiry 30 days (`expires_at` extended on use at most once per hour), absolute expiry 180 days. Hot cache in Redis keyed by hash with 60-second TTL holding the resolved principal; revocation deletes the cache key and sets `revoked_at` (I4).

### 4.2 Staff login (OIDC)

Authorization-code flow with PKCE against the configured IdP (Google Workspace first; `brand.config` carries issuer, client id, allowed email domains). MFA is enforced at the IdP; Identity records `mfa_verified_at` from the `amr` claim and rejects logins without it. The `oidc_subject` must match an existing `staff` row with status `active`; Identity never auto-provisions staff. Staff sessions: 12-hour sliding, 24-hour absolute; re-authentication required for `finance:*` writes older than 2 hours (`step_up` purpose via IdP re-prompt).

### 4.3 Organisation context

`POST /me/active-org {org_id}` requires an active membership; the session's `active_org_id` is updated and the Redis principal cache invalidated. Every introspection returns both the active org and the full membership list so services can enforce org scoping without a second call.

### 4.4 Invitations

`POST /orgs/:id/members/invite {kind, value, role}` creates a `memberships` row in `invited` with a hashed token (7-day expiry) and sends a Comms notification. Accepting: the invitee logs in via OTP with the same identity value; the membership flips to `active`. An invite to an identity already in the org is idempotent.

### 4.5 Introspection (service to service)

`POST /internal/introspect {token}` with service-client basic auth → principal:

```json
{ "kind":"user", "user_id":"usr_…", "active_org":{"id":"org_…","kind":"vendor","role":"owner"},
  "memberships":[{"org_id":"…","kind":"…","role":"…"}], "permissions":["org:read", …],
  "staff": null, "session_id":"ses_…", "expires_at":"…" }
```

Services cache the principal for 60 seconds keyed by token hash; `@platform/authz` performs the cache and the deny-by-default check. Service tokens (`kind = service`) are issued by `POST /internal/service-token` (client credentials) as short-lived (15 min) signed JWTs (ES256, key in Secrets Manager, JWKS at `/.well-known/jwks.json`) so that high-volume internal calls do not hit introspection.

### 4.6 Identity change and step-up

Adding or replacing a phone/email requires `step_up`: a fresh OTP on the **existing** primary identity, then an OTP on the new value. Replacing the last verified identity is refused. A dormant identity (no login for 12 months) must re-verify on next login to mitigate phone-number recycling.

### 4.7 Erasure (DPDP, R1 endpoint, R0 data model)

`users.status = deleted` keeps the row (ledger references) but nulls `display_name`, archives addresses, scrambles identities to a tombstone hash, revokes sessions and emits `identity.user.erased.v1`. Financial records keep their own copies of invoice-required fields per the retention schedule.

---

## 5. API surface (R0)

| Method | Path | Auth |
|---|---|---|
| POST | `/auth/otp/request`, `/auth/otp/verify` | public (rate limited; WAF rules on these paths) |
| GET | `/auth/oidc/start`, `/auth/oidc/callback` | public |
| POST | `/auth/logout` | session |
| GET | `/me` | session |
| POST | `/me/active-org` | session |
| GET | `/me/sessions`; DELETE `/me/sessions/:id` | session |
| POST | `/me/identities` (step-up flow) | session |
| GET/POST | `/me/consents` | session |
| POST | `/orgs`; GET `/orgs/:id`; PATCH `/orgs/:id` | session; `org:manage` for PATCH |
| POST | `/orgs/:id/members/invite`; DELETE `/orgs/:id/members/:user_id`; PATCH role | `org:members:invite` / `org:members:remove` |
| GET/POST/PATCH/DELETE | `/addresses` (owner = user or active org) | session; `org:addresses:manage` for org-owned |
| GET | `/admin/users?q=`; GET `/admin/users/:id`; POST `/admin/users/:id/sessions/revoke-all`; POST `/admin/users/:id/suspend` | staff `users:read` / `users:sessions:revoke` / `users:suspend` |
| GET | `/admin/staff`; POST `/admin/staff`; PATCH `/admin/staff/:id/roles` | staff `staff:manage` / `roles:assign` |
| GET | `/admin/roles` | staff `roles:read` |
| POST | `/internal/introspect`; POST `/internal/service-token`; GET `/.well-known/jwks.json` | service client / public (JWKS) |
| POST | `/internal/staff/facts` (one permission; staff ids, or none for every active staff member holding it): names, active, whether they hold it, cities (null: every city). core-api asks who may own a project (projects.md §11, TP-13) | service `staff:facts:read` (core-api) |

Domain errors: `OTP_RATE_LIMITED`, `OTP_INVALID`, `OTP_EXPIRED`, `OTP_LOCKED`, `IDENTITY_IN_USE`, `MEMBERSHIP_REQUIRED`, `STEP_UP_REQUIRED`, `STAFF_NOT_PROVISIONED`, `MFA_REQUIRED`, `SESSION_REVOKED`.

---

## 6. Events

| Event | When |
|---|---|
| `identity.user.created.v1` | first successful OTP for a new identity |
| `identity.identity.verified.v1` | phone/email verified (login or step-up) |
| `identity.session.created.v1` / `.revoked.v1` | session lifecycle (used by Comms for "new device" notices) |
| `identity.org.created.v1` | organisation created |
| `identity.membership.changed.v1` | invite, accept, role change, removal |
| `identity.consent.recorded.v1` | consent given or withdrawn (Comms updates marketing eligibility) |
| `identity.user.erased.v1` | erasure executed |

Consumed: none in R0.

---

## 7. Failure modes

| Failure | Response |
|---|---|
| OTP delivery provider down | Comms direct-send returns failure → 503 `OTP_DELIVERY_FAILED` with `retry_after`; Comms tries the fallback channel (SMS ↔ WhatsApp) before failing |
| Redis down | Introspection falls back to Postgres (sessions table) with a circuit breaker; latency rises, correctness holds; alarm |
| Brute force on OTP | Per-challenge attempt cap, per-identity and per-IP limits, WAF rate rule at the edge, locked challenge emits a security notice to the identity |
| IdP outage | Staff cannot log in; existing staff sessions continue to their expiry; no local password fallback by design |
| Phone number recycled to a new person | Dormant-identity re-verification; new-device notice on every new session |
| Session token leaked | Short Redis TTL means revocation is near-immediate; `revoke-all` for support; tokens never logged (redaction path `token`) |
| Membership removed while session active in that org | Introspection recomputes memberships on each cache refresh (≤ 60 s); authz denies org-scoped actions after that |

---

## 8. Security notes

- Secrets: OIDC client secret, HMAC keys for identity hashes, JWT signing key, service-client secrets all from Secrets Manager; rotation runbook in `infra/docs`.
- Security headers and strict CORS from `@platform/http`; cookies (web apps) are `HttpOnly; Secure; SameSite=Lax` carrying the opaque token.
- Logs redact `phone`, `email`, `code`, `token`; IPs stored hashed.
- Audit: every admin action, membership change, identity change and session revocation.
- Threat model (STRIDE, one page) is an R0-15 deliverable; this design assumes OTP interception and SIM swap as the top threats and mitigates with step-up and new-device notices rather than SMS-only trust.

---

## 9. Testing

- Unit: normalisation, code hashing, rate-limit arithmetic, state transitions for challenges and sessions.
- Integration (Testcontainers Postgres + Redis): full OTP login, invite and accept, org switch, revoke-all, introspection cache invalidation within 60 s.
- Load test: 100 OTP requests per minute from one IP → 429 after the cap; 1,000 introspections per second served from cache.
- `authz:coverage` must pass: every route declares `public` or a permission.
- Coverage ≥ 80% on `otp`, `sessions`, `memberships`, `introspect`.

---

## 10. Open points

- Whether staff roles should also be mirrored as IdP groups for SSO-driven offboarding; R0 keeps Identity as the only source and relies on the IdP disabling the account.
- Email-OTP as a login method for customers is enabled; whether to allow phone-less accounts for trade buyers is an R1 product call.
