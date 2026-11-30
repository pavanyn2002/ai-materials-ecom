// Comms' part of self-service data rights (src/personal-data.ts; data-rights.md §4.2, §6, §8): the
// export holds one person's rows and none of another's, never an address hash, a provider's id or
// a browser's keys; erasure clears, deletes and replaces what it says and holds the message log,
// leaves the second person untouched, repeats safely, and the routes are for core-api only.
import { randomUUID } from 'node:crypto';
import type { Principal } from '@platform/authz';
import { HOLD_REASONS, logsUntil, type PersonalDataExport } from '@platform/contracts/data-rights';
import { newId } from '@platform/kernel';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import {
  auditLog,
  channelDeliveries,
  conversationMessages,
  marketingConsents,
  notifications,
  preferences,
  pushSubscriptions,
  consentRecords,
} from '../src/db/schema';
import { createPushSubscriptions } from '../src/push';
import { createThreads } from '../src/threads';
import { browserKeys, PRINCIPALS, startHarness, type Harness } from './harness';

const DAY = 24 * 60 * 60_000;
const A = 'usr_01M4T000000000000000000PDA';
const B = 'usr_01M4T000000000000000000PDB';
const PROJECT = 'prj_01M4T000000000000000000PRJ';
const VENDOR_ORG = 'org_01M4T000000000000000000VND';
const KEYS_A = browserKeys();
const KEYS_B = browserKeys();

const TOKENS: Record<string, Principal> = {
  ...PRINCIPALS,
  'svc-privacy': {
    kind: 'service',
    clientId: 'svc_core_api',
    permissions: ['privacy:data:export', 'privacy:data:erase'],
  },
  'svc-export-only': {
    kind: 'service',
    clientId: 'svc_core_api',
    permissions: ['privacy:data:export'],
  },
};

let h: Harness;
let app: Awaited<ReturnType<typeof buildApp>>;

beforeAll(async () => {
  h = await startHarness();
  app = await buildApp({
    ...h.deps,
    auth: { authenticate: async (token) => TOKENS[token] ?? null },
  });
});
afterAll(async () => {
  await app?.close();
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  await h.service.db.delete(pushSubscriptions);
});

const as = (token?: string) => (token ? { authorization: `Bearer ${token}` } : {});
const exportOf = (userId: string, token = 'svc-privacy') =>
  app.inject({ method: 'GET', url: `/internal/personal-data/${userId}`, headers: as(token) });
const blockersOf = (userId: string, token = 'svc-privacy') =>
  app.inject({
    method: 'GET',
    url: `/internal/personal-data/${userId}/blockers`,
    headers: as(token),
  });
const erase = (userId: string, token = 'svc-privacy', requestId = 'dsr_01') =>
  app.inject({
    method: 'POST',
    url: `/internal/personal-data/${userId}/erase`,
    headers: as(token),
    payload: { requestId },
  });

/** A delivered email notification for the user, with its variables and its delivery. */
async function notification(userId: string, label: string) {
  const id = newId('ntf');
  const now = h.clock.now();
  await h.service.db.insert(notifications).values({
    id,
    recipientUserId: userId,
    recipientRef: userId,
    category: 'transactional',
    templateKey: 'booking.confirmed',
    templateVersion: 1,
    payload: { bookingLabel: label },
    dedupeKey: `evt-${id}:booking.confirmed:${userId}`,
    status: 'delivered',
    createdAt: now,
    updatedAt: now,
  });
  await h.service.db.insert(channelDeliveries).values({
    id: newId('dlv'),
    notificationId: id,
    channel: 'email',
    provider: 'ses',
    addressHash: `addr-hash-${label}`,
    providerMessageId: `provider-msg-${label}`,
    status: 'delivered',
    sentAt: now,
    deliveredAt: now,
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

/** Each person's rows: A has two notifications a day apart; both wrote in one project thread. */
async function seed() {
  const first = await notification(A, 'a-visit');
  await notification(B, 'b-visit');
  h.clock.advance(DAY);
  const second = await notification(A, 'a-measure');
  const now = h.clock.now();
  for (const userId of [A, B]) {
    await h.service.db
      .insert(preferences)
      .values({ userId, category: 'lifecycle', channel: 'sms', enabled: false, updatedAt: now });
    await h.service.db
      .insert(marketingConsents)
      .values({ userId, granted: true, consentAt: now, updatedAt: now });
    // TC-05: their opt-in on SMS, as the preferences page records it.
    await h.service.db.insert(consentRecords).values({
      id: newId('ccr'),
      userId,
      channel: 'sms',
      category: 'marketing',
      action: 'opt_in',
      source: 'preferences',
      noticeVersion: 'channels-2026-11',
      evidence: { requestId: `req-${userId}` },
      occurredAt: now,
    });
  }
  // A number's STOP is the number's: an erasure leaves it.
  await h.service.db.insert(consentRecords).values({
    id: newId('ccr'),
    phoneHash: 'phone-hash-a',
    channel: 'whatsapp',
    category: 'marketing',
    action: 'opt_out',
    source: 'keyword',
    evidence: { messageId: 'cmg_x' },
    occurredAt: now,
  });
  const subscriptions = createPushSubscriptions({ db: h.service.db, clock: h.clock });
  const browserA = await subscriptions.register(
    { userId: A, sessionId: 'ses_a' },
    {
      app: 'web',
      endpoint: 'https://fcm.googleapis.com/fcm/send/browser-a',
      keys: KEYS_A,
      label: 'Chrome on Android',
    },
  );
  await subscriptions.register(
    { userId: B, sessionId: 'ses_b' },
    {
      app: 'pro',
      endpoint: 'https://fcm.googleapis.com/fcm/send/browser-b',
      keys: KEYS_B,
    },
  );
  const threads = createThreads({ db: h.service.db, clock: h.clock });
  const participants = { customerId: A, vendorOrgId: VENDOR_ORG };
  const fromA = await threads.post(
    PROJECT,
    participants,
    { kind: 'customer', ref: A },
    'A wrote this',
    randomUUID(),
  );
  await threads.post(
    PROJECT,
    participants,
    { kind: 'vendor', ref: B },
    'B wrote this',
    randomUUID(),
  );
  return {
    notifications: [first, second],
    browser: browserA.id,
    message: fromA.message.id,
    conversation: fromA.conversation.id,
    latest: now,
  };
}

describe('export', () => {
  it("holds the person's rows and none of another's", async () => {
    const seeded = await seed();
    const response = await exportOf(A);
    expect(response.statusCode).toBe(200);
    const body = response.json<PersonalDataExport>();
    expect(body.part).toBe('comms');
    expect(body.records.notifications).toEqual(
      seeded.notifications.map((id, index) =>
        expect.objectContaining({
          id,
          category: 'transactional',
          templateKey: 'booking.confirmed',
          templateVersion: 1,
          status: 'delivered',
          payload: { bookingLabel: index === 0 ? 'a-visit' : 'a-measure' },
          readAt: null,
        }),
      ),
    );
    expect(body.records.deliveries).toEqual(
      seeded.notifications.map((notificationId) =>
        expect.objectContaining({ notificationId, channel: 'email', status: 'delivered' }),
      ),
    );
    expect(body.records.preferences).toEqual([
      { category: 'lifecycle', channel: 'sms', enabled: false, updatedAt: expect.any(String) },
    ]);
    expect(body.records.marketingConsent).toEqual([
      { granted: true, consentAt: expect.any(String), updatedAt: expect.any(String) },
    ]);
    expect(body.records.consentRecords).toEqual([
      {
        id: expect.any(String),
        channel: 'sms',
        category: 'marketing',
        action: 'opt_in',
        source: 'preferences',
        noticeVersion: 'channels-2026-11',
        occurredAt: expect.any(String),
      },
    ]);
    expect(body.records.pushSubscriptions).toEqual([
      {
        id: seeded.browser,
        app: 'web',
        label: 'Chrome on Android',
        sessionId: 'ses_a',
        createdAt: expect.any(String),
        lastUsedAt: null,
        endpointOrigin: 'https://fcm.googleapis.com',
      },
    ]);
    expect(body.records.threadMessages).toEqual([
      {
        id: seeded.message,
        conversationId: seeded.conversation,
        contextRef: `project:${PROJECT}`,
        authorKind: 'customer',
        body: 'A wrote this',
        createdAt: expect.any(String),
      },
    ]);
    for (const absent of [
      B,
      'b-visit',
      'B wrote this',
      'browser-b',
      'addr-hash',
      'provider-msg',
      'browser-a',
      KEYS_A.p256dh,
      KEYS_A.auth,
    ]) {
      expect(response.body).not.toContain(absent);
    }
  });

  it('is empty for someone Comms knows nothing about', async () => {
    const response = await exportOf(A);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      part: 'comms',
      records: {
        notifications: [],
        deliveries: [],
        preferences: [],
        marketingConsent: [],
        pushSubscriptions: [],
        threadMessages: [],
        consentRecords: [],
      },
    });
  });
});

describe('blockers', () => {
  it('reports no open business', async () => {
    await seed();
    const response = await blockersOf(A);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ blockers: [] });
  });
});

describe('erasure', () => {
  it("clears, deletes and replaces the person's data and holds the message log", async () => {
    const seeded = await seed();
    const held = [
      {
        dataClass: 'message log',
        count: 2,
        reason: HOLD_REASONS.logs,
        until: logsUntil(seeded.latest).toISOString(),
      },
    ];

    const response = await erase(A);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      part: 'comms',
      deleted: { preferences: 1, marketingConsent: 1, pushSubscriptions: 1, consentRecords: 1 },
      detached: { notifications: 2, threadMessages: 1 },
      held,
    });

    const db = h.service.db;
    // The rows stay, their variables are SQL null (not a JSON null).
    const cleared = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(eq(notifications.recipientUserId, A), isNull(notifications.payload)));
    expect(cleared.map((row) => row.id).sort()).toEqual([...seeded.notifications].sort());
    const [other] = await db
      .select({ payload: notifications.payload })
      .from(notifications)
      .where(eq(notifications.recipientUserId, B));
    expect(other?.payload).toEqual({ bookingLabel: 'b-visit' });

    const choices = await db.select({ userId: preferences.userId }).from(preferences);
    expect(choices.map((row) => row.userId)).toEqual([B]);
    const consents = await db.select({ userId: marketingConsents.userId }).from(marketingConsents);
    expect(consents.map((row) => row.userId)).toEqual([B]);
    const browsers = await db.select({ userId: pushSubscriptions.userId }).from(pushSubscriptions);
    expect(browsers.map((row) => row.userId)).toEqual([B]);

    const messages = await db
      .select({ authorRef: conversationMessages.authorRef, body: conversationMessages.body })
      .from(conversationMessages)
      .orderBy(asc(conversationMessages.createdAt), asc(conversationMessages.id));
    expect(messages).toEqual(
      expect.arrayContaining([
        { authorRef: A, body: '[erased]' },
        { authorRef: B, body: 'B wrote this' },
      ]),
    );
    expect(messages).toHaveLength(2);

    // The export afterwards shows what is kept.
    const after = (await exportOf(A)).json<PersonalDataExport>();
    expect(after.records.notifications).toHaveLength(2);
    expect(after.records.notifications?.every((row) => row.payload === null)).toBe(true);
    expect(after.records.threadMessages).toEqual([expect.objectContaining({ body: '[erased]' })]);
    expect(after.records.preferences).toEqual([]);
    expect(after.records.marketingConsent).toEqual([]);
    expect(after.records.pushSubscriptions).toEqual([]);
    expect(after.records.consentRecords).toEqual([]);
    // B's proof and the number's STOP stay.
    expect(
      (await db.select({ userId: consentRecords.userId }).from(consentRecords)).map(
        (row) => row.userId,
      ),
    ).toEqual(expect.arrayContaining([B, null]));

    // Audited with counts only.
    const audits = await db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'recipient.personal_data.erased'));
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorType: 'system',
      aggregateType: 'user',
      aggregateId: A,
      requestId: 'dsr_01',
    });
    const trail = JSON.stringify(audits[0]?.after);
    for (const absent of ['a-visit', 'a-measure', 'A wrote this', 'browser-a', KEYS_A.auth]) {
      expect(trail).not.toContain(absent);
    }
  });

  it('erases nothing more the second time and reports the same holds', async () => {
    await seed();
    const first = await erase(A);
    const again = await erase(A, 'svc-privacy', 'dsr_02');
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({
      part: 'comms',
      deleted: { preferences: 0, marketingConsent: 0, pushSubscriptions: 0, consentRecords: 0 },
      detached: { notifications: 0, threadMessages: 0 },
      held: first.json().held,
    });
    const [message] = await h.service.db
      .select({ body: conversationMessages.body })
      .from(conversationMessages)
      .where(eq(conversationMessages.authorRef, A));
    expect(message?.body).toBe('[erased]');
  });

  it('holds nothing for someone with no notifications', async () => {
    const response = await erase(A);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      part: 'comms',
      deleted: { preferences: 0, marketingConsent: 0, pushSubscriptions: 0, consentRecords: 0 },
      detached: { notifications: 0, threadMessages: 0 },
      held: [],
    });
  });
});

describe('permissions', () => {
  it('answers only services holding the permission', async () => {
    await seed();
    for (const call of [exportOf, blockersOf, erase]) {
      expect((await call(A, '')).statusCode).toBe(401);
      expect((await call(A, 'user-1')).statusCode).toBe(403);
      expect((await call(A, 'staff-admin')).statusCode).toBe(403);
      expect((await call(A, 'svc-identity')).statusCode).toBe(403);
    }
    expect((await exportOf(A, 'svc-export-only')).statusCode).toBe(200);
    expect((await blockersOf(A, 'svc-export-only')).statusCode).toBe(200);
    expect((await erase(A, 'svc-export-only')).statusCode).toBe(403);
    // Nothing was erased by the refused calls.
    const kept = await h.service.db
      .select({ userId: preferences.userId })
      .from(preferences)
      .where(eq(preferences.userId, A));
    expect(kept).toHaveLength(1);
  });

  it('takes user ids only', async () => {
    expect((await exportOf('not-a-user')).statusCode).toBe(400);
    expect((await erase('org_01M4T000000000000000000VND')).statusCode).toBe(400);
  });
});
