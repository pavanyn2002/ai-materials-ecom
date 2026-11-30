'use server';
// Notification choices (docs/design/notification-preferences.md §7): saved in one change, which
// Comms checks (N1–N3, N5); offers and news agreed to through Identity, which Comms follows (N3).
// A device removed from the list gets no more notifications (docs/design/pwa.md §4); Comms removes
// only the person's own.
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { errorCode } from '../../../lib/messages';
import { preferencesFrom } from '../../../lib/notifications';
import { comms, identity, requireSeller } from '../../../lib/session';

const PAGE = '/notifications';

export async function savePreferences(form: FormData) {
  const seller = await requireSeller(PAGE);
  const preferences = preferencesFrom(form);
  if (preferences.length === 0) redirect(PAGE);
  const { response, error } = await comms(seller.token).PUT('/v1/me/preferences', {
    body: { preferences },
  });
  if (response.status !== 204) redirect(`${PAGE}?error=${errorCode(error)}`);
  redirect(`${PAGE}?notice=preferences_saved`);
}

export async function agreeToMarketing() {
  const seller = await requireSeller(PAGE);
  const client = identity(seller.token);
  // Identity records every grant as a new row; a second click (Comms' copy lags) adds none.
  const current = await client.GET('/v1/me/consents');
  const given = current.data?.consents.some((c) => c.purpose === 'marketing' && c.granted);
  if (!given) {
    const { response, error } = await client.POST('/v1/me/consents', {
      body: { purpose: 'marketing', granted: true },
    });
    if (response.status !== 204) redirect(`${PAGE}?error=${errorCode(error)}`);
  }
  redirect(`${PAGE}?notice=marketing_on`);
}

const DeviceId = z.string().regex(/^psb_[0-9A-HJKMNP-TV-Z]{26}$/);

export async function removeDevice(form: FormData) {
  const seller = await requireSeller(PAGE);
  const id = DeviceId.safeParse(form.get('deviceId'));
  if (!id.success) redirect(`${PAGE}?error=form`);
  const { response, error } = await comms(seller.token).DELETE('/v1/me/push-subscriptions/{id}', {
    params: { path: { id: id.data } },
  });
  if (response.status !== 204) redirect(`${PAGE}?error=${errorCode(error)}`);
  redirect(`${PAGE}?notice=device_removed`);
}
