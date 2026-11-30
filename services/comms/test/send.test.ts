import { TemplateUnpublishedV1, TemplateVersionPublishedV1 } from '@platform/contracts';
import { brand } from '@brand/config';
import { newId } from '@platform/kernel';
import { consumeEvent } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { channelDeliveries, notifications } from '../src/db/schema';
import { handleTemplateEvent, recordProviderStatus, syncTemplates } from '../src/index';
import { followMarketingConsent } from '../src/preferences';
import { startHarness, USER_ID, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  await publish('otp.login', 1, OTP_CONTENT, OTP_SCHEMA);
  await publish('org.invite', 1, INVITE_CONTENT, INVITE_SCHEMA);
});

const OTP_SCHEMA = {
  type: 'object',
  required: ['code', 'brand'],
  properties: { code: { type: 'string', pattern: '^\\d{6}$' }, brand: { type: 'object' } },
};
const OTP_CONTENT = {
  category: 'security',
  channels: {
    sms: { body: '{{code}} is your {{brand.name}} code.' },
    whatsapp: { body: 'WhatsApp: {{code}} for {{brand.name}}' },
    email: { subject: '{{brand.name}} code', body: '<p>{{code}}</p>' },
  },
};
const INVITE_SCHEMA = {
  type: 'object',
  required: ['orgName', 'brand'],
  properties: { orgName: { type: 'string' }, brand: { type: 'object' } },
};
const INVITE_CONTENT = {
  category: 'transactional',
  channels: {
    sms: { body: 'Join {{orgName}} on {{brand.name}}' },
    email: { subject: 'Join {{orgName}}', body: '<p>Join <b>{{orgName}}</b></p>' },
  },
};

async function publish(key: string, version: number, content: object, variablesSchema: object) {
  const envelope = TemplateVersionPublishedV1.schema.parse({
    id: newId('evt'),
    type: 'templates.version.published.v1',
    occurredAt: h.clock.now().toISOString(),
    producer: 'core-api',
    data: {
      templateId: 'tpl_01M4T000000000000000000TPL',
      key,
      type: 'message',
      version,
      ownerKind: 'platform',
      ownerId: '',
      content,
      variablesSchema,
    },
  });
  await consumeEvent(h.service.db, {
    consumer: 'comms.templates',
    raw: envelope,
    handle: (event, tx) => handleTemplateEvent(tx, event, h.clock),
  });
}

const send = (body: Record<string, unknown>) =>
  h.client('svc-identity').POST('/internal/send', { body: body as never });

describe('direct send', () => {
  it('sends an OTP by SMS with brand variables and never stores the code', async () => {
    const res = await send({
      templateKey: 'otp.login',
      to: { kind: 'phone', value: '+919900000001' },
      variables: { code: '123456' },
    });
    expect(res.data).toMatchObject({ channel: 'sms', status: 'sent' });
    expect(h.channels.sms.sent).toEqual([
      expect.objectContaining({
        to: '+919900000001',
        body: `123456 is your ${brand.names.product} code.`,
      }),
    ]);
    const [row] = await h.service.db.select().from(notifications);
    expect(row).toMatchObject({
      category: 'security',
      templateKey: 'otp.login',
      payload: null,
      status: 'dispatched',
    });
    expect(JSON.stringify(row)).not.toContain('123456');
  });

  it('falls back to WhatsApp when SMS fails, recording both attempts', async () => {
    h.channels.sms.failNext();
    const res = await send({
      templateKey: 'otp.login',
      to: { kind: 'phone', value: '+919900000001' },
      variables: { code: '123456' },
    });
    expect(res.data).toMatchObject({ channel: 'whatsapp', status: 'sent' });
    const deliveries = await h.service.db.select().from(channelDeliveries);
    expect(deliveries.map((d) => [d.channel, d.status]).sort()).toEqual([
      ['sms', 'failed'],
      ['whatsapp', 'sent'],
    ]);
  });

  it('answers DELIVERY_FAILED (502) when every channel fails', async () => {
    h.channels.sms.failNext();
    h.channels.whatsapp.failNext();
    const res = await send({
      templateKey: 'otp.login',
      to: { kind: 'phone', value: '+919900000001' },
      variables: { code: '123456' },
    });
    expect(res.response.status).toBe(502);
    expect(res.error?.error.code).toBe('DELIVERY_FAILED');
    const [row] = await h.service.db.select().from(notifications);
    expect(row?.status).toBe('failed');
  });

  it('sends email with an escaped body and keeps non-OTP variables for 90 days', async () => {
    const res = await send({
      templateKey: 'org.invite',
      to: { kind: 'email', value: 'Priya@Example.in' },
      variables: { orgName: '<Sharma & Co>' },
    });
    expect(res.data).toMatchObject({ channel: 'email', status: 'sent' });
    expect(h.channels.email.sent[0]).toMatchObject({
      to: 'priya@example.in',
      subject: 'Join <Sharma & Co>',
      body: '<p>Join <b>&lt;Sharma &amp; Co&gt;</b></p>',
    });
    const [row] = await h.service.db.select().from(notifications);
    expect(row?.payload).toEqual({ orgName: '<Sharma & Co>' });
  });

  it('refuses unknown templates and variables that do not match', async () => {
    const missing = await send({
      templateKey: 'nope',
      to: { kind: 'phone', value: '+919900000001' },
      variables: {},
    });
    expect(missing.error?.error.code).toBe('TEMPLATE_NOT_FOUND');
    const bad = await send({
      templateKey: 'otp.login',
      to: { kind: 'phone', value: '+919900000001' },
      variables: { code: 'x' },
    });
    expect(bad.response.status).toBe(422);
    expect(bad.error?.error.code).toBe('VARIABLES_INVALID');
    const badPhone = await send({
      templateKey: 'otp.login',
      to: { kind: 'phone', value: '123' },
      variables: { code: '123456' },
    });
    expect(badPhone.error?.error.code).toBe('RECIPIENT_INVALID');
  });

  it('is idempotent on the dedupe key', async () => {
    const body = {
      templateKey: 'otp.login',
      to: { kind: 'phone', value: '+919900000001' },
      variables: { code: '123456' },
      dedupeKey: 'otp:otp_123',
    };
    const first = await send(body);
    const second = await send(body);
    expect(second.data?.notificationId).toBe(first.data?.notificationId);
    expect(h.channels.sms.sent).toHaveLength(1);
  });

  it('states the invitation life Identity pinned, with no values from core-api (R2-74)', async () => {
    await publish(
      'org.invite',
      2,
      {
        ...INVITE_CONTENT,
        channels: {
          ...INVITE_CONTENT.channels,
          sms: { body: 'Join {{orgName}}: {{settings.identity.invites.ttl_days}} days to accept' },
        },
      },
      INVITE_SCHEMA,
    );
    const body = {
      templateKey: 'org.invite',
      to: { kind: 'phone', value: '+919900000001' },
      variables: { orgName: 'Sharma', settings: { identity: { invites: { ttl_days: 14 } } } },
      dedupeKey: 'invite:mem_1',
    };
    const sent = await send(body);
    expect(sent.data, JSON.stringify(sent.error)).toMatchObject({ status: 'sent' });
    expect(h.channels.sms.sent.at(-1)?.body).toBe('Join Sharma: 14 days to accept');
    // Nothing pinned and nothing read: a new send is refused...
    const unpinned = { ...body, variables: { orgName: 'Sharma' } };
    const refused = await send({ ...unpinned, dedupeKey: 'invite:mem_2' });
    expect(refused.error?.error.code).toBe('SETTINGS_UNAVAILABLE');
    // ...but a repeat reports the first outcome before the settings are looked at.
    const replay = await send(unpinned);
    expect(replay.data?.notificationId).toBe(sent.data?.notificationId);
    expect(h.channels.sms.sent).toHaveLength(1);
  });

  it('respects suppression, except hard-bounce-only for security email', async () => {
    await recordProviderStatus(h.service.db, h.deps, h.clock, {
      channel: 'sms',
      address: '+919900000001',
      status: 'complaint',
      source: 'test',
    });
    const blocked = await send({
      templateKey: 'org.invite',
      to: { kind: 'phone', value: '+919900000001' },
      variables: { orgName: 'X' },
    });
    expect(blocked.error?.error.code).toBe('RECIPIENT_SUPPRESSED');

    await recordProviderStatus(h.service.db, h.deps, h.clock, {
      channel: 'email',
      address: 'priya@example.in',
      status: 'complaint',
      source: 'test',
    });
    const security = await send({
      templateKey: 'otp.login',
      to: { kind: 'email', value: 'priya@example.in' },
      variables: { code: '123456' },
    });
    expect(security.data?.status).toBe('sent');

    await recordProviderStatus(h.service.db, h.deps, h.clock, {
      channel: 'email',
      address: 'priya@example.in',
      status: 'hard_bounce',
      source: 'test',
    });
    h.clock.advance(1_000);
    const bounced = await send({
      templateKey: 'otp.login',
      to: { kind: 'email', value: 'priya@example.in' },
      variables: { code: '654321' },
    });
    expect(bounced.error?.error.code).toBe('RECIPIENT_SUPPRESSED');
  });

  it('opens a circuit after five SMS failures and skips SMS for a minute', async () => {
    for (let i = 0; i < 5; i += 1) {
      h.channels.sms.failNext();
      await send({
        templateKey: 'otp.login',
        to: { kind: 'phone', value: `+91990000010${i}` },
        variables: { code: '123456' },
      });
    }
    const callsBefore = h.channels.sms.calls;
    const skipped = await send({
      templateKey: 'otp.login',
      to: { kind: 'phone', value: '+919900000199' },
      variables: { code: '123456' },
    });
    expect(skipped.data?.channel).toBe('whatsapp');
    expect(h.channels.sms.calls).toBe(callsBefore);

    h.clock.advance(61_000);
    const recovered = await send({
      templateKey: 'otp.login',
      to: { kind: 'phone', value: '+919900000198' },
      variables: { code: '123456' },
    });
    expect(recovered.data?.channel).toBe('sms');
  });

  it('is for services with comms:send:direct only', async () => {
    const res = await h.client('user-1').POST('/internal/send', {
      body: {
        templateKey: 'otp.login',
        to: { kind: 'phone', value: '+919900000001' },
        variables: { code: '123456' },
      },
    });
    expect(res.response.status).toBe(403);
  });
});

describe('template read model', () => {
  it('uses the newest published version and stops on unpublish', async () => {
    await publish(
      'otp.login',
      2,
      { ...OTP_CONTENT, channels: { sms: { body: 'v2 {{code}}' } } },
      OTP_SCHEMA,
    );
    await send({
      templateKey: 'otp.login',
      to: { kind: 'phone', value: '+919900000001' },
      variables: { code: '111111' },
    });
    expect(h.channels.sms.sent.at(-1)?.body).toBe('v2 111111');

    const envelope = TemplateUnpublishedV1.schema.parse({
      id: newId('evt'),
      type: 'templates.template.unpublished.v1',
      occurredAt: h.clock.now().toISOString(),
      producer: 'core-api',
      data: {
        templateId: 'tpl_01M4T000000000000000000TPL',
        key: 'otp.login',
        ownerKind: 'platform',
        ownerId: '',
      },
    });
    await consumeEvent(h.service.db, {
      consumer: 'comms.templates',
      raw: envelope,
      handle: (event, tx) => handleTemplateEvent(tx, event, h.clock),
    });
    h.clock.advance(31_000);
    const res = await send({
      templateKey: 'otp.login',
      to: { kind: 'phone', value: '+919900000001' },
      variables: { code: '111111' },
    });
    expect(res.error?.error.code).toBe('TEMPLATE_NOT_FOUND');
  });

  it('ignores templates owned by organisations and non-message types', async () => {
    const before = h.channels.sms.sent.length;
    const envelope = TemplateVersionPublishedV1.schema.parse({
      id: newId('evt'),
      type: 'templates.version.published.v1',
      occurredAt: h.clock.now().toISOString(),
      producer: 'core-api',
      data: {
        templateId: 'tpl_01M4T00000000000000000ORGT',
        key: 'otp.login',
        type: 'quote',
        version: 9,
        ownerKind: 'org',
        ownerId: 'org_1',
        content: {},
        variablesSchema: {},
      },
    });
    await consumeEvent(h.service.db, {
      consumer: 'comms.templates',
      raw: envelope,
      handle: (event, tx) => handleTemplateEvent(tx, event, h.clock),
    });
    await send({
      templateKey: 'otp.login',
      to: { kind: 'phone', value: '+919900000001' },
      variables: { code: '111111' },
    });
    expect(h.channels.sms.sent.length).toBe(before + 1);
    expect(h.channels.sms.sent.at(-1)?.body).toBe(`111111 is your ${brand.names.product} code.`);
  });

  it('bootstraps from the Templates feed', async () => {
    await h.reset();
    const loaded = await syncTemplates(h.service.db, h.clock, async () => [
      {
        id: 'tpl_1',
        key: 'otp.login',
        type: 'message',
        version: 3,
        content: OTP_CONTENT,
        variablesSchema: OTP_SCHEMA,
      },
    ]);
    expect(loaded).toBe(1);
    const res = await send({
      templateKey: 'otp.login',
      to: { kind: 'phone', value: '+919900000001' },
      variables: { code: '222222' },
    });
    expect(res.data?.status).toBe('sent');
  });
});

describe('preferences', () => {
  it('starts with sensible defaults and stores changes', async () => {
    const initial = await h.client('user-1').GET('/v1/me/preferences');
    const marketingEmail = initial.data?.preferences.find(
      (p) => p.category === 'marketing' && p.channel === 'email',
    );
    expect(marketingEmail?.enabled).toBe(false);

    await h.client('user-1').PUT('/v1/me/preferences', {
      body: { preferences: [{ category: 'lifecycle', channel: 'email', enabled: false }] },
    });
    const after = await h.client('user-1').GET('/v1/me/preferences');
    expect(
      after.data?.preferences.find((p) => p.category === 'lifecycle' && p.channel === 'email')
        ?.enabled,
    ).toBe(false);
  });

  it('never lets security messages be switched off or transactional ones go silent', async () => {
    const put = (category: string, channel: string) =>
      h.client('user-1').PUT('/v1/me/preferences', {
        body: { preferences: [{ category, channel, enabled: false }] } as never,
      });
    expect((await put('security', 'sms')).error?.error.code).toBe('CATEGORY_LOCKED');
    for (const channel of ['email', 'sms', 'whatsapp']) await put('transactional', channel);
    expect((await put('transactional', 'push')).error?.error.code).toBe('CHANNEL_REQUIRED');
  });

  it('follows the marketing consent Identity records, on every channel (compliance.md K5)', async () => {
    const consent = (granted: boolean) =>
      consumeEvent(h.service.db, {
        consumer: 'comms',
        raw: {
          id: newId('evt'),
          type: 'identity.consent.recorded.v1',
          occurredAt: h.clock.now().toISOString(),
          producer: 'identity',
          data: { userId: USER_ID, purpose: 'marketing', granted },
        },
        handle: (event, tx) => followMarketingConsent(tx, event, h.clock),
      });
    const marketing = async () =>
      (await h.client('user-1').GET('/v1/me/preferences'))
        .data!.preferences.filter((p) => p.category === 'marketing')
        .map((p) => p.enabled);

    await consent(true);
    expect(await marketing()).toEqual([true, true, true, true]);
    await consent(false);
    expect(await marketing()).toEqual([false, false, false, false]);
  });
});

describe('admin view', () => {
  it('shows a notification and its deliveries without the message', async () => {
    const res = await send({
      templateKey: 'org.invite',
      to: { kind: 'phone', value: '+919900000001' },
      variables: { orgName: 'X' },
    });
    const view = await h.client('staff-support').GET('/admin/notifications/{notificationId}', {
      params: { path: { notificationId: res.data?.notificationId as string } },
    });
    expect(view.data).toMatchObject({ templateKey: 'org.invite', status: 'dispatched' });
    expect(view.data?.deliveries).toEqual([
      expect.objectContaining({ channel: 'sms', status: 'sent' }),
    ]);
    expect(JSON.stringify(view.data)).not.toContain('Join X');
    expect(
      (
        await h.client('user-1').GET('/admin/notifications/{notificationId}', {
          params: { path: { notificationId: res.data?.notificationId as string } },
        })
      ).response.status,
    ).toBe(403);
  });

  it('records delivery receipts from providers', async () => {
    const res = await send({
      templateKey: 'org.invite',
      to: { kind: 'phone', value: '+919900000001' },
      variables: { orgName: 'X' },
    });
    const [delivery] = await h.service.db
      .select()
      .from(channelDeliveries)
      .where(eq(channelDeliveries.notificationId, res.data?.notificationId as string));
    await recordProviderStatus(h.service.db, h.deps, h.clock, {
      channel: 'sms',
      address: '+919900000001',
      status: 'delivered',
      providerMessageId: delivery?.providerMessageId as string,
      source: 'test',
    });
    const [updated] = await h.service.db.select().from(channelDeliveries);
    expect(updated?.status).toBe('delivered');
    expect(USER_ID).toMatch(/^usr_/);
  });
});
