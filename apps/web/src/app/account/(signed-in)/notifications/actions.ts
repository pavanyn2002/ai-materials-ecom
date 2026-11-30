'use server';
// Saves the notification choices in one change (notification-preferences.md N5); Comms refuses
// a change that would silence money messages or turn marketing on without consent. A device
// removed from the list gets no more notifications; Comms removes only the person's own (pwa.md §4).
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { errorCode } from '../../../../lib/account/messages';
import { preferencesFrom } from '../../../../lib/account/notifications';
import { comms, requireCustomer } from '../../../../lib/account/session';

const PAGE = '/account/notifications';

export async function savePreferences(form: FormData) {
  const customer = await requireCustomer(PAGE);
  const preferences = preferencesFrom(form);
  if (preferences.length === 0) redirect(PAGE);
  const { response, error } = await comms(customer.token).PUT('/v1/me/preferences', {
    body: { preferences },
  });
  if (response.status !== 204) redirect(`${PAGE}?error=${errorCode(error)}`);
  redirect(`${PAGE}?notice=preferences_saved`);
}

const DeviceId = z.string().regex(/^psb_[0-9A-HJKMNP-TV-Z]{26}$/);

export async function removeDevice(form: FormData) {
  const customer = await requireCustomer(PAGE);
  const id = DeviceId.safeParse(form.get('deviceId'));
  if (!id.success) redirect(`${PAGE}?error=form`);
  const { response, error } = await comms(customer.token).DELETE('/v1/me/push-subscriptions/{id}', {
    params: { path: { id: id.data } },
  });
  if (response.status !== 204) redirect(`${PAGE}?error=${errorCode(error)}`);
  redirect(`${PAGE}?notice=device_removed`);
}
