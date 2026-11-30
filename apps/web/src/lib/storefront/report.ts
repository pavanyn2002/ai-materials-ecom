// Reports what a page showed after the response (docs/design/seller-analytics.md A3, §6): with
// the storefront's service token from Identity, only where its client is configured, never for a
// crawler or a prefetch, and never in a way the page waits for or fails on.
import 'server-only';
import { createIdentityClient } from '@platform/contracts/clients/identity';
import { headers } from 'next/headers';
import { after } from 'next/server';
import { env } from '../config';
import { forwardedFor } from '../forwarded';
import { fromAction, notAShopper, sendSignals, type Signal } from './signals';
import { isShopperNavigation, sendAdClick } from './sponsored';

/** Refreshed a minute before it expires. */
const EARLY_MS = 60_000;
let current: { token: string; refreshAt: number } | undefined;
let pending: Promise<string> | undefined;

async function serviceToken(identityUrl: string, clientId: string, clientSecret: string) {
  const now = Date.now();
  if (current && now < current.refreshAt) return current.token;
  pending ??= (async () => {
    const { data } = await createIdentityClient({ baseUrl: identityUrl }).POST(
      '/internal/service-token',
      { body: { clientId, clientSecret } },
    );
    if (!data) throw new Error('the storefront could not get its service token');
    current = { token: data.accessToken, refreshAt: now + data.expiresIn * 1000 - EARLY_MS };
    return data.accessToken;
  })().finally(() => {
    pending = undefined;
  });
  return pending;
}

export async function report(...signals: (Signal | null)[]): Promise<void> {
  const { WEB_CLIENT_ID, WEB_CLIENT_SECRET, CORE_API_URL, IDENTITY_URL } = env();
  const shown = signals.filter((s): s is Signal => s !== null);
  if (shown.length === 0 || !WEB_CLIENT_ID || !WEB_CLIENT_SECRET) return;
  // Request data is read now: `after` runs once the response has gone.
  const request = await headers();
  const get = (name: string) => request.get(name);
  if (notAShopper(get)) return;
  // An action's redirect renders its page in the same response: that is no new view or listing.
  const counted = fromAction(get) ? shown.filter((s) => s.kind === 'carted') : shown;
  if (counted.length === 0) return;
  after(async () => {
    try {
      const token = await serviceToken(IDENTITY_URL, WEB_CLIENT_ID, WEB_CLIENT_SECRET);
      await sendSignals(CORE_API_URL, token, counted);
    } catch {
      // Counting never costs the visitor anything (§7).
    }
  });
}

/**
 * A shopper's click on a sponsored result (sponsored-placement.md §5), sent once the answer has
 * gone, never waited for. A prefetch is no click; a crawler's goes, and core-api logs it unpaid,
 * as it does one the shopper did not navigate to (a page elsewhere loading the link). The
 * shopper's X-Forwarded-For goes along as it came: core-api takes their address from it.
 */
export async function reportAdClick(adToken: string): Promise<void> {
  const { WEB_CLIENT_ID, WEB_CLIENT_SECRET, CORE_API_URL, IDENTITY_URL } = env();
  if (!WEB_CLIENT_ID || !WEB_CLIENT_SECRET) return;
  const request = await headers();
  const get = (name: string) => request.get(name);
  const purpose = `${get('sec-purpose') ?? ''} ${get('purpose') ?? ''}`;
  if (get('next-router-prefetch') !== null || /prefetch/i.test(purpose)) return;
  const click = {
    token: adToken,
    userAgent: get('user-agent')?.slice(0, 512) ?? null,
    navigated: isShopperNavigation(get),
  };
  const visitor = await forwardedFor();
  after(async () => {
    try {
      const token = await serviceToken(IDENTITY_URL, WEB_CLIENT_ID, WEB_CLIENT_SECRET);
      await sendAdClick(CORE_API_URL, token, click, { forwardedFor: visitor });
    } catch {
      // A click that does not reach core-api costs the shopper nothing, and the seller nothing.
    }
  });
}
