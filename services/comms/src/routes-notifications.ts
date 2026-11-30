// The in-app notification centre's routes (docs/design/communications.md §7.1, TP-17): the
// signed-in person's own notifications for one app, how many are unread, opening one, and marking
// one or all read. Web, Pro and Seller Hub each pass their own `app`; someone else's is never
// found.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { INBOX_APPS, MAX_PAGE, NOTIFICATION_APPS, type NotificationCentre } from './in-app';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const tags = ['me'];
const When = z.iso.datetime();
const NotificationId = z.string().max(64);
/** The app asking: its own notifications and those with no link (no `app`: every app's). */
const App = z.enum(INBOX_APPS);

/**
 * The screen a notification opens: the app, the path on it and the whole URL, on the brand's own
 * domains only; null without a link or once its variables are purged.
 */
const Link = z
  .object({
    app: z.enum(NOTIFICATION_APPS),
    path: z.string(),
    url: z.string(),
  })
  .nullable();

const MyNotification = z.object({
  id: z.string(),
  templateKey: z.string(),
  category: z.string(),
  title: z.string().nullable(),
  link: Link,
  status: z.string(),
  createdAt: When,
  readAt: When.nullable(),
});

const notFound = () => new AppError('NOT_FOUND', 404, 'Notification not found.');

const userId = (request: FastifyRequest) => {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 403, 'Only for signed-in users.');
  return principal.userId;
};

export function registerNotificationRoutes(app: ZodApp, centre: NotificationCentre): void {
  app.get(
    '/v1/me/notifications',
    {
      config: USER,
      schema: {
        operationId: 'listMyNotifications',
        tags,
        querystring: z.object({
          app: App.optional(),
          /** Cursor: only notifications created before this time (the last item's `createdAt`). */
          before: When.optional(),
          /** With `before`: the last item's `id`, so those created at that same time follow it. */
          beforeId: NotificationId.optional(),
          /** The page's language: titles from its translation of each template, else English. */
          locale: z.string().max(16).optional(),
          limit: z.coerce.number().int().min(1).max(MAX_PAGE).default(20),
        }),
        response: { 200: z.object({ notifications: z.array(MyNotification) }) },
      },
    },
    async (request) => {
      const { app: inbox, before, beforeId, locale, limit } = request.query;
      const items = await centre.list(userId(request), {
        app: inbox,
        before: before ? new Date(before) : undefined,
        beforeId,
        locale,
        limit,
      });
      return {
        notifications: items.map((item) => ({
          ...item,
          createdAt: item.createdAt.toISOString(),
          readAt: item.readAt?.toISOString() ?? null,
        })),
      };
    },
  );

  app.get(
    '/v1/me/notifications/unread-count',
    {
      config: USER,
      schema: {
        operationId: 'countMyUnreadNotifications',
        tags,
        querystring: z.object({ app: App.optional() }),
        response: { 200: z.object({ unread: z.number().int().min(0) }) },
      },
    },
    async (request) => ({ unread: await centre.unreadCount(userId(request), request.query.app) }),
  );

  app.post(
    '/v1/me/notifications/:notificationId/read',
    {
      config: USER,
      schema: {
        operationId: 'markMyNotificationRead',
        tags,
        params: z.object({ notificationId: NotificationId }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      // Someone else's notification looks the same as a missing one.
      if (!(await centre.markRead(userId(request), request.params.notificationId))) {
        throw notFound();
      }
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/v1/me/notifications/:notificationId/open',
    {
      config: USER,
      schema: {
        operationId: 'openMyNotification',
        tags,
        params: z.object({ notificationId: NotificationId }),
        // Where to go: the app redirects there, so a link is never taken from the browser.
        response: { 200: z.object({ link: Link }) },
      },
    },
    async (request) => {
      const opened = await centre.open(userId(request), request.params.notificationId);
      if (!opened) throw notFound();
      return opened;
    },
  );

  app.post(
    '/v1/me/notifications/read-all',
    {
      config: USER,
      schema: {
        operationId: 'markAllMyNotificationsRead',
        tags,
        body: z.object({
          app: App.optional(),
          /** Only those created by then: the time the person's page was shown. */
          upTo: When.optional(),
        }),
        response: { 200: z.object({ marked: z.number().int().min(0) }) },
      },
    },
    async (request) => {
      const { app: inbox, upTo } = request.body;
      const marked = await centre.markAllRead(userId(request), {
        app: inbox,
        upTo: upTo ? new Date(upTo) : undefined,
      });
      return { marked };
    },
  );
}
