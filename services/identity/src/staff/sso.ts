// Staff sign-in with the company IdP (identity.md §4.2): OpenID Connect authorization code flow
// with PKCE, state and nonce. Identity redirects back to Ops with a one-time hand-off code; Ops
// exchanges it server-side, so the session token never appears in a URL.
import { writeAudit } from '@platform/db-kit';
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, eq, gt, isNull } from 'drizzle-orm';
import * as oidc from 'openid-client';
import type { SessionService } from '../auth/sessions';
import { randomToken, sha256, type IdentityCrypto } from '../crypto';
import {
  sessions as sessionsTable,
  staff,
  staffHandoffs,
  staffLogins,
  staffRoles,
  users,
} from '../db/schema';
import { emailDomain, staffEmailHash } from './service';

export interface StaffSsoConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** Identity's own callback URL registered at the IdP. */
  redirectUri: string;
  /** Exact URLs Identity may send the browser back to (Ops). */
  allowedReturnUrls: readonly string[];
  /** Company email domains allowed to sign in, e.g. `example.in`. */
  emailDomains: readonly string[];
  /** Require `mfa` in the ID token's `amr` claim (Entra). Google Workspace enforces 2SV by policy. */
  requireMfa: boolean;
  /** Ask for the IdP's account chooser (the default); off only for the local mock IdP. */
  accountChooser?: boolean | undefined;
  /** For tests: route IdP requests in-process. */
  fetch?: (url: string, options: RequestInit) => Promise<Response>;
}

const LOGIN_TTL_MS = 10 * 60_000;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);
const HANDOFF_TTL_MS = 60_000;

/** Staging only (config refuses it elsewhere): lets the smoke suite sign in as one staff member. */
export interface StaffTestSignIn {
  email: string;
  /** Sent in the `x-staff-test-secret` header; at least 32 characters. */
  secret: string;
}

type Failure =
  | 'email_unverified'
  | 'domain_not_allowed'
  | 'mfa_required'
  | 'not_provisioned'
  | 'subject_mismatch'
  | 'idp_error';

interface Deps {
  db: Db;
  crypto: IdentityCrypto;
  clock: Clock;
  sessions: SessionService;
  config?: StaffSsoConfig;
}

export function createStaffSso({ db, crypto, clock, sessions, config }: Deps) {
  let discovered: Promise<oidc.Configuration> | undefined;

  function settings(): StaffSsoConfig {
    if (!config) throw new AppError('STAFF_SSO_DISABLED', 503, 'Staff sign-in is not configured.');
    return config;
  }

  function idp(): Promise<oidc.Configuration> {
    const sso = settings();
    const issuer = new URL(sso.issuer);
    // A plain-HTTP issuer is only the local mock IdP (R0-14); config refuses it in production.
    const local = issuer.protocol === 'http:' && LOCAL_HOSTS.has(issuer.hostname);
    discovered ??= oidc
      .discovery(issuer, sso.clientId, sso.clientSecret, undefined, {
        ...(sso.fetch ? { [oidc.customFetch]: sso.fetch } : {}),
        ...(local ? { execute: [oidc.allowInsecureRequests] } : {}),
      })
      .catch((error: unknown) => {
        discovered = undefined;
        throw error;
      });
    return discovered;
  }

  const redirectWith = (returnTo: string, params: Record<string, string>) => {
    const url = new URL(returnTo);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return url.toString();
  };

  const api = {
    /** Returns the IdP authorization URL to redirect the browser to. */
    async start(returnTo: string): Promise<string> {
      const sso = settings();
      if (!sso.allowedReturnUrls.includes(returnTo)) {
        throw new AppError('RETURN_URL_NOT_ALLOWED', 400, 'That return URL is not allowed.');
      }
      const configuration = await idp();
      const state = oidc.randomState();
      const nonce = oidc.randomNonce();
      const verifier = oidc.randomPKCECodeVerifier();
      const now = clock.now();
      await db.insert(staffLogins).values({
        stateHash: sha256(state),
        nonce,
        codeVerifierEnc: crypto.encrypt(verifier),
        returnTo,
        createdAt: now,
        expiresAt: new Date(now.getTime() + LOGIN_TTL_MS),
      });
      return oidc
        .buildAuthorizationUrl(configuration, {
          redirect_uri: sso.redirectUri,
          scope: 'openid email profile',
          state,
          nonce,
          code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
          code_challenge_method: 'S256',
          // The account chooser every time, so a shared device never signs the next person in
          // as the last one (R1-52). Google supports it; it asks for no password by itself.
          ...(sso.accountChooser === false ? {} : { prompt: 'select_account' }),
        })
        .toString();
    },

    /** Handles the IdP redirect; returns where to send the browser (Ops, with a code or an error). */
    async callback(
      query: URLSearchParams,
      context: { ip: string; requestId?: string },
    ): Promise<string> {
      const sso = settings();
      const state = query.get('state') ?? '';
      const now = clock.now();
      const [login] = await db
        .update(staffLogins)
        .set({ consumedAt: now })
        .where(
          and(
            eq(staffLogins.stateHash, sha256(state)),
            isNull(staffLogins.consumedAt),
            gt(staffLogins.expiresAt, now),
          ),
        )
        .returning();
      if (!login)
        throw new AppError('SSO_STATE_INVALID', 400, 'This sign-in link has expired. Start again.');
      const fail = (reason: Failure) => redirectWith(login.returnTo, { error: reason });

      let claims: oidc.IDToken | undefined;
      try {
        const currentUrl = new URL(sso.redirectUri);
        currentUrl.search = query.toString();
        const tokens = await oidc.authorizationCodeGrant(await idp(), currentUrl, {
          pkceCodeVerifier: crypto.decrypt(login.codeVerifierEnc),
          expectedState: state,
          expectedNonce: login.nonce,
          idTokenExpected: true,
        });
        claims = tokens.claims();
      } catch {
        return fail('idp_error');
      }
      if (!claims || typeof claims.email !== 'string') return fail('idp_error');
      if (claims.email_verified !== true) return fail('email_unverified');
      if (!sso.emailDomains.includes(emailDomain(claims.email))) return fail('domain_not_allowed');
      const amr = Array.isArray(claims.amr) ? claims.amr : [];
      const hasMfa = amr.includes('mfa');
      if (sso.requireMfa && !hasMfa) return fail('mfa_required');

      const [member] = await db
        .select()
        .from(staff)
        .where(eq(staff.emailHash, staffEmailHash(crypto, claims.email)));
      if (!member || member.status !== 'active') return fail('not_provisioned');
      if (
        member.oidcSubject &&
        (member.oidcSubject !== claims.sub || member.oidcIssuer !== claims.iss)
      ) {
        return fail('subject_mismatch');
      }

      const code = randomToken();
      await db.transaction(async (tx) => {
        await tx
          .update(staff)
          .set({
            oidcIssuer: claims.iss,
            oidcSubject: claims.sub,
            ...(hasMfa ? { mfaVerifiedAt: now } : {}),
            updatedAt: now,
          })
          .where(eq(staff.userId, member.userId));
        const session = await sessions.create(tx, {
          userId: member.userId,
          kind: 'staff',
          activeOrgId: null,
          ipHash: crypto.lookupHash(`ip:${context.ip}`),
          ...(context.requestId ? { requestId: context.requestId } : {}),
        });
        await tx.insert(staffHandoffs).values({
          codeHash: sha256(code),
          sessionId: session.sessionId,
          sessionTokenEnc: crypto.encrypt(session.token),
          createdAt: now,
          expiresAt: new Date(now.getTime() + HANDOFF_TTL_MS),
        });
        await writeAudit(
          tx,
          {
            actor: { type: 'staff', id: member.userId },
            action: 'staff.signed_in',
            aggregate: { type: 'staff', id: member.userId },
            after: { mfa: hasMfa },
            ...(context.requestId ? { requestId: context.requestId } : {}),
          },
          clock,
        );
      });
      return redirectWith(login.returnTo, { code });
    },

    /**
     * The staging smoke suite's sign-in (R0-16): the same session and audit as an IdP sign-in for
     * an active staff member, without the IdP round trip. The route checks the secret first.
     */
    async testSignIn(email: string, context: { ip: string; requestId?: string }) {
      const now = clock.now();
      const [member] = await db
        .select()
        .from(staff)
        .where(eq(staff.emailHash, staffEmailHash(crypto, email)));
      if (!member || member.status !== 'active')
        throw new AppError('NOT_PROVISIONED', 403, 'The test staff member is not active.');
      const code = randomToken();
      await db.transaction(async (tx) => {
        const session = await sessions.create(tx, {
          userId: member.userId,
          kind: 'staff',
          activeOrgId: null,
          ipHash: crypto.lookupHash(`ip:${context.ip}`),
          ...(context.requestId ? { requestId: context.requestId } : {}),
        });
        await tx.insert(staffHandoffs).values({
          codeHash: sha256(code),
          sessionId: session.sessionId,
          sessionTokenEnc: crypto.encrypt(session.token),
          createdAt: now,
          expiresAt: new Date(now.getTime() + HANDOFF_TTL_MS),
        });
        await writeAudit(
          tx,
          {
            actor: { type: 'staff', id: member.userId },
            action: 'staff.signed_in',
            aggregate: { type: 'staff', id: member.userId },
            after: { test: true },
            ...(context.requestId ? { requestId: context.requestId } : {}),
          },
          clock,
        );
      });
      return api.exchange(code);
    },

    /** Ops exchanges the one-time code for the session token (server to server). */
    async exchange(code: string) {
      const now = clock.now();
      const [handoff] = await db
        .update(staffHandoffs)
        .set({ consumedAt: now })
        .where(
          and(
            eq(staffHandoffs.codeHash, sha256(code)),
            isNull(staffHandoffs.consumedAt),
            gt(staffHandoffs.expiresAt, now),
          ),
        )
        .returning();
      if (!handoff) throw new AppError('HANDOFF_INVALID', 400, 'This sign-in code is not valid.');
      const [row] = await db
        .select({ session: sessionsTable, displayName: users.displayName })
        .from(sessionsTable)
        .innerJoin(users, eq(users.id, sessionsTable.userId))
        .where(eq(sessionsTable.id, handoff.sessionId));
      if (!row) throw new AppError('HANDOFF_INVALID', 400, 'This sign-in code is not valid.');
      const roles = (
        await db
          .select({ role: staffRoles.role })
          .from(staffRoles)
          .where(eq(staffRoles.userId, row.session.userId))
      )
        .map((r) => r.role)
        .sort();
      return {
        sessionToken: crypto.decrypt(handoff.sessionTokenEnc),
        expiresAt: row.session.expiresAt,
        staff: { userId: row.session.userId, displayName: row.displayName, roles },
      };
    },
  };
  return api;
}

export type StaffSso = ReturnType<typeof createStaffSso>;
