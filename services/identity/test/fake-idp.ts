// An in-process OpenID Connect provider for tests: discovery, JWKS, authorize (simulated sign-in)
// and a token endpoint that checks the code, redirect URI and PKCE before issuing an RS256 ID token.
import { createHash, randomUUID } from 'node:crypto';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

export const IDP_ISSUER = 'https://idp.test';
export const IDP_CLIENT = { clientId: 'ops-client', clientSecret: 'ops-secret-0123456789' };

export interface IdpUser {
  sub: string;
  email: string;
  name?: string;
  emailVerified?: boolean;
  amr?: string[];
}

export async function startFakeIdp() {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'idp-1', alg: 'RS256', use: 'sig' };
  const codes = new Map<
    string,
    { user: IdpUser; nonce: string; challenge: string; redirectUri: string }
  >();

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  async function fetch(input: Request | URL | string, init?: RequestInit): Promise<Response> {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (url.pathname === '/.well-known/openid-configuration') {
      return json({
        issuer: IDP_ISSUER,
        authorization_endpoint: `${IDP_ISSUER}/authorize`,
        token_endpoint: `${IDP_ISSUER}/token`,
        jwks_uri: `${IDP_ISSUER}/jwks`,
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        code_challenge_methods_supported: ['S256'],
      });
    }
    if (url.pathname === '/jwks') return json({ keys: [jwk] });
    if (url.pathname === '/token' && request.method === 'POST') {
      const form = new URLSearchParams(await request.text());
      const grant = codes.get(form.get('code') ?? '');
      const verifier = form.get('code_verifier') ?? '';
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      if (
        !grant ||
        grant.challenge !== challenge ||
        grant.redirectUri !== form.get('redirect_uri')
      ) {
        return json({ error: 'invalid_grant' }, 400);
      }
      codes.delete(form.get('code') ?? '');
      const now = Math.floor(Date.now() / 1000);
      const idToken = await new SignJWT({
        email: grant.user.email,
        email_verified: grant.user.emailVerified ?? true,
        name: grant.user.name,
        nonce: grant.nonce,
        ...(grant.user.amr ? { amr: grant.user.amr } : {}),
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'idp-1' })
        .setIssuer(IDP_ISSUER)
        .setAudience(IDP_CLIENT.clientId)
        .setSubject(grant.user.sub)
        .setIssuedAt(now)
        .setExpirationTime(now + 300)
        .sign(privateKey);
      return json({
        access_token: randomUUID(),
        token_type: 'Bearer',
        expires_in: 300,
        id_token: idToken,
      });
    }
    return json({ error: 'not_found' }, 404);
  }

  /** Simulates the user signing in at the IdP; returns the callback URL the IdP redirects to. */
  function authorize(authorizeUrl: string, user: IdpUser): string {
    const url = new URL(authorizeUrl);
    const redirectUri = url.searchParams.get('redirect_uri') as string;
    const code = randomUUID();
    codes.set(code, {
      user,
      nonce: url.searchParams.get('nonce') as string,
      challenge: url.searchParams.get('code_challenge') as string,
      redirectUri,
    });
    const callback = new URL(redirectUri);
    callback.searchParams.set('code', code);
    callback.searchParams.set('state', url.searchParams.get('state') as string);
    return callback.toString();
  }

  return { fetch, authorize };
}
