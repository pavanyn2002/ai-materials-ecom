// Consent on SMS and WhatsApp (docs/design/messaging-consent.md MC1–MC5; plan TC-05): each
// phone channel's opt-in and opt-out is recorded with its proof where it is made; marketing on SMS
// and WhatsApp goes only with a stored opt-in, Identity's general consent being one unless the
// setting asks for each channel's own; a STOP from a number stops offers to it on both channels
// (START lifts it), and a STOP inside a flow only ends the flow; the proof is never changed.
import { newId } from '@platform/kernel';
import { asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addressHash } from '../src/address';
import { buildApp } from '../src/app';
import { keywordOf, numberStopped, recordConsent } from '../src/consent';
import { consentRecords, preferences } from '../src/db/schema';
import { channelsOff, followMarketingConsent } from '../src/preferences';
import { mockMessagingProvider, type MockMessagingProvider } from '../src/providers';
import { shippedCommsSettings } from '../src/settings';
import { startHarness, USER_ID, type Harness } from './harness';

let h: Harness;
let provider: MockMessagingProvider;
let app: Awaited<ReturnType<typeof buildApp>>;

const DATA_KEY = Buffer.alloc(32, 7).toString('base64');
const PHONE = '+919900000001';

beforeAll(async () => {
  h = await startHarness();
  provider = mockMessagingProvider({ secret: 's'.repeat(32) });
  app = await buildApp({
    ...h.deps,
    channels: {
      ...h.channels,
      sms: provider.channel('sms'),
      whatsapp: provider.channel('whatsapp'),
    },
    messaging: { whatsapp: provider, sms: provider },
    dataKey: DATA_KEY,
  });
});
afterAll(async () => {
  await app?.close();
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  provider.reset();
});

const records = () =>
  h.service.db
    .select()
    .from(consentRecords)
    .orderBy(asc(consentRecords.occurredAt), asc(consentRecords.id));

/** Identity's marketing consent, as the consumer applies it. */
const identityConsent = (granted: boolean, settings = shippedCommsSettings) =>
  h.service.db.transaction((tx) =>
    followMarketingConsent(
      tx,
      {
        id: newId('evt'),
        type: 'identity.consent.recorded.v1',
        occurredAt: h.clock.now().toISOString(),
        producer: 'identity',
        data: { userId: USER_ID, purpose: 'marketing', granted },
      } as never,
      h.clock,
      settings,
    ),
  );

let seq = 0;
/** One message from the number, through the signed webhook. */
async function inbound(text: string, channel: 'sms' | 'whatsapp' = 'whatsapp') {
  const hook = provider.webhook([
    {
      kind: 'inbound',
      channel,
      providerMessageId: `msg.${(seq += 1)}`,
      from: PHONE,
      text,
      at: h.clock.now().toISOString(),
    },
  ]);
  const res = await app.inject({
    method: 'POST',
    url: '/v1/webhooks/messaging/mock',
    payload: hook.body,
    headers: hook.headers,
  });
  expect(res.statusCode).toBe(200);
}

describe('a keyword', () => {
  it('is a whole message, in any case and width, with a full stop at most', () => {
    const words = { stop: ['STOP', 'UNSUBSCRIBE'], start: ['START'] };
    for (const said of ['STOP', 'stop', ' Stop. ', 'ＳＴＯＰ', 'unsubscribe!']) {
      expect(keywordOf(said, words), said).toBe('stop');
    }
    expect(keywordOf('start', words)).toBe('start');
    for (const said of ['please stop calling', 'STOPPED', '', 'stop stop']) {
      expect(keywordOf(said, words), said).toBeNull();
    }
  });
});

describe('the preferences page', () => {
  it('records each phone channel’s change with the request and the words’ version', async () => {
    await identityConsent(true);
    const before = (await records()).length;
    const put = (category: string, channel: string, enabled: boolean) =>
      h.client('user-1').PUT('/v1/me/preferences', {
        body: { preferences: [{ category, channel, enabled }] } as never,
      });
    expect((await put('marketing', 'whatsapp', false)).response.status).toBe(204);
    expect((await put('marketing', 'whatsapp', false)).response.status).toBe(204); // no change
    expect((await put('lifecycle', 'sms', false)).response.status).toBe(204);
    expect((await put('marketing', 'email', false)).response.status).toBe(204); // not a phone
    const made = (await records()).slice(before);
    expect(made).toEqual([
      expect.objectContaining({
        userId: USER_ID,
        channel: 'whatsapp',
        category: 'marketing',
        action: 'opt_out',
        source: 'preferences',
        noticeVersion: 'channels-2026-11',
        evidence: { requestId: expect.any(String) },
      }),
      expect.objectContaining({ channel: 'sms', category: 'lifecycle', action: 'opt_out' }),
    ]);
  });
});

describe('marketing on a phone channel', () => {
  it('goes only with a stored opt-in, not on a preference row alone', async () => {
    // An opt-in from before TC-05: on, but no proof.
    await identityConsent(true);
    await h.service.db.execute(sql`delete from consent_records`);
    expect(await channelsOff(h.service.db, USER_ID, 'marketing')).toEqual(
      new Set(['sms', 'whatsapp']),
    );
    await recordConsent(h.service.db, h.clock, [
      {
        userId: USER_ID,
        channel: 'sms',
        category: 'marketing',
        action: 'opt_in',
        source: 'preferences',
        evidence: {},
      },
    ]);
    expect(await channelsOff(h.service.db, USER_ID, 'marketing')).toEqual(new Set(['whatsapp']));
    // Transactional messages need none.
    expect(await channelsOff(h.service.db, USER_ID, 'transactional')).toEqual(new Set());
  });

  it('shows an opt-in without proof as off, and switching it on records the proof', async () => {
    await identityConsent(true);
    await h.service.db.execute(sql`delete from consent_records`);
    const marketing = async () =>
      (await h.client('user-1').GET('/v1/me/preferences'))
        .data!.preferences.filter((p) => p.category === 'marketing')
        .map((p) => [p.channel, p.enabled]);
    expect(await marketing()).toEqual([
      ['email', true],
      ['sms', false],
      ['whatsapp', false],
      ['push', true],
    ]);
    const put = await h.client('user-1').PUT('/v1/me/preferences', {
      body: { preferences: [{ category: 'marketing', channel: 'sms', enabled: true }] } as never,
    });
    expect(put.response.status).toBe(204);
    expect((await records()).map((r) => [r.channel, r.action, r.source])).toEqual([
      ['sms', 'opt_in', 'preferences'],
    ]);
    expect(await channelsOff(h.service.db, USER_ID, 'marketing')).toEqual(new Set(['whatsapp']));
  });

  it('is turned on by Identity’s consent with its event as the proof, or waits for its own', async () => {
    await identityConsent(true);
    expect(await records()).toEqual([
      expect.objectContaining({ channel: 'sms', action: 'opt_in', source: 'identity_consent' }),
      expect.objectContaining({
        channel: 'whatsapp',
        action: 'opt_in',
        source: 'identity_consent',
      }),
    ]);
    expect(await channelsOff(h.service.db, USER_ID, 'marketing')).toEqual(new Set());

    await h.reset();
    const ownOptIn = { ...shippedCommsSettings, boolean: async () => true };
    await identityConsent(true, ownOptIn);
    expect(await records()).toEqual([]);
    const rows = await h.service.db
      .select({ channel: preferences.channel, enabled: preferences.enabled })
      .from(preferences)
      .where(eq(preferences.userId, USER_ID))
      .orderBy(asc(preferences.channel));
    expect(rows).toEqual([
      { channel: 'email', enabled: true },
      { channel: 'push', enabled: true },
    ]);
    expect(await channelsOff(h.service.db, USER_ID, 'marketing')).toEqual(
      new Set(['sms', 'whatsapp']),
    );
    // A withdrawal turns every channel off, recorded on each phone channel.
    await identityConsent(false, ownOptIn);
    expect((await records()).map((r) => [r.channel, r.action])).toEqual([
      ['sms', 'opt_out'],
      ['whatsapp', 'opt_out'],
    ]);
  });
});

describe('a STOP from a number', () => {
  const hash = () => addressHash(h.deps.hmacKey, 'phone', PHONE);

  it('stops offers to it on SMS and WhatsApp, and START lifts it', async () => {
    await inbound('STOP');
    expect(await numberStopped(h.service.db, hash(), 'sms')).toBe(true);
    expect(await numberStopped(h.service.db, hash(), 'whatsapp')).toBe(true);
    expect((await records()).map((r) => [r.channel, r.action, r.source, r.userId])).toEqual([
      ['sms', 'opt_out', 'keyword', null],
      ['whatsapp', 'opt_out', 'keyword', null],
    ]);
    expect((await records())[0]?.evidence).toMatchObject({ receivedOn: 'whatsapp' });

    h.clock.advance(60_000);
    await inbound('start', 'sms');
    expect(await numberStopped(h.service.db, hash(), 'sms')).toBe(false);
    expect(await numberStopped(h.service.db, hash(), 'whatsapp')).toBe(false);
  });

  it('is only a message when it says more', async () => {
    await inbound('please stop the work on Monday');
    expect(await records()).toEqual([]);
  });
});

describe('the proof', () => {
  it('is never changed', async () => {
    await inbound('STOP');
    await expect(
      h.service.db.execute(sql`update consent_records set action = 'opt_in'`),
    ).rejects.toThrow();
  });
});
