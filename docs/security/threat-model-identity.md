# Threat model: Identity & Accounts (STRIDE)

| | |
|---|---|
| **Scope** | `services/identity`: OTP login, sessions, staff OIDC, service tokens, organisations, contacts, the internal recipients and introspection APIs |
| **Date** | 2026-10-13 (R0-15) |
| **Refs** | `docs/design/identity.md`; ADR-0004 to ADR-0006, ADR-0013, ADR-0015 |

## Assets and trust boundaries

**Assets**
- Phone numbers and emails, kept as AES-256-GCM ciphertext plus keyed hashes.
- OTP codes, kept as HMAC digests.
- Session tokens, kept as SHA-256 hashes.
- The service-token signing key (P-256).
- Staff roles and permissions.
- The audit log.

**Boundaries**
1. The public internet to the edge: CloudFront and WAF, then the ALB.
2. The edge to Identity, over HTTP inside the VPC.
3. Other services to Identity: service JWTs and introspection.
4. Identity to the company IdP (OIDC).
5. Identity to Postgres (`identity_rw` role, its own schema).
6. Identity to Communications, for OTP delivery.

## Threats and responses

| STRIDE | Threat | Response in R0 | Residual / next |
|---|---|---|---|
| **S**poofing | Guessing or brute-forcing an OTP | 6 digits, 5 attempts per challenge, 5-minute expiry, latest code only, per-contact and per-IP limits; WAF rate rule on `/v1/auth/otp/*` (R0-11) | SIM swap: high-value actions need step-up on a second contact (ADR-0004) |
| S | Stolen session token | Opaque tokens stored hashed; revocable at once; idle and absolute expiry (staff 12 h idle, 24 h absolute); staff cookie is `httpOnly`, `SameSite=Lax`, `Secure` | Device binding is R2 |
| S | A forged service JWT | ES256 with a key from Secrets Manager; short TTL; audience and issuer checked; JWKS cached briefly | Key rotation runbook (R0-11) |
| S | Staff impersonation through the IdP | OIDC with PKCE, state and nonce; company email domains only; MFA required (`amr`) in production; staff must be provisioned first; subject pinned after first sign-in | IdP compromise is out of scope; Google Workspace 2SV enforced by policy |
| **T**ampering | Changing a contact without the owner's knowledge | Step-up code to an existing contact within ten minutes, then a code to the new contact (ADR-0006) | — |
| T | Changing roles without the right to | `roles:assign` checked by the service; every change audited with actor and request id | Dual control for granting admin is R1 |
| **R**epudiation | "I did not change that" | Append-only audit rows with actor, action, before and after (masked), request id; viewable in Ops (ADR-0015) | Access-log rows (`session.*`, `staff.signed_in`) are erased 366 days on (R1-52); administration rows stay. An export to the lake for longer retention is the owner's decision (`security-and-load.md` Q2) |
| **I**nformation disclosure | Enumerating who has an account | OTP request answers the same whether or not the contact exists; Ops search is staff-only | — |
| I | Contacts leaking through logs or events | Logger redacts sensitive keys at any depth; events carry ids only; analytics refuses PII (ADR-0016) | — |
| I | Another service reading contacts | `/internal/recipients` needs `users:contacts:read`, granted only to Communications and core-api (calendar invites, `video-meetings.md` V5: asked per attempt, never stored or logged) | — |
| **D**enial of service | OTP request floods (SMS cost, lockouts) | Per-IP and per-contact limits in the app; WAF rate limit at the edge (R0-11 Verify: burst → 429) | Captcha after repeated failures (R1, if abuse appears) |
| **E**levation of privilege | A route without an auth rule | Deny by default: every route declares auth, `pnpm authz:coverage` fails CI otherwise; public routes are on a reviewed allow-list | — |
| E | Customer token used on staff routes | Principal kind checked per route (`kinds: ['staff']`); staff routes 403 for users | — |

## Checks that keep this true

- `pnpm authz:coverage` (CI).
- Identity's tests: OTP limits, the IP limiter, step-up, staff SSO failures, service-token refusal, recipients permission.
- The Ops e2e suite: unauthenticated redirect, and role change audited.
- Gitleaks on every commit and push. API security headers on every response (`@platform/http`).
