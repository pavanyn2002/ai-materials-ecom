// SMS and WhatsApp through a provider that takes only registered templates (docs/design/
// messaging.md M1–M3): submission and approval, sending with the provider's ref and parameters,
// email-only until approved, signed receipts, and direct sends.
import { brand } from '@brand/config';
import { BookingConfirmedV1, TemplateVersionPublishedV1 } from '@platform/contracts';
import { createCommsClient } from '@platform/contracts/clients/comms';
import { newId } from '@platform/kernel';
import { consumeEvent } from '@platform/outbox';
import { injectFetch } from '@platform/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { channelDeliveries, outboxEvents, providerTemplates } from '../src/db/schema';
import { createDispatcher, type Dispatcher } from '../src/dispatch';
import { createNotifier, type Notifier } from '../src/notify';
import { mockMessagingProvider, type MockMessagingProvider } from '../src/providers';
import { createRegistrations, type Registrations } from '../src/registrations';
import { startHarness, USER_ID, type Harness } from './harness';

let h: Harness;
let provider: MockMessagingProvider;
let app: Awaited<ReturnType<typeof buildApp>>;
let notifier: Notifier;
let dispatcher: Dispatcher;
let registrations: Registrations;
const DOMAINS = {
  web: 'https://brand.example',
  pro: 'https://pro.brand.example',
  seller: 'https://seller.brand.example',
  ops: 'https://ops.brand.example',
};

beforeAll(async () => {
  h = await startHarness();
  provider = mockMessagingProvider({ secret: 's'.repeat(32) });
  const channels = {
    email: h.channels.email,
    sms: provider.channel('sms'),
    whatsapp: provider.channel('whatsapp'),
  };
  const messaging = { sms: provider, whatsapp: provider };
  app = await buildApp({
    ...h.deps,
    channels,
    messaging,
    dataKey: Buffer.alloc(32, 7).toString('base64'),
  });
  const registered = { sms: 'mock', whatsapp: 'mock' };
  notifier = createNotifier({
    clock: h.clock,
    brandName: brand.names.product,
    resolver: h.resolver,
    channels: ['email', 'sms', 'whatsapp'],
    domains: DOMAINS,
    registered,
  });
  dispatcher = createDispatcher({
    db: h.service.db,
    clock: h.clock,
    hmacKey: h.deps.hmacKey,
    brandName: brand.names.product,
    channels,
    breaker: h.deps.breaker!,
    resolver: h.resolver,
  });
  registrations = createRegistrations({ db: h.service.db, clock: h.clock, providers: messaging });
});
afterAll(async () => {
  await app?.close();
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  provider.reset();
  await publish('booking.confirmed', BOOKING);
  h.people.set(USER_ID, [
    { ref: USER_ID, userId: USER_ID, email: 'priya@example.com', phone: '+919900000001' },
  ]);
});

const client = (token?: string) =>
  createCommsClient({
    baseUrl: 'http://comms.test',
    fetch: injectFetch(app),
    getToken: () => token,
  });

const PHONE = 'Your {{bookingLabel}} is booked for {{datetime startsAt}}. Details: {{link}}';
const BOOKING = {
  content: {
    category: 'transactional',
    channels: {
      sms: { body: PHONE },
      whatsapp: { body: PHONE },
      email: {
        subject: 'Booking confirmed',
        body: '<p>Booked.{{#if joinUrl}} Join: {{joinUrl}}{{/if}}</p>',
      },
    },
  },
  variablesSchema: {
    type: 'object',
    required: ['brand', 'bookingLabel', 'startsAt', 'link'],
    properties: {
      brand: { type: 'object' },
      bookingLabel: { type: 'string' },
      startsAt: { type: 'string' },
      joinUrl: { type: ['string', 'null'] },
      link: { type: 'string' },
    },
  },
};

async function publish(key: string, template: object, version = 1) {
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
      ...template,
    },
  });
  const { handleTemplateEvent } = await import('../src/read-model');
  await consumeEvent(h.service.db, {
    consumer: 'comms.templates',
    raw: envelope,
    handle: (event, tx) => handleTemplateEvent(tx, event, h.clock),
  });
}

const bookingEvent = () =>
  BookingConfirmedV1.schema.parse({
    id: newId('evt'),
    type: BookingConfirmedV1.type,
    occurredAt: h.clock.now().toISOString(),
    producer: 'core-api',
    data: {
      bookingId: 'bkg_01M4T000000000000000000001',
      type: 'consult',
      subjectRef: USER_ID,
      vendorRef: null,
      startsAt: '2026-10-15T04:30:00.000Z',
      endsAt: '2026-10-15T05:00:00.000Z',
      joinUrl: 'https://brand.example/consult/bkg_01M4T000000000000000000001',
    },
  });

async function notify() {
  await consumeEvent(h.service.db, {
    consumer: 'comms',
    raw: bookingEvent(),
    handle: (event, tx) => notifier.handle(tx, event).then(() => undefined),
  });
  await dispatcher.dispatchDue();
  return h.service.db.select().from(channelDeliveries);
}

const submit = (channel: 'sms' | 'whatsapp', key = 'booking.confirmed', token = 'staff-admin') =>
  client(token).POST('/admin/provider-templates', { body: { templateKey: key, channel } });

const webhook = (body: string, headers: Record<string, string>) =>
  app.inject({ method: 'POST', url: '/v1/webhooks/messaging/mock', payload: body, headers });

describe('template registration (M2, §3)', () => {
  it('submits the current version with numbered placeholders, and follows the decision', async () => {
    expect((await submit('whatsapp', 'booking.confirmed', 'staff-support')).response.status).toBe(
      403,
    );
    const submitted = await submit('whatsapp');
    expect(submitted.response.status, JSON.stringify(submitted.error)).toBe(201);
    expect(submitted.data).toMatchObject({
      status: 'submitted',
      templateVersion: 1,
      body: 'Your {{1}} is booked for {{2}}. Details: {{3}}',
    });
    expect((await submit('sms')).data?.body).toBe(
      'Your {#var#} is booked for {#var#}. Details: {#var#}',
    );
    expect((await submit('whatsapp')).error?.error.code).toBe('ALREADY_SUBMITTED');
    expect(await registrations.refresh()).toBe(2);
    expect(await registrations.refresh()).toBe(0);
    const listed = await client('staff-support').GET('/admin/provider-templates');
    expect(listed.data?.registrations.map((r) => [r.channel, r.status]).sort()).toEqual([
      ['sms', 'approved'],
      ['whatsapp', 'approved'],
    ]);
  });

  it('refuses templates with logic, missing channels and unknown templates; records rejections', async () => {
    await publish('logic', {
      ...BOOKING,
      content: { category: 'transactional', channels: { whatsapp: { body: '{{#if a}}x{{/if}}' } } },
    });
    expect((await submit('whatsapp', 'logic')).error?.error.code).toBe('TEMPLATE_NOT_SUBMITTABLE');
    expect((await submit('sms', 'logic')).error?.error.code).toBe('CHANNEL_MISSING');
    expect((await submit('sms', 'nothing.here')).error?.error.code).toBe('TEMPLATE_NOT_FOUND');
    await publish('rejected', {
      ...BOOKING,
      content: {
        category: 'transactional',
        channels: { sms: { body: 'REJECT {{bookingLabel}}' } },
      },
    });
    await submit('sms', 'rejected');
    await registrations.refresh();
    const [row] = await h.service.db
      .select()
      .from(providerTemplates)
      .where(eq(providerTemplates.templateKey, 'rejected'));
    expect(row).toMatchObject({ status: 'rejected', reason: 'The provider rejected this text.' });
  });
});

describe('sending (M1)', () => {
  it('goes by email only until a phone template is approved', async () => {
    const deliveries = await notify();
    expect(deliveries.map((d) => [d.channel, d.status]).sort()).toEqual([['email', 'sent']]);
    expect(provider.sent).toEqual([]);
  });

  it('sends a templated WhatsApp message with the provider ref and its parameters', async () => {
    await submit('whatsapp');
    await registrations.refresh();
    const deliveries = await notify();
    expect(deliveries.map((d) => [d.channel, d.status]).sort()).toEqual([
      ['email', 'sent'],
      ['whatsapp', 'sent'],
    ]);
    const [sent] = provider.sent;
    expect(sent).toMatchObject({
      channel: 'whatsapp',
      to: '+919900000001',
      providerTemplateRef: 'mock-tpl-1',
      parameters: [
        'video consultation',
        '15 Oct 2026, 10:00 am',
        'https://brand.example/account/bookings/bkg_01M4T000000000000000000001',
      ],
    });

    // Signed receipts move the delivery forward, never back (M3).
    const whatsapp = deliveries.find((d) => d.channel === 'whatsapp')!;
    const receipt = (status: 'delivered' | 'read' | 'failed') =>
      provider.webhook([
        { kind: 'status', channel: 'whatsapp', providerMessageId: sent!.providerMessageId, status },
      ]);
    const read = receipt('read');
    expect((await webhook(read.body, read.headers)).json()).toEqual({ received: true, applied: 1 });
    const late = receipt('delivered');
    expect((await webhook(late.body, late.headers)).json()).toEqual({ received: true, applied: 0 });
    const [row] = await h.service.db
      .select()
      .from(channelDeliveries)
      .where(eq(channelDeliveries.id, whatsapp.id));
    expect(row?.status).toBe('read');
  });

  it('prefers SMS when both are approved, and skips a delivery whose template lost approval', async () => {
    await submit('sms');
    await submit('whatsapp');
    await registrations.refresh();
    const deliveries = await notify();
    expect(deliveries.map((d) => d.channel).sort()).toEqual(['email', 'sms']);
    expect(provider.sent[0]).toMatchObject({ channel: 'sms', providerTemplateRef: 'mock-tpl-1' });

    // A new version is unregistered: the notifier leaves the phone out until it is approved.
    await publish('booking.confirmed', BOOKING, 2);
    const next = await notify();
    expect(next.map((d) => d.channel).sort()).toEqual(['email', 'email', 'sms']);
  });

  it('ranks the phone channels as the settings register says (configuration.md S3)', async () => {
    await submit('sms');
    await submit('whatsapp');
    await registrations.refresh();
    const before = notifier;
    notifier = createNotifier({
      clock: h.clock,
      brandName: brand.names.product,
      resolver: h.resolver,
      channels: ['email', 'sms', 'whatsapp'],
      domains: DOMAINS,
      registered: { sms: 'mock', whatsapp: 'mock' },
      settings: {
        number: async () => 0,
        confirmedNumber: async () => null,
        list: async <T>() => ['whatsapp', 'sms'] as T[],
      },
    });
    try {
      const deliveries = await notify();
      expect(deliveries.map((d) => d.channel).sort()).toEqual(['email', 'whatsapp']);
    } finally {
      notifier = before;
    }
  });

  it('marks a queued phone delivery suppressed if its approval is gone when it is sent', async () => {
    await submit('whatsapp');
    await registrations.refresh();
    await consumeEvent(h.service.db, {
      consumer: 'comms',
      raw: bookingEvent(),
      handle: (event, tx) => notifier.handle(tx, event).then(() => undefined),
    });
    await h.service.db.update(providerTemplates).set({ status: 'rejected' });
    await dispatcher.dispatchDue();
    const [whatsapp] = await h.service.db
      .select()
      .from(channelDeliveries)
      .where(eq(channelDeliveries.channel, 'whatsapp'));
    expect(whatsapp).toMatchObject({
      status: 'suppressed',
      lastErrorCode: 'TEMPLATE_NOT_APPROVED',
    });
  });
});

describe('the webhook (M3)', () => {
  it('acts only on signed bodies from a known provider, and applies template decisions', async () => {
    const forged = provider.webhook([]);
    const bad = await webhook(forged.body, { ...forged.headers, 'x-mock-signature': '00' });
    expect(bad.statusCode).toBe(401);
    const unknown = await app.inject({
      method: 'POST',
      url: '/v1/webhooks/messaging/acme',
      payload: forged.body,
      headers: forged.headers,
    });
    expect(unknown.statusCode).toBe(404);
    const junk = 'not json';
    const signedJunk = provider.webhook([]);
    const junkResponse = await webhook(junk, {
      ...signedJunk.headers,
      'x-mock-signature': (await import('node:crypto'))
        .createHmac('sha256', 's'.repeat(32))
        .update(junk)
        .digest('hex'),
    });
    expect(junkResponse.statusCode).toBe(400);

    const submitted = await submit('whatsapp');
    const decision = provider.webhook([
      { kind: 'template', providerRef: submitted.data!.providerRef, status: 'approved' },
    ]);
    expect((await webhook(decision.body, decision.headers)).json()).toEqual({
      received: true,
      applied: 1,
    });
    expect((await webhook(decision.body, decision.headers)).json()).toEqual({
      received: true,
      applied: 0,
    });
  });
});

describe('direct sends (OTP)', () => {
  it('skip an unregistered phone channel, and use the registration once approved', async () => {
    await publish('otp.login', {
      content: {
        category: 'security',
        channels: { sms: { body: '{{code}} is your code.' } },
      },
      variablesSchema: {
        type: 'object',
        required: ['brand', 'code'],
        properties: { brand: { type: 'object' }, code: { type: 'string' } },
      },
    });
    const send = () =>
      client('svc-identity').POST('/internal/send', {
        body: {
          templateKey: 'otp.login',
          to: { kind: 'phone', value: '+919900000002' },
          variables: { code: '123456' },
        },
      });
    expect((await send()).error?.error.code).toBe('DELIVERY_FAILED');
    await submit('sms', 'otp.login');
    await registrations.refresh();
    const sent = await send();
    expect(sent.data).toMatchObject({ channel: 'sms', status: 'sent' });
    expect(provider.sent.at(-1)).toMatchObject({
      providerTemplateRef: 'mock-tpl-1',
      parameters: ['123456'],
    });
  });
});

describe('the inbox (M3–M5), the plan’s verify', () => {
  const inbound = (
    from: string,
    text: string,
    providerMessageId: string,
    channel: 'sms' | 'whatsapp' = 'whatsapp',
  ) =>
    provider.webhook([
      { kind: 'inbound', channel, providerMessageId, from, text, at: h.clock.now().toISOString() },
    ]);
  const post = async (hook: { body: string; headers: Record<string, string> }) =>
    (await webhook(hook.body, hook.headers)).json() as { applied: number };
  const inboxClient = () => client('staff-support');

  it('delivers a templated WhatsApp message, and the reply lands in that number’s thread', async () => {
    await submit('whatsapp');
    await registrations.refresh();
    await notify();
    expect(provider.sent.map((m) => m.channel)).toEqual(['whatsapp']);

    // The customer answers from the same number, written the local way.
    expect(await post(inbound('09900000001', 'Can we move it to Friday?', 'wamid.1'))).toEqual({
      received: true,
      applied: 1,
    });
    expect(await post(inbound('+91 99000 00001', 'Can we move it to Friday?', 'wamid.1'))).toEqual({
      received: true,
      applied: 0,
    });
    expect(await post(inbound('+91 99000 00001', 'Afternoon is best.', 'wamid.2'))).toMatchObject({
      applied: 1,
    });

    const list = await inboxClient().GET('/admin/conversations', {
      params: { query: { status: 'open' } },
    });
    expect(list.data?.conversations).toHaveLength(1);
    const id = list.data!.conversations[0]!.id;
    const thread = await inboxClient().GET('/admin/conversations/{id}', {
      params: { path: { id } },
    });
    expect(thread.data).toMatchObject({
      phone: '+91 ••••• •0001',
      replyOpen: true,
      messages: [
        { direction: 'in', body: 'Can we move it to Friday?', status: 'received' },
        { direction: 'in', body: 'Afternoon is best.' },
      ],
    });
    const events = await h.service.db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.type, 'comms.conversation.message_received.v1'));
    expect(
      events.map((e) => (e.envelope as { data: { conversationId: string } }).data.conversationId),
    ).toEqual([id, id]);

    // Staff answer inside the window; the provider's receipt reaches the reply.
    const reply = await inboxClient().POST('/admin/conversations/{id}/replies', {
      params: { path: { id } },
      body: { text: 'Friday at 3 pm works. See you then.' },
    });
    expect(reply.data).toMatchObject({
      direction: 'out',
      status: 'sent',
      sentBy: 'usr_01M4T000000000000000SUPPRT',
    });
    const session = provider.sent.at(-1)!;
    expect(session).toMatchObject({
      channel: 'session',
      to: '+919900000001',
      body: 'Friday at 3 pm works. See you then.',
    });
    const read = provider.webhook([
      {
        kind: 'status',
        channel: 'whatsapp',
        providerMessageId: session.providerMessageId,
        status: 'read',
      },
    ]);
    expect(await post(read)).toMatchObject({ applied: 1 });
    expect(await post(read)).toMatchObject({ applied: 0 });

    // A day later the window has closed: a template message is needed instead.
    h.clock.advance(24 * 60 * 60_000);
    const late = await inboxClient().POST('/admin/conversations/{id}/replies', {
      params: { path: { id } },
      body: { text: 'Hello again' },
    });
    expect(late.error?.error.code).toBe('WINDOW_CLOSED');
  });

  it('keeps SMS threads separate and read-only, and lets staff close and assign threads', async () => {
    await post(inbound('+919900000009', 'STOP', 'sms.1', 'sms'));
    const [thread] = (await inboxClient().GET('/admin/conversations', { params: { query: {} } }))
      .data!.conversations;
    expect(thread).toMatchObject({ channel: 'sms', status: 'open' });
    const reply = await inboxClient().POST('/admin/conversations/{id}/replies', {
      params: { path: { id: thread!.id } },
      body: { text: 'Noted.' },
    });
    expect(reply.error?.error.code).toBe('CHANNEL_NOT_REPLYABLE');
    const assigned = await inboxClient().POST('/admin/conversations/{id}/assign', {
      params: { path: { id: thread!.id } },
      body: { assignee: 'usr_01M4T0000000000000000ASGN1' },
    });
    expect(assigned.data?.assignedTo, JSON.stringify(assigned.error)).toBe(
      'usr_01M4T0000000000000000ASGN1',
    );
    const closed = await inboxClient().POST('/admin/conversations/{id}/status', {
      params: { path: { id: thread!.id } },
      body: { status: 'closed' },
    });
    expect(closed.data?.status).toBe('closed');
    // A new message reopens it.
    await post(inbound('+919900000009', 'START', 'sms.2', 'sms'));
    const reopened = await inboxClient().GET('/admin/conversations', {
      params: { query: { status: 'open' } },
    });
    expect(reopened.data?.conversations.map((c) => c.id)).toEqual([thread!.id]);
    expect(await post(inbound('not a phone', 'x', 'sms.3', 'sms'))).toMatchObject({ applied: 0 });
    expect(
      (await client('user-1').GET('/admin/conversations', { params: { query: {} } })).response
        .status,
    ).toBe(403);
    const missing = await inboxClient().GET('/admin/conversations/{id}', {
      params: { path: { id: 'cnv_01M4T000000000000000000000' } },
    });
    expect(missing.response.status).toBe(404);
  });

  it('lets the CRM read a thread’s number, and announces staff replies (crm.md §4)', async () => {
    await post(inbound('+919900000001', 'Hi', 'wamid.20'));
    const [thread] = (await inboxClient().GET('/admin/conversations', { params: { query: {} } }))
      .data!.conversations;
    const lookup = (token: string) =>
      client(token).GET('/internal/conversations/{id}', { params: { path: { id: thread!.id } } });
    expect((await lookup('staff-support')).response.status).toBe(403);
    expect((await lookup('svc-core-api')).data).toMatchObject({
      channel: 'whatsapp',
      phone: '+919900000001',
      latestInbound: { body: 'Hi' },
    });
    const reply = await inboxClient().POST('/admin/conversations/{id}/replies', {
      params: { path: { id: thread!.id } },
      body: { text: 'Hello!' },
    });
    const replied = await h.service.db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.type, 'comms.conversation.replied.v1'));
    expect(replied.map((e) => (e.envelope as { data: unknown }).data)).toEqual([
      {
        conversationId: thread!.id,
        messageId: reply.data!.id,
        staffId: 'usr_01M4T000000000000000SUPPRT',
      },
    ]);
  });

  it('records no reply when WhatsApp is down', async () => {
    await post(inbound('+919900000001', 'Hello?', 'wamid.9'));
    const [thread] = (await inboxClient().GET('/admin/conversations', { params: { query: {} } }))
      .data!.conversations;
    provider.state.down = true;
    const reply = await inboxClient().POST('/admin/conversations/{id}/replies', {
      params: { path: { id: thread!.id } },
      body: { text: 'Hi' },
    });
    expect(reply.error?.error.code).toBe('PROVIDER_UNAVAILABLE');
    const detail = await inboxClient().GET('/admin/conversations/{id}', {
      params: { path: { id: thread!.id } },
    });
    expect(detail.data?.messages).toHaveLength(1);
  });
});

describe('project threads (docs/design/project-home.md H5)', () => {
  const PROJECT = 'prj_01M4T000000000000000000PRJ';
  const VENDOR = 'org_01M4T000000000000000000VND';
  const CUSTOMER = 'usr_01M4T000000000000000000CST';
  const participants = { customerId: CUSTOMER, vendorOrgId: VENDOR };
  const asCoreApi = () => client('svc-core-api');
  const post = (
    body: string,
    clientId: string,
    author = { kind: 'customer' as const, ref: CUSTOMER },
  ) =>
    asCoreApi().POST('/internal/project-threads/{projectId}/messages', {
      params: { path: { projectId: PROJECT } },
      body: { participants, author, body, clientId },
    });
  const posted = async () =>
    (
      await h.service.db
        .select()
        .from(outboxEvents)
        .where(eq(outboxEvents.type, 'comms.thread.message_posted.v1'))
    ).map((e) => (e.envelope as { data: Record<string, unknown> }).data);

  it('keeps each message once and tells the participants who did not write it', async () => {
    const first = await post(
      'Can the work start on Monday?',
      '00000000-0000-4000-8000-000000000201',
    );
    expect(first.response.status, JSON.stringify(first.error)).toBe(201);
    const again = await post(
      'Can the work start on Monday?',
      '00000000-0000-4000-8000-000000000201',
    );
    expect(again.response.status).toBe(200);
    expect(again.data?.id).toBe(first.data?.id);
    const clash = await post('Something else', '00000000-0000-4000-8000-000000000201');
    expect(clash.error?.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(await posted()).toEqual([
      {
        conversationId: first.data!.conversationId,
        messageId: first.data!.id,
        projectId: PROJECT,
        authorKind: 'customer',
        notifyCustomerId: null,
        notifyVendorOrgId: VENDOR,
      },
    ]);

    // Staff answer from the inbox: no number, no reply window, both participants hear of it.
    const inbox = client('staff-support');
    const thread = await inbox.GET('/admin/conversations/{id}', {
      params: { path: { id: first.data!.conversationId } },
    });
    expect(thread.data).toMatchObject({
      conversation: { channel: 'in_app', contextRef: `project:${PROJECT}` },
      phone: null,
      replyOpen: true,
      messages: [{ authorKind: 'customer', body: 'Can the work start on Monday?' }],
    });
    const reply = await inbox.POST('/admin/conversations/{id}/replies', {
      params: { path: { id: first.data!.conversationId } },
      body: { text: 'We have asked the contractor and will confirm today.' },
    });
    expect(reply.data).toMatchObject({ authorKind: 'staff', direction: 'out' });
    expect((await posted()).at(-1)).toMatchObject({
      authorKind: 'staff',
      notifyCustomerId: CUSTOMER,
      notifyVendorOrgId: VENDOR,
    });
    expect(provider.sent).toEqual([]);

    const read = await asCoreApi().GET('/internal/project-threads/{projectId}/messages', {
      params: { path: { projectId: PROJECT }, query: {} },
    });
    expect(read.data?.messages.map((m) => m.authorKind)).toEqual(['customer', 'staff']);
  });

  it('notifies through the routed template, and refuses a vendor before the contract', async () => {
    await publish('project.message', {
      content: {
        category: 'transactional',
        channels: { email: { subject: 'New message', body: '<p><a href="{{link}}">Open</a></p>' } },
      },
      variablesSchema: { type: 'object' },
    });
    h.people.set(VENDOR, [
      {
        ref: VENDOR,
        userId: 'usr_01M4T000000000000000000VEN',
        email: 'vendor@example.com',
        phone: null,
      },
    ]);
    // Delivery looks the member up again by user id.
    h.people.set('usr_01M4T000000000000000000VEN', h.people.get(VENDOR)!);
    const sent = await post('Hello', '00000000-0000-4000-8000-000000000202', {
      kind: 'customer',
      ref: CUSTOMER,
    });
    expect(sent.response.status).toBe(201);
    const [event] = await h.service.db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.type, 'comms.thread.message_posted.v1'));
    await consumeEvent(h.service.db, {
      consumer: 'comms',
      raw: event!.envelope,
      handle: (e, tx) => notifier.handle(tx, e).then(() => undefined),
    });
    await dispatcher.dispatchDue();
    expect(h.channels.email.sent.map((m) => m.to)).toEqual(['vendor@example.com']);

    const early = await asCoreApi().POST('/internal/project-threads/{projectId}/messages', {
      params: { path: { projectId: 'prj_01M4T00000000000000000PRJ2' } },
      body: {
        participants: { customerId: CUSTOMER, vendorOrgId: null },
        author: { kind: 'vendor', ref: 'usr_01M4T000000000000000000VEN' },
        body: 'Hi',
        clientId: '00000000-0000-4000-8000-000000000203',
      },
    });
    expect(early.error?.error.code).toBe('NOT_A_PARTICIPANT');
    expect(
      (
        await client('user-1').GET('/internal/project-threads/{projectId}/messages', {
          params: { path: { projectId: PROJECT }, query: {} },
        })
      ).response.status,
    ).toBe(403);
  });
  it('withholds a message under a takedown order once, returning the original (FG-02)', async () => {
    const sent = await post('A morphed photo of her', '00000000-0000-4000-8000-000000000301');
    const messageId = sent.data!.id;
    const withhold = (id: string, who = 'svc-core-api') =>
      client(who).POST('/internal/project-threads/messages/{messageId}/withhold', {
        params: { path: { messageId: id } },
      });
    const first = await withhold(messageId);
    expect(first.data).toMatchObject({
      withheld: true,
      original: { body: 'A morphed photo of her', authorKind: 'customer', authorRef: CUSTOMER },
    });
    const again = await withhold(messageId);
    expect(again.data).toEqual({ withheld: false, original: null });
    const read = await asCoreApi().GET('/internal/project-threads/{projectId}/messages', {
      params: { path: { projectId: PROJECT }, query: {} },
    });
    expect(read.data?.messages.map((m) => m.body)).toEqual([
      'This message was removed under a legal order or complaint.',
    ]);
    expect((await withhold('cmg_01M4T00000000000000000NXNE')).response.status).toBe(404);
    expect((await withhold(messageId, 'user-1')).response.status).toBe(403);
  });
});
