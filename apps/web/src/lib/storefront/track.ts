// Sends a storefront event after the response (docs/design/storefront.md SF9, §5): only for a
// signed-in customer whose analytics consent Identity holds as granted, only where Workers is
// configured, and never in a way the page waits for or fails on.
import 'server-only';
import { createIdentityClient } from '@platform/contracts/clients/identity';
import { after } from 'next/server';
import { sessionToken } from '../account/session';
import { env } from '../config';
import { analyticsAllowed, sendEvents, type StorefrontEvent } from './analytics';

export async function track(event: StorefrontEvent): Promise<void> {
  const workersUrl = env().WORKERS_URL;
  if (!workersUrl) return;
  // Request data is read now: `after` runs once the response has gone.
  const token = await sessionToken();
  if (!token) return;
  const identityUrl = env().IDENTITY_URL;
  after(async () => {
    try {
      const { data } = await createIdentityClient({
        baseUrl: identityUrl,
        getToken: () => token,
      }).GET('/v1/me/consents');
      if (analyticsAllowed(data?.consents)) await sendEvents(workersUrl, token, [event]);
    } catch {
      // Analytics never cost the visitor anything (§7).
    }
  });
}
