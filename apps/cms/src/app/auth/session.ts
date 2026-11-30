// The CMS's side of staff sign-in (ADR-0006): Identity runs the OIDC round trip and hands back a
// one-time code, exchanged here server-side for a staff session kept in an httpOnly cookie.
import { createIdentityClient } from '@platform/contracts/clients/identity';
import { readEnv } from '../../lib/config';

export const SESSION_COOKIE = 'cms_session';

export const env = () => readEnv();

export const identity = () => createIdentityClient({ baseUrl: env().IDENTITY_URL });
