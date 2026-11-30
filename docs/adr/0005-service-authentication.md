# ADR-0005: Service-to-service authentication

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner; Claude Code (R0-05 slice 2) |
| **Plan / design refs** | `docs/design/identity.md` §4.5; plan §2 S10, §5.1; ADR-0004 |

## Context

Every service except Identity must authenticate two kinds of caller: users and staff holding opaque session tokens, and other services. Calling Identity on every request would make it a single point of failure and add latency; trusting tokens without checking revocation would break invariant I4.

## Decision

- **Service clients.** Each calling service has a record in Identity (`svc_…` id, unique name, SHA-256 of a 32-byte secret, permission list checked against the registry). Created with `pnpm service-client:create --name <n> --permissions <a,b>`, which prints the secret once.
- **Service tokens.** `POST /internal/service-token` exchanges id and secret for an ES256 JWT: issuer `identity`, audience `platform`, subject the client id, claim `permissions`, 15-minute lifetime. Wrong, unknown or disabled clients get `INVALID_CLIENT` (401), compared in constant time. The signing key is a P-256 PKCS#8 key from `IDENTITY_SIGNING_KEY` (Secrets Manager in AWS).
- **Public keys.** `GET /.well-known/jwks.json` serves the public key with its thumbprint as `kid`, cacheable for five minutes.
- **Introspection.** `POST /internal/introspect` requires a service principal with `sessions:introspect` and answers `{ active: true, principal }` or `{ active: false }`.
- **One authenticator for every service.** `remoteAuthenticator` in `@platform/authz` verifies service JWTs locally against the JWKS (no network per request) and introspects session tokens with a 60-second cache. Malformed or invalid tokens yield no principal (401); an unreachable Identity throws (503), so an outage never looks like a bad login. `serviceTokenProvider` fetches and caches the calling service's own token, refreshing a minute before expiry and sharing one request between concurrent callers. Unregistered permissions in a token or principal are dropped.

## Verification

- Identity: tokens verify against the JWKS; wrong secret, unknown and disabled clients refused; unregistered permissions refused at creation; introspection refuses users and services without the permission; expired service tokens refused; the remote authenticator, run against the real app, sees a logout after its cache expires.
- `@platform/authz`: wrong issuer, malformed tokens and missing claims refused; JWKS outage throws; introspection cached for 60 s; introspection failure throws; token provider caching, refresh and failure.
- Real-server smoke test: client created by the CLI, token exchanged and used for introspection over HTTP.

## Consequences

- A compromised service can act only within its listed permissions, for at most 15 minutes after its client is disabled.
- Key rotation needs Identity to publish the old and new public keys together for one token lifetime; the JWKS already supports several keys, but the signer loads one. Rotation support is added when the first rotation is scheduled.
- Introspection traffic is bounded by one call per active session per instance per minute.
