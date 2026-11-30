// Web push for the PWAs (docs/design/messaging.md §4, M6; docs/design/pwa.md §4): the VAPID
// public key a service worker subscribes with, and a signed-in user's devices, each for one app.
// Registering and removing are rate-limited per person (PWA-1).
import { bearerToken, requirePrincipal, type AuthzOptions } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { AUTH_PATTERN, P256DH_PATTERN, type createPushSubscriptions } from './push';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
/**
 * PWA-1: a person registers or removes devices at most 30 times an hour on each route, far beyond
 * a browser subscribing again; per person, not per address (mobile networks share addresses).
 */
export const PUSH_DEVICE_CHANGES_PER_HOUR = 30;
const deviceChange = (max = PUSH_DEVICE_CHANGES_PER_HOUR) => ({
  ...USER,
  rateLimit: {
    max,
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `push:${principal.userId}` : request.ip;
    },
  },
});
const Endpoint = z.url().max(2048).startsWith('https://', 'a push service URL');
/** RFC 8291's two keys, unpadded base64url; registering checks the point is on P-256 too. */
const Keys = z.object({
  p256dh: z.string().regex(P256DH_PATTERN, 'a P-256 public key, 65 bytes in base64url'),
  auth: z.string().regex(AUTH_PATTERN, 'a 16-byte auth secret in base64url'),
});
/** The app whose service worker subscribed (pwa.md A1); `PUSH_APPS` in push-devices.ts. */
const App = z.enum(['web', 'pro', 'seller']);
/** What the browser calls itself ("Chrome on Android"): letters, digits and plain punctuation. */
const Label = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[\p{L}\p{N} .,()'/+-]+$/u, 'a device name');
const Device = z.object({
  id: z.string(),
  app: App,
  label: z.string().nullable(),
  /** SHA-256 of the endpoint, base64url, 22 characters: a page finds its own browser by it. */
  device: z.string(),
  /** Registered by the session asking. */
  thisSession: z.boolean(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
});

/** The signed-in person, the session asking (USER routes are for users only) and the request. */
const ownerOf = (request: Parameters<typeof requirePrincipal>[0]) => {
  const principal = requirePrincipal(request) as { userId: string; sessionId: string };
  return { userId: principal.userId, sessionId: principal.sessionId, requestId: request.id };
};

/** Whether Identity, asked past its cache, still knows the caller's session. */
async function stillSignedIn(
  request: Parameters<typeof requirePrincipal>[0],
  auth: Pick<AuthzOptions, 'reauthenticate'> | undefined,
): Promise<boolean> {
  const token = bearerToken(request.headers.authorization);
  if (!auth?.reauthenticate || !token) return true;
  try {
    return (await auth.reauthenticate(token, request)) !== null;
  } catch (error) {
    request.log.error({ err: error }, 'authentication backend failed');
    throw new AppError('AUTH_UNAVAILABLE', 503, 'Sign-in is temporarily unavailable.');
  }
}

export function registerPushRoutes(
  app: ZodApp,
  deps: {
    subscriptions: ReturnType<typeof createPushSubscriptions>;
    /** Unset when push is not configured; browsers then do not subscribe. */
    vapidPublicKey?: string | undefined;
    /** Asks Identity again past the introspection cache (a session revoked a moment ago). */
    auth?: Pick<AuthzOptions, 'reauthenticate'> | undefined;
    /** PWA-1's limit on each device route; `PUSH_DEVICE_CHANGES_PER_HOUR` unset (tests raise it). */
    changesPerHour?: number | undefined;
  },
): void {
  const DEVICE_CHANGE = deviceChange(deps.changesPerHour);
  app.get(
    '/v1/push/public-key',
    {
      config: { auth: { public: true } },
      schema: {
        operationId: 'pushPublicKey',
        tags: ['push'],
        response: { 200: z.object({ publicKey: z.string() }) },
      },
    },
    async () => {
      if (!deps.vapidPublicKey) throw new AppError('NOT_FOUND', 404, 'Push is not configured.');
      return { publicKey: deps.vapidPublicKey };
    },
  );

  app.post(
    '/v1/me/push-subscriptions',
    {
      config: DEVICE_CHANGE,
      schema: {
        operationId: 'registerPushSubscription',
        tags: ['push'],
        body: z.object({
          app: App,
          endpoint: Endpoint,
          keys: Keys,
          label: Label.optional(),
        }),
        response: { 201: z.object({ id: z.string() }) },
      },
    },
    async (request, reply) => {
      // A device outlives its session only if it registers after the session's revoked event has
      // been handled (A4), which the 60-second introspection cache would allow: ask Identity again.
      if (!(await stillSignedIn(request, deps.auth))) {
        throw new AppError('UNAUTHENTICATED', 401, 'Sign in to continue.');
      }
      const row = await deps.subscriptions.register(ownerOf(request), request.body);
      return reply.code(201).send({ id: row.id });
    },
  );

  app.get(
    '/v1/me/push-subscriptions',
    {
      config: USER,
      schema: {
        operationId: 'listPushSubscriptions',
        tags: ['push'],
        response: { 200: z.object({ devices: z.array(Device) }) },
      },
    },
    async (request) => ({ devices: await deps.subscriptions.list(ownerOf(request)) }),
  );

  app.delete(
    '/v1/me/push-subscriptions/:id',
    {
      config: DEVICE_CHANGE,
      schema: {
        operationId: 'removePushDevice',
        tags: ['push'],
        params: z.object({ id: z.string().regex(/^psb_[0-9A-HJKMNP-TV-Z]{26}$/) }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      if (!(await deps.subscriptions.removeById(ownerOf(request), request.params.id))) {
        throw new AppError('NOT_FOUND', 404, 'This device is not registered.');
      }
      return reply.code(204).send(null);
    },
  );

  app.delete(
    '/v1/me/push-subscriptions',
    {
      config: DEVICE_CHANGE,
      schema: {
        operationId: 'removePushSubscription',
        tags: ['push'],
        body: z.object({ endpoint: Endpoint }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      if (!(await deps.subscriptions.remove(ownerOf(request), request.body.endpoint))) {
        throw new AppError('NOT_FOUND', 404, 'This browser is not registered.');
      }
      return reply.code(204).send(null);
    },
  );
}
