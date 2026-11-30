// Communications HTTP routes (design §7); the in-app list's are in routes-notifications.ts.
import { isPersonLocale } from '@platform/contracts/locales';
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { channelDeliveries, notifications, type Category, type ChannelKind } from './db/schema';
import { CATEGORIES, CHANNELS, type PreferenceService } from './preferences';
import { NOTIFICATION_DEFAULTS } from './quiet-hours';
import type { Sender } from './send';

const Id = z.string().max(64);

const userId = (request: FastifyRequest) => {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 403, 'Only for signed-in users.');
  return principal.userId;
};

export function registerRoutes(
  app: ZodApp,
  deps: {
    db: Db;
    clock: Clock;
    sender: Sender;
    preferences: PreferenceService;
  },
): void {
  app.post(
    '/internal/send',
    {
      config: { auth: { permission: 'comms:send:direct', kinds: ['service'] } },
      schema: {
        operationId: 'sendDirect',
        tags: ['internal'],
        body: z.object({
          templateKey: z.string().max(100),
          to: z.object({ kind: z.enum(['phone', 'email']), value: z.string().min(3).max(320) }),
          variables: z.record(z.string(), z.unknown()),
          dedupeKey: z.string().max(200).optional(),
          recipientUserId: Id.optional(),
          /**
           * The recipient's language tag (R3-02; any known language's since R3-34, `ta-IN`): its
           * template when published, else English.
           */
          locale: z
            .string()
            .max(10)
            .refine(isPersonLocale, 'a known language tag, such as hi-IN')
            .optional(),
        }),
        response: {
          200: z.object({
            notificationId: z.string(),
            channel: z.enum(['email', 'sms', 'whatsapp', 'push']).nullable(),
            status: z.enum(['sent', 'suppressed']),
          }),
        },
      },
    },
    async (request) => deps.sender.send(request.body),
  );

  const Preference = z.object({
    category: z.enum(CATEGORIES as [Category, ...Category[]]),
    channel: z.enum(CHANNELS as [ChannelKind, ...ChannelKind[]]),
    enabled: z.boolean(),
  });

  app.get(
    '/v1/me/preferences',
    {
      config: { auth: { authenticated: true, kinds: ['user'] } },
      schema: {
        operationId: 'listMyPreferences',
        tags: ['me'],
        response: {
          200: z.object({
            preferences: z.array(Preference),
            /** Identity's marketing consent, which marketing needs before any channel is on. */
            marketingConsent: z.boolean(),
            /** When lifecycle and marketing messages wait (notification-preferences.md N4). */
            quietHours: z.object({
              start: z.string(),
              end: z.string(),
              timeZone: z.string(),
            }),
          }),
        },
      },
    },
    async (request) => ({
      ...(await deps.preferences.list(userId(request))),
      quietHours: {
        start: NOTIFICATION_DEFAULTS.quietStart,
        end: NOTIFICATION_DEFAULTS.quietEnd,
        timeZone: NOTIFICATION_DEFAULTS.timeZone,
      },
    }),
  );

  app.put(
    '/v1/me/preferences',
    {
      config: { auth: { authenticated: true, kinds: ['user'] } },
      schema: {
        operationId: 'setMyPreferences',
        tags: ['me'],
        body: z.object({
          preferences: z
            .array(Preference)
            .min(1)
            .max(CATEGORIES.length * CHANNELS.length),
        }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      // MC2: the request is the proof of a phone channel's choice.
      await deps.preferences.set(userId(request), request.body.preferences, {
        requestId: request.id,
      });
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/admin/notifications/:notificationId',
    {
      config: { auth: { permission: 'comms:read', kinds: ['staff'] } },
      schema: {
        operationId: 'getNotification',
        tags: ['admin'],
        params: z.object({ notificationId: Id }),
        response: {
          200: z.object({
            id: z.string(),
            templateKey: z.string(),
            templateVersion: z.number().int(),
            category: z.string(),
            status: z.string(),
            createdAt: z.iso.datetime(),
            deliveries: z.array(
              z.object({
                channel: z.string(),
                provider: z.string(),
                status: z.string(),
                attempts: z.number().int(),
                lastErrorCode: z.string().nullable(),
                sentAt: z.iso.datetime().nullable(),
                deliveredAt: z.iso.datetime().nullable(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const [row] = await deps.db
        .select()
        .from(notifications)
        .where(eq(notifications.id, request.params.notificationId));
      if (!row) throw new AppError('NOT_FOUND', 404, 'Notification not found.');
      const deliveries = await deps.db
        .select()
        .from(channelDeliveries)
        .where(eq(channelDeliveries.notificationId, row.id));
      return {
        id: row.id,
        templateKey: row.templateKey,
        templateVersion: row.templateVersion,
        category: row.category,
        status: row.status,
        createdAt: row.createdAt.toISOString(),
        deliveries: deliveries.map((d) => ({
          channel: d.channel,
          provider: d.provider,
          status: d.status,
          attempts: d.attempts,
          lastErrorCode: d.lastErrorCode,
          sentAt: d.sentAt?.toISOString() ?? null,
          deliveredAt: d.deliveredAt?.toISOString() ?? null,
        })),
      };
    },
  );
}
