// Service tokens (identity.md §4.5): ES256 JWTs, 15 minutes, carrying the client's permissions.
// Other services verify them locally against /.well-known/jwks.json.
import { isPermission, type Principal } from '@platform/authz';
import { newId, type Clock } from '@platform/kernel';
import {
  calculateJwkThumbprint,
  createLocalJWKSet,
  exportJWK,
  importPKCS8,
  jwtVerify,
  SignJWT,
  type JWK,
} from 'jose';

export const SERVICE_TOKEN = { issuer: 'identity', audience: 'platform', ttlSeconds: 900 } as const;

export interface ServiceTokenSigner {
  readonly jwks: { keys: JWK[] };
  sign(input: { clientId: string; permissions: readonly string[] }): Promise<string>;
  /** The service principal for a valid token, or null. */
  verify(token: string): Promise<Principal | null>;
}

/** `pkcs8Pem`: a P-256 private key in PKCS#8 PEM (from Secrets Manager in AWS). */
export async function createServiceTokenSigner(
  pkcs8Pem: string,
  clock: Clock,
): Promise<ServiceTokenSigner> {
  const privateKey = await importPKCS8(pkcs8Pem, 'ES256', { extractable: true });
  const { d: _private, ...publicJwk } = await exportJWK(privateKey);
  const kid = await calculateJwkThumbprint(publicJwk);
  const jwks = { keys: [{ ...publicJwk, kid, alg: 'ES256', use: 'sig' }] };
  const keySet = createLocalJWKSet(jwks);

  return {
    jwks,
    async sign({ clientId, permissions }) {
      const now = Math.floor(clock.now().getTime() / 1000);
      return new SignJWT({ permissions: [...permissions] })
        .setProtectedHeader({ alg: 'ES256', kid, typ: 'JWT' })
        .setIssuer(SERVICE_TOKEN.issuer)
        .setAudience(SERVICE_TOKEN.audience)
        .setSubject(clientId)
        .setIssuedAt(now)
        .setExpirationTime(now + SERVICE_TOKEN.ttlSeconds)
        .setJti(newId('req'))
        .sign(privateKey);
    },
    async verify(token) {
      try {
        const { payload } = await jwtVerify(token, keySet, {
          issuer: SERVICE_TOKEN.issuer,
          audience: SERVICE_TOKEN.audience,
          currentDate: clock.now(),
        });
        if (typeof payload.sub !== 'string' || !Array.isArray(payload.permissions)) return null;
        return {
          kind: 'service',
          clientId: payload.sub,
          permissions: payload.permissions.filter(isPermission),
        };
      } catch {
        return null;
      }
    },
  };
}

/** Opaque session tokens are base64url; JWTs have three dot-separated parts. */
export const looksLikeJwt = (token: string): boolean => token.split('.').length === 3;
