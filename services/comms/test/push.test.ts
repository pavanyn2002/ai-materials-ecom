// Web push (docs/design/messaging.md M6, M7; docs/design/pwa.md A1–A4): the public key, a user's
// devices per app and session, notifications that open the right screen on the right app, and
// subscriptions the push service reports gone or whose session ended; and the limits on a person's
// devices, with their audit (PWA-1, PWA-3).
import { brand } from '@brand/config';
import {
  BookingConfirmedV1,
  SessionRevokedV1,
  TemplateVersionPublishedV1,
} from '@platform/contracts';
import { createCommsClient } from '@platform/contracts/clients/comms';
import { newId } from '@platform/kernel';
import { consumeEvent } from '@platform/outbox';
import { injectFetch } from '@platform/testing';
import { eq } from 'drizzle-orm';
import webpush from 'web-push';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { auditLog, channelDeliveries, pushSubscriptions } from '../src/db/schema';
import { createDispatcher, type Dispatcher } from '../src/dispatch';
import { createNotifier, type Notifier } from '../src/notify';
import { handleTemplateEvent } from '../src/read-model';
import { isPushKeys, subscriptionsOf, webPushChannel } from '../src/push';
import { deviceHash, forgetSessionDevices, MAX_PUSH_DEVICES, pushAppOf } from '../src/push-devices';
import { PUSH_DEVICE_CHANGES_PER_HOUR } from '../src/routes-push';
import { browserKeys, startHarness, testAuth, USER_2_ID, USER_ID, type Harness } from './harness';

let h: Harness;
let app: Awaited<ReturnType<typeof buildApp>>;
let bare: Awaited<ReturnType<typeof buildApp>>;
let notifier: Notifier;
let dispatcher: Dispatcher;
const vapid = { ...webpush.generateVAPIDKeys(), subject: 'mailto:ops@brand.example' };
const pushed: { endpoint: string; payload: unknown; topic?: string }[] = [];
const goneEndpoints = new Set<string>();
/** Browsers whose push service keeps answering 500. */
const failingEndpoints = new Set<string>();
/** One browser's real keys, shared by the browsers these tests make up. */
const KEYS = browserKeys();
const DOMAINS = {
  web: 'https://brand.example',
  pro: 'https://pro.brand.example',
  seller: 'https://seller.brand.example',
  ops: 'https://ops.brand.example',
};

/** Stands in for the browser's push service. */
const fakeSend = (async (
  subscription: { endpoint: string },
  payload: string,
  options: { topic?: string },
) => {
  if (goneEndpoints.has(subscription.endpoint)) {
    throw Object.assign(new Error('gone'), { statusCode: 410 });
  }
  if (failingEndpoints.has(subscription.endpoint)) {
    throw Object.assign(new Error('push service error'), { statusCode: 500 });
  }
  pushed.push({
    endpoint: subscription.endpoint,
    payload: JSON.parse(payload),
    topic: options.topic,
  });
  return { statusCode: 201, body: '', headers: { location: `${subscription.endpoint}/msg-1` } };
}) as unknown as typeof webpush.sendNotification;

beforeAll(async () => {
  h = await startHarness();
  const channels = { email: h.channels.email, push: webPushChannel(vapid, fakeSend) };
  app = await buildApp({ ...h.deps, channels, vapidPublicKey: vapid.publicKey });
  bare = await buildApp(h.deps);
  notifier = createNotifier({
    clock: h.clock,
    brandName: brand.names.product,
    resolver: h.resolver,
    channels: ['email', 'push'],
    domains: DOMAINS,
  });
  dispatcher = createDispatcher({
    db: h.service.db,
    clock: h.clock,
    hmacKey: h.deps.hmacKey,
    brandName: brand.names.product,
    channels,
    breaker: h.deps.breaker!,
    resolver: h.resolver,
    domains: DOMAINS,
  });
});
afterAll(async () => {
  await app?.close();
  await bare?.close();
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  await h.service.db.delete(pushSubscriptions);
  pushed.length = 0;
  goneEndpoints.clear();
  failingEndpoints.clear();
  h.people.set(USER_ID, [
    { ref: USER_ID, userId: USER_ID, email: 'priya@example.com', phone: null },
  ]);
  h.people.set(USER_2_ID, [
    { ref: USER_2_ID, userId: USER_2_ID, email: 'ravi@example.com', phone: null },
  ]);
  const envelope = TemplateVersionPublishedV1.schema.parse({
    id: newId('evt'),
    type: 'templates.version.published.v1',
    occurredAt: h.clock.now().toISOString(),
    producer: 'core-api',
    data: {
      templateId: 'tpl_01M4T000000000000000000TPL',
      key: 'booking.confirmed',
      type: 'message',
      version: 1,
      ownerKind: 'platform',
      ownerId: '',
      content: {
        category: 'transactional',
        channels: {
          email: { subject: 'Booked', body: '<p>Booked</p>' },
          push: { title: '{{brand.name}}', body: 'Your {{bookingLabel}} is booked.' },
        },
      },
      variablesSchema: {
        type: 'object',
        required: ['brand', 'bookingLabel', 'link'],
        properties: {
          brand: { type: 'object' },
          bookingLabel: { type: 'string' },
          link: { type: 'string' },
        },
      },
    },
  });
  await consumeEvent(h.service.db, {
    consumer: 'comms.templates',
    raw: envelope,
    handle: (event, tx) => handleTemplateEvent(tx, event, h.clock),
  });
});

/** A secret of the wrong length, base64url. */
const authOf = (bytes: number) => Buffer.alloc(bytes, 7).toString('base64url');
const rowOf = async (endpoint: string) =>
  (await h.service.db.select().from(pushSubscriptions)).find((row) => row.endpoint === endpoint);

const client = (token?: string, target = app) =>
  createCommsClient({
    baseUrl: 'http://comms.test',
    fetch: injectFetch(target),
    getToken: () => token,
  });
const browser = (n: number, app: 'web' | 'pro' | 'seller' = 'web') => ({
  app,
  endpoint: `https://fcm.googleapis.com/fcm/send/browser-${n}`,
  keys: KEYS,
});

/** The n-th booking confirmed for `subjectRef`, notified and dispatched. */
async function bookingConfirmed(subjectRef = USER_ID, n = 1) {
  const event = BookingConfirmedV1.schema.parse({
    id: newId('evt'),
    type: BookingConfirmedV1.type,
    occurredAt: h.clock.now().toISOString(),
    producer: 'core-api',
    data: {
      bookingId: `bkg_01M4T00000000000000000000${n}`,
      type: 'site_visit',
      subjectRef,
      vendorRef: null,
      startsAt: '2026-10-15T04:30:00.000Z',
      endsAt: '2026-10-15T05:30:00.000Z',
      joinUrl: null,
    },
  });
  await consumeEvent(h.service.db, {
    consumer: 'comms',
    raw: event,
    handle: (e, tx) => notifier.handle(tx, e).then(() => undefined),
  });
  await dispatcher.dispatchDue();
  return h.service.db.select().from(channelDeliveries);
}

describe('subscriptions', () => {
  it('serve the VAPID key, and keep each browser to the user who registered it last', async () => {
    expect((await client().GET('/v1/push/public-key')).data).toEqual({
      publicKey: vapid.publicKey,
    });
    expect((await client(undefined, bare).GET('/v1/push/public-key')).response.status).toBe(404);

    const register = (n: number) =>
      client('user-1').POST('/v1/me/push-subscriptions', { body: browser(n) });
    expect((await register(1)).response.status).toBe(201);
    expect((await register(1)).response.status).toBe(201);
    expect(await h.service.db.select().from(pushSubscriptions)).toHaveLength(1);
    const plain = await client('user-1').POST('/v1/me/push-subscriptions', {
      body: { ...browser(2), endpoint: 'http://insecure.example/push' },
    });
    expect(plain.response.status).toBe(400);
    expect(
      (await client().POST('/v1/me/push-subscriptions', { body: browser(3) })).response.status,
    ).toBe(401);

    const remove = (endpoint: string) =>
      client('user-1').DELETE('/v1/me/push-subscriptions', { body: { endpoint } });
    expect((await remove(browser(1).endpoint)).response.status).toBe(204);
    expect((await remove(browser(1).endpoint)).response.status).toBe(404);
  });

  it('refuse any endpoint that is not a browser push service (SVC-15)', async () => {
    for (const endpoint of [
      'https://169.254.169.254/latest/meta-data/',
      'https://[fd00::1]/push',
      'https://core-api.internal/v1/admin',
      'https://fcm.googleapis.com.evil.example/fcm/send/x',
    ]) {
      const res = await client('user-1').POST('/v1/me/push-subscriptions', {
        body: { ...browser(1), endpoint },
      });
      expect(res.response.status, endpoint).toBe(400);
      expect(res.error?.error.code, endpoint).toBe('PUSH_ENDPOINT_NOT_ALLOWED');
    }
    expect(await h.service.db.select().from(pushSubscriptions)).toHaveLength(0);
  });

  it('do not hand one person’s browser to another without its keys (SVC-15)', async () => {
    const mine = browser(1);
    await client('user-1').POST('/v1/me/push-subscriptions', { body: mine });
    const owner = async () =>
      (await h.service.db.select().from(pushSubscriptions)).map((row) => row.userId);

    // Knowing the endpoint is not enough: the browser's keys prove it is the same browser.
    const stolen = await client('user-2').POST('/v1/me/push-subscriptions', {
      body: {
        app: 'web',
        endpoint: mine.endpoint,
        keys: browserKeys(),
      },
    });
    expect(stolen.response.status).toBe(409);
    expect(stolen.error?.error.code).toBe('PUSH_SUBSCRIPTION_TAKEN');
    expect(await owner()).toEqual([USER_ID]);

    // The owner re-registering with new keys still works.
    const rotated = { app: 'web' as const, endpoint: mine.endpoint, keys: browserKeys() };
    expect(
      (await client('user-1').POST('/v1/me/push-subscriptions', { body: rotated })).response.status,
    ).toBe(201);

    // A shared phone: the next person signs in on the same browser, which sends the same keys.
    const shared = await client('user-2').POST('/v1/me/push-subscriptions', { body: rotated });
    expect(shared.response.status).toBe(201);
    expect(await owner()).toEqual([USER_2_ID]);
  });
});

describe('keys (no made-up browsers)', () => {
  it('are a P-256 public key on the curve and a 16-byte secret, unpadded base64url', () => {
    expect(isPushKeys(KEYS)).toBe(true);
    const point = Buffer.from(KEYS.p256dh, 'base64url');
    const compressed = Buffer.concat([Buffer.from([0x02]), point.subarray(1, 33)]);
    const offCurve = Buffer.concat([point.subarray(0, 64), Buffer.from([point[64]! ^ 1])]);
    for (const keys of [
      { ...KEYS, p256dh: 'B'.repeat(87) },
      { ...KEYS, p256dh: offCurve.toString('base64url') },
      { ...KEYS, p256dh: compressed.toString('base64url') },
      { ...KEYS, p256dh: Buffer.alloc(65).toString('base64url') },
      { ...KEYS, p256dh: `${KEYS.p256dh}=` },
      { ...KEYS, auth: 'a'.repeat(21) },
      { ...KEYS, auth: authOf(32) },
    ]) {
      expect(isPushKeys(keys), JSON.stringify(keys)).toBe(false);
    }
  });

  it('are refused at registration unless they are a browser’s', async () => {
    const offCurve = await client('user-1').POST('/v1/me/push-subscriptions', {
      body: { ...browser(1), keys: { ...KEYS, p256dh: 'B'.repeat(87) } },
    });
    expect(offCurve.response.status).toBe(400);
    expect(offCurve.error?.error.code).toBe('PUSH_KEYS_INVALID');
    for (const keys of [
      { ...KEYS, p256dh: 'B'.repeat(20) },
      { ...KEYS, auth: authOf(150) },
    ]) {
      const res = await client('user-1').POST('/v1/me/push-subscriptions', {
        body: { ...browser(1), keys },
      });
      expect(res.response.status, JSON.stringify(keys)).toBe(400);
    }
    expect(await h.service.db.select().from(pushSubscriptions)).toEqual([]);
  });

  it('are forgotten at send when a stored pair is not a browser’s, never pushed to', async () => {
    await h.service.db.insert(pushSubscriptions).values({
      id: newId('psb'),
      userId: USER_ID,
      endpoint: browser(1).endpoint,
      p256dh: 'B'.repeat(87),
      auth: 'a'.repeat(22),
      createdAt: h.clock.now(),
    });
    const deliveries = await bookingConfirmed();
    expect(deliveries.find((d) => d.channel === 'push')?.status).toBe('suppressed');
    expect(pushed).toEqual([]);
    expect(await h.service.db.select().from(pushSubscriptions)).toEqual([]);
  });
});

describe('sending (M6, M7)', () => {
  it('pushes to each registered browser, with the link, and only to people who have one', async () => {
    const none = await bookingConfirmed();
    expect(none.map((d) => d.channel)).toEqual(['email']);

    await client('user-1').POST('/v1/me/push-subscriptions', { body: browser(1) });
    await client('user-1').POST('/v1/me/push-subscriptions', { body: browser(2) });
    const deliveries = await bookingConfirmed();
    expect(deliveries.filter((d) => d.channel === 'push').map((d) => d.status)).toEqual(['sent']);
    expect(pushed.map((p) => p.endpoint).sort()).toEqual([
      browser(1).endpoint,
      browser(2).endpoint,
    ]);
    expect(pushed[0]?.payload).toEqual({
      title: brand.names.product,
      body: 'Your site visit is booked.',
      link: 'https://brand.example/account/bookings/bkg_01M4T000000000000000000001',
    });
    expect(pushed[0]?.topic).toMatch(/^[A-Za-z0-9_-]{1,32}$/);
  });

  it('counts a failing browser against that browser only, never everyone’s pushes', async () => {
    // A browser whose push service keeps failing (or a made-up one) opens its own breaker only.
    await client('user-1').POST('/v1/me/push-subscriptions', { body: browser(1) });
    failingEndpoints.add(browser(1).endpoint);
    for (let n = 1; n <= 5; n += 1) await bookingConfirmed(USER_ID, n);
    const failed = (await h.service.db.select().from(channelDeliveries)).filter(
      (d) => d.channel === 'push',
    );
    expect(failed.map((d) => [d.status, d.attempts])).toEqual(Array(5).fill(['queued', 1]));
    const device = await rowOf(browser(1).endpoint);
    expect(h.deps.breaker!.allows(`webpush:${device!.id}`)).toBe(false);
    expect(h.deps.breaker!.allows('webpush')).toBe(true);

    // Another person's browser still gets theirs at once.
    await client('user-2').POST('/v1/me/push-subscriptions', { body: browser(2) });
    const theirs = await bookingConfirmed(USER_2_ID, 6);
    expect(theirs.filter((d) => d.channel === 'push' && d.status === 'sent')).toHaveLength(1);
    expect(pushed.map((p) => p.endpoint)).toEqual([browser(2).endpoint]);

    // The failing browser's next delivery waits for its breaker without using an attempt.
    const next = (await bookingConfirmed(USER_ID, 7)).filter(
      (d) => d.channel === 'push' && d.attempts === 0,
    );
    expect(next).toEqual([expect.objectContaining({ status: 'queued', lastErrorCode: null })]);
    expect(pushed).toHaveLength(1);
  });

  it('forgets browsers the push service reports gone', async () => {
    await client('user-1').POST('/v1/me/push-subscriptions', { body: browser(1) });
    goneEndpoints.add(browser(1).endpoint);
    const deliveries = await bookingConfirmed();
    expect(deliveries.find((d) => d.channel === 'push')).toMatchObject({
      status: 'suppressed',
      lastErrorCode: 'RECIPIENT_UNRESOLVED',
    });
    expect(await h.service.db.select().from(pushSubscriptions)).toEqual([]);
  });
});

describe('devices (pwa.md A1, §4)', () => {
  it('are registered per app with a label and the session, and listed to their person only', async () => {
    const first = await client('user-1').POST('/v1/me/push-subscriptions', {
      body: { ...browser(1, 'pro'), label: 'Chrome on Android' },
    });
    expect(first.response.status).toBe(201);
    await client('user-2').POST('/v1/me/push-subscriptions', { body: browser(2, 'web') });

    const mine = await client('user-1').GET('/v1/me/push-subscriptions');
    expect(mine.data?.devices).toEqual([
      {
        id: first.data!.id,
        app: 'pro',
        label: 'Chrome on Android',
        device: deviceHash(browser(1).endpoint),
        thisSession: true,
        createdAt: h.clock.now().toISOString(),
        lastUsedAt: null,
      },
    ]);
    const [row] = await h.service.db.select().from(pushSubscriptions);
    expect(row?.sessionId).toBe('ses_1');
    expect((await client().GET('/v1/me/push-subscriptions')).response.status).toBe(401);
  });

  it('are not added by a session Identity revoked since the cache last asked (A4)', async () => {
    const revoked = await buildApp({
      ...h.deps,
      auth: { ...testAuth, reauthenticate: async () => null },
    });
    try {
      const res = await client('user-1', revoked).POST('/v1/me/push-subscriptions', {
        body: browser(1),
      });
      expect(res.response.status).toBe(401);
      expect(await h.service.db.select().from(pushSubscriptions)).toEqual([]);
    } finally {
      await revoked.close();
    }
  });

  it('refuse a registration without its app or with a label that is not a name', async () => {
    const missing = await client('user-1').POST('/v1/me/push-subscriptions', {
      body: { endpoint: browser(1).endpoint, keys: browser(1).keys } as never,
    });
    expect(missing.response.status).toBe(400);
    for (const label of ['<script>', 'x'.repeat(61), '   ']) {
      const res = await client('user-1').POST('/v1/me/push-subscriptions', {
        body: { ...browser(1), label },
      });
      expect(res.response.status, label).toBe(400);
    }
    const ops = await client('user-1').POST('/v1/me/push-subscriptions', {
      body: { ...browser(1), app: 'ops' as never },
    });
    expect(ops.response.status).toBe(400);
    expect(await h.service.db.select().from(pushSubscriptions)).toEqual([]);
  });

  it('are removed by id by their person only', async () => {
    const { data } = await client('user-1').POST('/v1/me/push-subscriptions', {
      body: browser(1),
    });
    const remove = (token: string, id: string) =>
      client(token).DELETE('/v1/me/push-subscriptions/{id}', { params: { path: { id } } });
    expect((await remove('user-2', data!.id)).response.status).toBe(404);
    expect(await h.service.db.select().from(pushSubscriptions)).toHaveLength(1);
    expect((await remove('user-1', data!.id)).response.status).toBe(204);
    expect((await remove('user-1', data!.id)).response.status).toBe(404);
    expect((await remove('user-1', 'not-an-id')).response.status).toBe(400);
  });

  it('name a browser by a hash of its endpoint (SHA-256, base64url, 22 characters)', () => {
    expect(deviceHash('abc')).toBe('ungWv48Bz-pBQUDeXa4iI7');
  });

  it('end with the session that registered them (A4)', async () => {
    await client('user-1').POST('/v1/me/push-subscriptions', { body: browser(1) });
    await client('user-2').POST('/v1/me/push-subscriptions', { body: browser(2) });
    const revoked = (sessionId: string) =>
      SessionRevokedV1.schema.parse({
        id: newId('evt'),
        type: SessionRevokedV1.type,
        occurredAt: h.clock.now().toISOString(),
        producer: 'identity',
        data: { sessionId, userId: USER_ID, reason: 'user_revoked' },
      });
    const forgotten: number[] = [];
    for (const raw of [revoked('ses_other'), revoked('ses_1')]) {
      await consumeEvent(h.service.db, {
        consumer: 'comms',
        raw,
        handle: async (event, tx) => {
          forgotten.push(await forgetSessionDevices(tx, event));
        },
      });
    }
    expect(forgotten).toEqual([0, 1]);
    const left = await h.service.db.select().from(pushSubscriptions);
    expect(left.map((row) => row.userId)).toEqual([USER_2_ID]);
  });
});

describe('which devices a push goes to (A2, A3)', () => {
  it('reads the app from the link’s origin', () => {
    expect(pushAppOf('https://brand.example/account/x', DOMAINS)).toBe('web');
    expect(pushAppOf('https://pro.brand.example/projects/p', DOMAINS)).toBe('pro');
    expect(pushAppOf('https://seller.brand.example/orders/o', DOMAINS)).toBe('seller');
    expect(pushAppOf('https://ops.brand.example/support/t', DOMAINS)).toBeNull();
    expect(pushAppOf('https://evil.example/x', DOMAINS)).toBeNull();
    expect(pushAppOf('not a url', DOMAINS)).toBeNull();
    expect(pushAppOf(undefined, DOMAINS)).toBe('any');
    expect(pushAppOf('https://pro.brand.example/x', undefined)).toBe('any');
  });

  it('sends a customer’s message to their web devices only, and marks them used', async () => {
    await client('user-1').POST('/v1/me/push-subscriptions', { body: browser(1, 'web') });
    await client('user-1').POST('/v1/me/push-subscriptions', { body: browser(2, 'pro') });
    const deliveries = await bookingConfirmed();
    expect(deliveries.find((d) => d.channel === 'push')?.status).toBe('sent');
    expect(pushed.map((p) => p.endpoint)).toEqual([browser(1).endpoint]);
    const rows = await h.service.db.select().from(pushSubscriptions);
    const used = Object.fromEntries(rows.map((r) => [r.app, r.lastUsedAt?.toISOString() ?? null]));
    expect(used).toEqual({ web: h.clock.now().toISOString(), pro: null });
  });

  it('queues no push when the person has devices for other apps only', async () => {
    await client('user-1').POST('/v1/me/push-subscriptions', { body: browser(2, 'pro') });
    const deliveries = await bookingConfirmed();
    expect(deliveries.map((d) => d.channel)).toEqual(['email']);
    expect(pushed).toEqual([]);
  });

  it('follows the person’s choice for the push channel (R2-67)', async () => {
    await client('user-1').POST('/v1/me/push-subscriptions', { body: browser(1) });
    const off = await client('user-1').PUT('/v1/me/preferences', {
      body: { preferences: [{ category: 'transactional', channel: 'push', enabled: false }] },
    });
    expect(off.response.status).toBe(204);
    const deliveries = await bookingConfirmed();
    expect(deliveries.map((d) => d.channel)).toEqual(['email']);
    expect(pushed).toEqual([]);
  });
});

describe('limits (PWA-1, PWA-3)', () => {
  /** An app of its own, so its rate-limit counters start at zero whatever ran before. */
  async function withOwnApp(
    run: (target: typeof app) => Promise<void>,
    over: Partial<typeof h.deps> = {},
  ) {
    const own = await buildApp({ ...h.deps, vapidPublicKey: vapid.publicKey, ...over });
    try {
      await run(own);
    } finally {
      await own.close();
    }
  }
  /** One with the routes' real limit: the harness raises it for the files that register a lot. */
  const withRealLimit = (run: (target: typeof app) => Promise<void>) =>
    withOwnApp(run, { pushDeviceChangesPerHour: undefined });
  const devicesOf = async (userId: string) =>
    (await h.service.db.select().from(pushSubscriptions)).filter((row) => row.userId === userId);

  it('refuse an 11th device with 409, even two registering at once', async () => {
    await withOwnApp(async (target) => {
      const register = (n: number) =>
        client('user-1', target).POST('/v1/me/push-subscriptions', { body: browser(n) });
      for (let n = 1; n <= MAX_PUSH_DEVICES; n += 1) {
        expect((await register(n)).response.status, `device ${n}`).toBe(201);
      }
      const eleventh = await register(11);
      expect(eleventh.response.status).toBe(409);
      expect(eleventh.error?.error.code).toBe('PUSH_DEVICES_FULL');
      // The same browser registering again is not another device.
      expect((await register(MAX_PUSH_DEVICES)).response.status).toBe(201);
      expect(await devicesOf(USER_ID)).toHaveLength(MAX_PUSH_DEVICES);

      // One place free and two browsers registering at once: the lock lets one in.
      const [one] = (await client('user-1', target).GET('/v1/me/push-subscriptions')).data!.devices;
      const removed = await client('user-1', target).DELETE('/v1/me/push-subscriptions/{id}', {
        params: { path: { id: one!.id } },
      });
      expect(removed.response.status).toBe(204);
      const both = await Promise.all([register(11), register(12)]);
      expect(both.map((res) => res.response.status).sort()).toEqual([201, 409]);
      expect(await devicesOf(USER_ID)).toHaveLength(MAX_PUSH_DEVICES);
      // Another person's devices are a count of their own.
      expect(
        (await client('user-2', target).POST('/v1/me/push-subscriptions', { body: browser(20) }))
          .response.status,
      ).toBe(201);
    });
  });

  it('take 30 registrations and 30 removals of each kind an hour from a person, then 429', async () => {
    await withRealLimit(async (target) => {
      const as = (token: string) => client(token, target);
      const calls = [
        // Refused by validation, after the limit has counted them.
        () => as('user-1').POST('/v1/me/push-subscriptions', { body: {} as never }),
        () =>
          as('user-1').DELETE('/v1/me/push-subscriptions/{id}', {
            params: { path: { id: newId('psb') } },
          }),
        () =>
          as('user-1').DELETE('/v1/me/push-subscriptions', {
            body: { endpoint: browser(99).endpoint },
          }),
      ];
      for (const call of calls) {
        const statuses: number[] = [];
        for (let i = 0; i < PUSH_DEVICE_CHANGES_PER_HOUR; i += 1) {
          statuses.push((await call()).response.status);
        }
        expect(statuses.filter((status) => status === 429)).toEqual([]);
        const over = await call();
        expect(over.response.status).toBe(429);
        expect(over.error).toMatchObject({ error: { code: 'RATE_LIMITED' } });
      }
      // Another person is not held back by the first one's requests.
      const other = await as('user-2').POST('/v1/me/push-subscriptions', { body: browser(1) });
      expect(other.response.status).toBe(201);
    });
  });

  it('audit a registration and each removal with the id, app and session, never the endpoint', async () => {
    await withOwnApp(async (target) => {
      const mine = client('user-1', target);
      const audits = (action: string) =>
        h.service.db.select().from(auditLog).where(eq(auditLog.action, action));
      const { data } = await mine.POST('/v1/me/push-subscriptions', {
        body: { ...browser(1, 'pro'), label: 'Chrome on Android' },
      });
      await mine.POST('/v1/me/push-subscriptions', { body: browser(2) });
      const registered = await audits('comms.push_device.registered');
      expect(registered).toHaveLength(2);
      expect(registered.find((a) => a.aggregateId === data!.id)).toMatchObject({
        actorType: 'user',
        actorId: USER_ID,
        aggregateType: 'push_subscription',
        after: { subscriptionId: data!.id, app: 'pro', sessionId: 'ses_1' },
      });

      const byId = await mine.DELETE('/v1/me/push-subscriptions/{id}', {
        params: { path: { id: data!.id } },
      });
      expect(byId.response.status).toBe(204);
      const removed = await audits('comms.push_device.removed');
      expect(removed).toHaveLength(1);
      expect(removed[0]).toMatchObject({
        actorType: 'user',
        actorId: USER_ID,
        aggregateType: 'push_subscription',
        aggregateId: data!.id,
        before: { subscriptionId: data!.id, app: 'pro', sessionId: 'ses_1' },
        requestId: expect.any(String),
      });
      // Not found: nothing removed, nothing audited.
      await mine.DELETE('/v1/me/push-subscriptions/{id}', { params: { path: { id: data!.id } } });
      expect(await audits('comms.push_device.removed')).toHaveLength(1);

      const byEndpoint = await mine.DELETE('/v1/me/push-subscriptions', {
        body: { endpoint: browser(2).endpoint },
      });
      expect(byEndpoint.response.status).toBe(204);
      expect(await audits('comms.push_device.removed')).toHaveLength(2);
      const trail = JSON.stringify(await h.service.db.select().from(auditLog));
      expect(trail).not.toContain('fcm.googleapis.com');
    });
  });

  it('read at most the person’s newest devices for a send', async () => {
    const rows = Array.from({ length: MAX_PUSH_DEVICES + 2 }, (_, n) => ({
      id: newId('psb'),
      userId: USER_ID,
      endpoint: browser(n + 1).endpoint,
      p256dh: KEYS.p256dh,
      auth: KEYS.auth,
      createdAt: new Date(h.clock.now().getTime() + n * 1000),
    }));
    // Rows from before the cap: more than a person may now register.
    await h.service.db.insert(pushSubscriptions).values(rows);
    const read = await subscriptionsOf(h.service.db, USER_ID);
    expect(read.map((row) => row.endpoint)).toEqual(
      rows
        .slice(2)
        .reverse()
        .map((row) => row.endpoint),
    );
  });
});
