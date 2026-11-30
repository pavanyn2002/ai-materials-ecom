'use server';
// The inbox's actions (communications.md §7.1, TP-17). Opening one asks Comms where it goes and
// marks it read in the same call, so the browser posts only the id and never picks the place it
// is sent to; Comms finds only the person's own. Marking all read leaves anything newer than the
// page unread.
import { inboxTarget, inboxTime, NOTIFICATION_ID } from '@brand/ui';
import { redirect } from 'next/navigation';
import { errorCode } from '../../../../../lib/account/messages';
import { comms, requireCustomer } from '../../../../../lib/account/session';

const PAGE = '/account/notifications/inbox';
const failed = (error: unknown) => redirect(`${PAGE}?error=${errorCode(error)}`);

function notificationId(form: FormData): string {
  const id = form.get('notificationId');
  if (typeof id !== 'string' || !NOTIFICATION_ID.test(id)) redirect(`${PAGE}?error=form`);
  return id;
}

export async function openNotification(form: FormData) {
  const customer = await requireCustomer(PAGE);
  const id = notificationId(form);
  const { data, error } = await comms(customer.token).POST(
    '/v1/me/notifications/{notificationId}/open',
    { params: { path: { notificationId: id } } },
  );
  if (!data) failed(error);
  redirect(inboxTarget(data?.link, 'web') ?? PAGE);
}

export async function markNotificationRead(form: FormData) {
  const customer = await requireCustomer(PAGE);
  const id = notificationId(form);
  const { response, error } = await comms(customer.token).POST(
    '/v1/me/notifications/{notificationId}/read',
    { params: { path: { notificationId: id } } },
  );
  if (response.status !== 204) failed(error);
  redirect(PAGE);
}

export async function markAllNotificationsRead(form: FormData) {
  const customer = await requireCustomer(PAGE);
  const { data, error } = await comms(customer.token).POST('/v1/me/notifications/read-all', {
    body: { app: 'web', upTo: inboxTime(form.get('upTo')) },
  });
  if (!data) failed(error);
  redirect(PAGE);
}
