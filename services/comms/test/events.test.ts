import { generateKeyPairSync, createSign } from 'node:crypto';
import { createServer, type Server } from 'node:net';
import {
  PaymentCapturedV1,
  PayoutSettledV1,
  ReconciliationBreakFoundV1,
  TemplateVersionPublishedV1,
} from '@platform/contracts';
import { brand } from '@brand/config';
import { newId } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import { consumeEvent } from '@platform/outbox';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { channelDeliveries, notifications, outboxEvents, suppressions } from '../src/db/schema';
import { BACKOFF_MS, createDispatcher, MAX_ATTEMPTS } from '../src/dispatch';
import { shippedCommsSettings } from '../src/settings';
import { handleTemplateEvent } from '../src/read-model';
import { canonicalString, type SnsMessage } from '../src/sns';
import { smtpEmailChannel } from '../src/smtp';
import { SES_TOPIC as TOPIC, startHarness, USER_ID, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  await publish('hold.held', HELD);
  await publish('payout.settled', PAYOUT);
  await publish('reconciliation.break_found', BREAK);
  h.people.set(USER_ID, [contact(USER_ID, USER_ID)]);
});

const MONEY = {
  type: 'object',
  required: ['amountPaise', 'currency'],
  properties: { amountPaise: { type: 'string' }, currency: { const: 'INR' } },
};
const schema = (properties: Record<string, unknown>) => ({
  type: 'object',
  required: ['brand', ...Object.keys(properties)],
  properties: { brand: { type: 'object' }, ...properties },
});
const HELD = {
  content: {
    category: 'transactional',
    channels: {
      sms: { body: '{{money amount}} held for {{purposeLabel}}.' },
      whatsapp: { body: 'WA: {{money amount}} held for {{purposeLabel}}.' },
      email: { subject: '{{brand.name}}: payment held', body: '<p>{{money amount}} held</p>' },
    },
  },
  variablesSchema: schema({ amount: MONEY, purposeLabel: { type: 'string' } }),
};
const PAYOUT = {
  content: {
    category: 'transactional',
    channels: { email: { subject: 'Payout sent', body: '<p>{{money amount}} paid</p>' } },
  },
  variablesSchema: schema({ amount: MONEY }),
};
const BREAK = {
  content: {
    category: 'transactional',
    channels: { email: { subject: 'Break: {{kind}}', body: '<p>{{money amount}}</p>' } },
  },
  variablesSchema: schema({ runDate: { type: 'string' }, kind: { type: 'string' }, amount: MONEY }),
};

const OWNER = 'usr_01M4T00000000000000000OWNR';
const VENDOR = 'org_01M4T0000000000000000VEND1';

function contact(
  ref: string,
  userId: string,
  over: { email?: string | null; phone?: string | null } = {},
) {
  return {
    ref,
    userId,
    email: over.email === undefined ? `${userId.slice(-4).toLowerCase()}@example.com` : over.email,
    phone: over.phone === undefined ? '+919900000001' : over.phone,
  };
}

async function publish(key: string, template: { content: object; variablesSchema: object }) {
  const envelope = TemplateVersionPublishedV1.schema.parse({
    id: newId('evt'),
    type: 'templates.version.published.v1',
    occurredAt: h.clock.now().toISOString(),
    producer: 'core-api',
    data: {
      templateId: 'tpl_01M4T000000000000000000TPL',
      key,
      type: 'message',
      version: 1,
      ownerKind: 'platform',
      ownerId: '',
      ...template,
    },
  });
  await consumeEvent(h.service.db, {
    consumer: 'comms.templates',
    raw: envelope,
    handle: (event, tx) => handleTemplateEvent(tx, event, h.clock),
  });
}

const envelope = (type: string, data: object, id: string = newId('evt')) => ({
  id,
  type,
  occurredAt: h.clock.now().toISOString(),
  producer: 'payments',
  data,
});

/** As the server consumes: recipients from Identity first, then the transaction. */
const deliver = (raw: object) =>
  consumeEvent(h.service.db, {
    consumer: 'comms',
    raw,
    prepare: (event) => h.notifier.recipientsOf(event),
    handle: (event, tx, recipients) =>
      h.notifier.handle(tx, event, recipients).then(() => undefined),
  });

const captured = (id?: string) =>
  envelope(
    PaymentCapturedV1.type,
    {
      intentId: 'pi_01M4T00000000000000000INT1',
      holdId: 'hold_01M4T00000000000000000HLD1',
      customerRef: USER_ID,
      purpose: 'order',
      purposeRef: 'ord_1',
      amountPaise: '118000',
    },
    id,
  );

const rows = () =>
  h.service.db.select().from(channelDeliveries).orderBy(asc(channelDeliveries.channel));
const notificationRows = () => h.service.db.select().from(notifications);

describe('event-driven notifications', () => {
  it('queues email and one phone channel, then sends them with the brand and amount', async () => {
    await deliver(captured());
    expect((await rows()).map((d) => [d.channel, d.status])).toEqual([
      ['email', 'queued'],
      ['sms', 'queued'],
    ]);
    expect(await h.dispatcher.dispatchDue()).toBe(2);
    expect(h.channels.sms.sent[0]?.body).toBe('₹1,180.00 held for order ord_1.');
    expect(h.channels.email.sent[0]?.subject).toBe(`${brand.names.product}: payment held`);
    expect(h.channels.email.sent[0]?.to).toBe('0usr@example.com');
    const [notification] = await notificationRows();
    expect(notification).toMatchObject({ status: 'dispatched', recipientRef: USER_ID });
  });

  it('never notifies twice for the same event', async () => {
    const id = newId('evt');
    expect(await deliver(captured(id))).toBe('handled');
    expect(await deliver(captured(id))).toBe('duplicate');
    expect(await notificationRows()).toHaveLength(1);
  });

  it('honours channel preferences and skips channels with no address', async () => {
    await h.client('user-1').PUT('/v1/me/preferences', {
      body: { preferences: [{ category: 'transactional', channel: 'sms', enabled: false }] },
    });
    h.people.set(USER_ID, [contact(USER_ID, USER_ID, { email: null })]);
    await deliver(captured());
    expect((await rows()).map((d) => d.channel)).toEqual(['email', 'whatsapp']);
    await h.dispatcher.dispatchDue();
    expect((await rows()).map((d) => [d.channel, d.status, d.lastErrorCode])).toEqual([
      ['email', 'suppressed', 'RECIPIENT_UNRESOLVED'],
      ['whatsapp', 'sent', null],
    ]);
    expect((await notificationRows())[0]?.status).toBe('dispatched');
  });

  it("tells an organisation's owners about a payout, and Finance about a break", async () => {
    h.people.set(VENDOR, [contact(VENDOR, OWNER)]);
    h.people.set(OWNER, [contact(OWNER, OWNER)]);
    await deliver(
      envelope(PayoutSettledV1.type, {
        payoutId: 'pay_01M4T000000000000000000PAY',
        holdId: 'hold_01M4T00000000000000000HLD1',
        payeeRef: VENDOR,
        amountPaise: '1056000',
      }),
    );
    await deliver(
      envelope(ReconciliationBreakFoundV1.type, {
        runId: 'rr_01M4T0000000000000000000RUN',
        breakId: 'rb_01M4T0000000000000000000BRK',
        kind: 'MISSING_IN_LEDGER',
        amountPaise: '7000',
      }),
    );
    expect((await notificationRows()).map((n) => n.recipientRef).sort()).toEqual(
      ['list:finance', OWNER].sort(),
    );
    await h.dispatcher.dispatchDue();
    expect(h.channels.email.sent.map((m) => m.to).sort()).toEqual([
      'finance-1@brand.test',
      'finance-2@brand.test',
      'ownr@example.com',
    ]);
  });

  it('refuses an event whose template is not published, so it is retried and dead-lettered', async () => {
    const released = envelope('payments.hold.released.v1', {
      holdId: 'hold_01M4T00000000000000000HLD1',
      customerRef: USER_ID,
      purpose: 'order',
      purposeRef: 'ord_1',
      payeeRef: VENDOR,
      releasedPaise: '1000',
      payoutIds: [],
    });
    await expect(deliver(released)).rejects.toThrow(/No published "hold.released"/);
    expect(await notificationRows()).toHaveLength(0);
  });
});

describe('retries and the dead-letter signal', () => {
  it('backs off, then fails with an event and a metric after the last attempt', async () => {
    h.people.set(USER_ID, [contact(USER_ID, USER_ID, { phone: null })]);
    await deliver(captured());
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      h.channels.email.failNext();
      h.deps.breaker?.reset();
      await h.dispatcher.dispatchDue();
      // Nothing is due until the backoff has passed.
      expect(await h.dispatcher.dispatchDue()).toBe(0);
      h.clock.advance(BACKOFF_MS[attempt - 1] ?? 0);
    }
    const [email] = await rows();
    expect(email).toMatchObject({ status: 'failed', attempts: MAX_ATTEMPTS });
    expect((await notificationRows())[0]?.status).toBe('failed');
    const events = await h.service.db.select().from(outboxEvents);
    expect(events.map((e) => e.type)).toContain('comms.delivery.failed.v1');
    // supplier-fulfilment.md F9: its producer finds what it told by the event's id.
    const failed = events.find((e) => e.type === 'comms.delivery.failed.v1')!;
    const sourceEventId = (await notificationRows())[0]?.sourceEventId;
    expect(sourceEventId).toMatch(/^evt_/);
    expect(
      (failed.envelope as { data: { sourceEventId?: string | null } }).data.sourceEventId,
    ).toBe(sourceEventId);
    expect(h.logs).toContainEqual(expect.objectContaining({ DeliveryFailed: 1, channel: 'email' }));
  });

  it('waits for an open breaker without counting an attempt', async () => {
    h.people.set(USER_ID, [contact(USER_ID, USER_ID, { phone: null })]);
    for (let i = 0; i < 5; i += 1) h.deps.breaker?.failed('memory-email');
    await deliver(captured());
    await h.dispatcher.dispatchDue();
    expect((await rows())[0]).toMatchObject({ status: 'queued', attempts: 0, lastErrorCode: null });
  });
});

describe('in-app list', () => {
  it('lists my notifications with a title, marks them read, and hides others', async () => {
    await deliver(captured());
    const list = await h.client('user-1').GET('/v1/me/notifications', { params: { query: {} } });
    const item = list.data?.notifications[0];
    expect(item).toMatchObject({
      templateKey: 'hold.held',
      title: `${brand.names.product}: payment held`,
      readAt: null,
    });
    const read = await h.client('user-1').POST('/v1/me/notifications/{notificationId}/read', {
      params: { path: { notificationId: item?.id as string } },
    });
    expect(read.response.status).toBe(204);
    const [row] = await notificationRows();
    expect(row?.readAt).toEqual(h.clock.now());

    const other = await h.client('user-1').POST('/v1/me/notifications/{notificationId}/read', {
      params: { path: { notificationId: 'ntf_01M4T0000000000000000000XX' } },
    });
    expect(other.response.status).toBe(404);
  });

  it('drops variables after 90 days, leaving metadata', async () => {
    await deliver(captured());
    await h.dispatcher.dispatchDue();
    h.clock.advance(91 * 24 * 60 * 60_000);
    expect(await h.dispatcher.purgePayloads()).toBe(1);
    const list = await h.client('user-1').GET('/v1/me/notifications', { params: { query: {} } });
    expect(list.data?.notifications[0]).toMatchObject({ title: null, status: 'dispatched' });
  });

  it('keeps variables while core-api does not confirm their retention, and says so', async () => {
    await deliver(captured());
    await h.dispatcher.dispatchDue();
    h.clock.advance(91 * 24 * 60 * 60_000);
    const [info, warn] = [vi.fn(), vi.fn()];
    const unconfirmed = createDispatcher({
      db: h.service.db,
      clock: h.clock,
      hmacKey: h.deps.hmacKey,
      brandName: 'Brand',
      channels: h.channels,
      breaker: h.deps.breaker!,
      resolver: h.resolver,
      logger: { info, warn, error: vi.fn() } as unknown as Logger,
      register: { ...shippedCommsSettings, confirmedNumber: async () => null },
    });
    expect(await unconfirmed.purgePayloads()).toBe(0);
    expect(warn).toHaveBeenCalledWith(
      { key: 'privacy.retention.message_payloads_days' },
      'retention not confirmed by core-api; purge skipped',
    );
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ RetentionPurgeSkipped: 1 }),
      'metric RetentionPurgeSkipped',
    );
    const list = await h.client('user-1').GET('/v1/me/notifications', { params: { query: {} } });
    expect(list.data?.notifications[0]).toMatchObject({
      title: `${brand.names.product}: payment held`,
    });
  });
});

describe('SES status webhook', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const CERT_URL = 'https://sns.ap-south-1.amazonaws.com/SimpleNotificationService-test.pem';
  const subscribeUrl = (topic: string) =>
    `https://sns.ap-south-1.amazonaws.com/?Action=ConfirmSubscription&TopicArn=${encodeURIComponent(topic)}&Token=tok`;

  function sns(over: Partial<SnsMessage>): SnsMessage {
    const message: SnsMessage = {
      Type: 'Notification',
      MessageId: newId('evt'),
      TopicArn: TOPIC,
      Message: '{}',
      Timestamp: h.clock.now().toISOString(),
      SignatureVersion: '2',
      Signature: '',
      SigningCertURL: CERT_URL,
      ...over,
    };
    const signer = createSign('RSA-SHA256');
    signer.update(canonicalString(message));
    return { ...message, Signature: signer.sign(privateKey, 'base64'), ...over };
  }

  const post = (message: SnsMessage) =>
    h.app.inject({
      method: 'POST',
      url: '/v1/webhooks/ses',
      headers: { 'content-type': 'text/plain; charset=UTF-8' },
      payload: JSON.stringify(message),
    });

  beforeEach(() => {
    h.sns.certs.set(CERT_URL, publicKey.export({ type: 'spki', format: 'pem' }).toString());
  });

  it('suppresses a hard-bounced address and confirms subscriptions', async () => {
    const bounce = sns({
      Message: JSON.stringify({
        eventType: 'Bounce',
        mail: { messageId: 'ses-1' },
        bounce: {
          bounceType: 'Permanent',
          bouncedRecipients: [{ emailAddress: 'gone@example.com' }],
        },
      }),
    });
    const res = await post(bounce);
    expect(res.json()).toEqual({ received: true, applied: 1 });
    const [row] = await h.service.db.select().from(suppressions);
    expect(row).toMatchObject({ channel: 'email', reason: 'hard_bounce', source: 'ses' });

    const confirm = sns({
      Type: 'SubscriptionConfirmation',
      Token: 'tok',
      SubscribeURL: subscribeUrl(TOPIC),
    });
    expect((await post(confirm)).statusCode).toBe(200);
    expect(h.sns.confirmed).toHaveLength(1);
  });

  it('refuses a genuinely signed bounce or subscription from anyone else’s topic (SVC-14)', async () => {
    const theirs = 'arn:aws:sns:ap-south-1:999999999999:ses-events';
    const bounce = sns({
      TopicArn: theirs,
      Message: JSON.stringify({
        eventType: 'Bounce',
        bounce: {
          bounceType: 'Permanent',
          bouncedRecipients: [{ emailAddress: 'victim@example.com' }],
        },
      }),
    });
    const refused = await post(bounce);
    expect(refused.statusCode).toBe(401);
    expect(refused.json()).toMatchObject({ error: { details: { reason: 'unexpected_account' } } });
    expect(await h.service.db.select().from(suppressions)).toHaveLength(0);

    const subscribe = (topic: string, url: string) =>
      post(
        sns({ Type: 'SubscriptionConfirmation', TopicArn: topic, Token: 't', SubscribeURL: url }),
      );
    expect((await subscribe(theirs, subscribeUrl(theirs))).statusCode).toBe(401);
    // Our topic in the signed fields, but the link would subscribe us to another.
    const elsewhere = await subscribe(TOPIC, subscribeUrl(theirs));
    expect(elsewhere.statusCode).toBe(400);
    expect(elsewhere.json()).toMatchObject({ error: { code: 'WEBHOOK_INVALID' } });
    expect(h.sns.confirmed).toHaveLength(0);
  });

  it('refuses forged, re-pointed and stale messages', async () => {
    const good = sns({
      Message: JSON.stringify({ eventType: 'Delivery', delivery: { recipients: [] } }),
    });
    expect((await post({ ...good, Message: '{"eventType":"Complaint"}' })).statusCode).toBe(401);
    expect(
      (await post({ ...good, SigningCertURL: 'https://evil.example.com/cert.pem' })).json(),
    ).toMatchObject({ error: { details: { reason: 'bad_cert_url' } } });
    h.clock.advance(2 * 60 * 60_000);
    expect((await post(good)).json()).toMatchObject({ error: { details: { reason: 'too_old' } } });
    expect(
      await h.service.db.select().from(suppressions).where(eq(suppressions.channel, 'email')),
    ).toHaveLength(0);
  });
});

describe('SMTP channel (local Mailpit)', () => {
  let server: Server;
  let port = 0;
  const received: string[] = [];

  beforeAll(async () => {
    server = createServer((socket) => {
      let data = false;
      socket.write('220 fake ESMTP\r\n');
      socket.on('data', (chunk) => {
        const text = chunk.toString();
        if (data) {
          received.push(text);
          if (text.endsWith('\r\n.\r\n')) {
            data = false;
            socket.write('250 queued\r\n');
          }
          return;
        }
        if (text.startsWith('EHLO')) socket.write('250-fake\r\n250 SIZE 1000\r\n');
        else if (text.startsWith('DATA')) {
          data = true;
          socket.write('354 go\r\n');
        } else if (text.startsWith('QUIT')) socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as { port: number }).port;
  });
  afterAll(() => server.close());

  it('sends from the brand sender with an encoded subject', async () => {
    const channel = smtpEmailChannel({
      host: '127.0.0.1',
      port,
      from: 'Brand <no-reply@brand.test>',
    });
    const { providerMessageId } = await channel.send({
      to: 'a@example.com',
      subject: '₹10 held',
      body: '<p>hi</p>\n.line',
      idempotencyKey: 'k',
    });
    expect(providerMessageId).toMatch(/@brand\.test>$/);
    const mail = received.join('');
    expect(mail).toContain('From: Brand <no-reply@brand.test>');
    expect(mail).toContain(`Subject: =?UTF-8?B?${Buffer.from('₹10 held').toString('base64')}?=`);
    expect(mail).toContain('\r\n..line');
  });
});
