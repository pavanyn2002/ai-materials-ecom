// Messages in the person's language (R3-02, docs/design/i18n.md §5): a Kannada customer gets the
// Kannada template (`<key>.kn`) on WhatsApp, SMS and email; anyone whose language has no published
// template gets English; a direct send names the language itself.
import { PaymentCapturedV1, TemplateVersionPublishedV1 } from '@platform/contracts';
import { newId } from '@platform/kernel';
import { consumeEvent } from '@platform/outbox';
import { asc } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { brand } from '@brand/config';
import { channelDeliveries, notifications, providerTemplates } from '../src/db/schema';
import { createNotifier } from '../src/notify';
import { handleTemplateEvent, templateIn } from '../src/read-model';
import { startHarness, USER_2_ID, USER_ID, type Harness } from './harness';

const DOMAINS = {
  web: 'https://brand.example',
  pro: 'https://pro.brand.example',
  seller: 'https://seller.brand.example',
  ops: 'https://ops.brand.example',
};

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});

const MONEY = {
  type: 'object',
  required: ['amountPaise', 'currency'],
  properties: { amountPaise: { type: 'string' }, currency: { const: 'INR' } },
};
const SCHEMA = {
  type: 'object',
  required: ['brand', 'amount', 'purposeLabel'],
  properties: { brand: { type: 'object' }, amount: MONEY, purposeLabel: { type: 'string' } },
};
const HELD_EN = {
  category: 'transactional',
  channels: {
    sms: { body: '{{money amount}} held for {{purposeLabel}}.' },
    whatsapp: { body: '{{money amount}} held for {{purposeLabel}}.' },
    email: { subject: '{{brand.name}}: payment held', body: '<p>{{money amount}} held</p>' },
  },
};
const HELD_KN = {
  category: 'transactional',
  channels: {
    sms: { body: '{{purposeLabel}} ಗಾಗಿ {{money amount}} ಹಿಡಿದಿಡಲಾಗಿದೆ.' },
    whatsapp: { body: 'ವಾಟ್ಸಾಪ್: {{purposeLabel}} ಗಾಗಿ {{money amount}} ಹಿಡಿದಿಡಲಾಗಿದೆ.' },
    email: {
      subject: '{{brand.name}}: ಪಾವತಿ ಹಿಡಿದಿಡಲಾಗಿದೆ',
      body: '<p>{{money amount}} ಹಿಡಿದಿಡಲಾಗಿದೆ</p>',
    },
  },
};
const OTP_SCHEMA = {
  type: 'object',
  required: ['code', 'brand'],
  properties: { code: { type: 'string', pattern: '^\\d{6}$' }, brand: { type: 'object' } },
};

async function publish(
  key: string,
  content: object,
  variablesSchema: object = SCHEMA,
  version = 1,
) {
  const envelope = TemplateVersionPublishedV1.schema.parse({
    id: newId('evt'),
    type: 'templates.version.published.v1',
    occurredAt: h.clock.now().toISOString(),
    producer: 'core-api',
    data: {
      templateId: newId('tpl'),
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

const person = (userId: string, locale: string, phone: string) => ({
  ref: userId,
  userId,
  email: null,
  phone,
  locale,
});

const captured = (customerRef: string) => ({
  id: newId('evt'),
  type: PaymentCapturedV1.type,
  occurredAt: h.clock.now().toISOString(),
  producer: 'payments',
  data: {
    intentId: 'pi_01M4T00000000000000000INT1',
    holdId: 'hold_01M4T00000000000000000HLD1',
    customerRef,
    purpose: 'order',
    purposeRef: 'ord_1',
    amountPaise: '118000',
  },
});

const deliver = (raw: object) =>
  consumeEvent(h.service.db, {
    consumer: 'comms',
    raw,
    prepare: (event) => h.notifier.recipientsOf(event),
    handle: (event, tx, recipients) =>
      h.notifier.handle(tx, event, recipients).then(() => undefined),
  });

/** WhatsApp, not SMS: the person turned SMS off for money messages. */
async function preferWhatsApp(token: 'user-1' | 'user-2') {
  await h.client(token).PUT('/v1/me/preferences', {
    body: { preferences: [{ category: 'transactional', channel: 'sms', enabled: false }] },
  });
}

describe('messages in the person’s language', () => {
  beforeEach(async () => {
    await h.reset();
    await publish('hold.held', HELD_EN);
    await publish('hold.held.kn', HELD_KN);
  });

  it('sends a Kannada customer the Kannada WhatsApp message', async () => {
    h.people.set(USER_ID, [person(USER_ID, 'kn-IN', '+919900000001')]);
    await preferWhatsApp('user-1');
    await deliver(captured(USER_ID));
    const [notification] = await h.service.db.select().from(notifications);
    expect(notification).toMatchObject({ templateKey: 'hold.held.kn', templateVersion: 1 });
    expect(
      (
        await h.service.db.select().from(channelDeliveries).orderBy(asc(channelDeliveries.channel))
      ).map((d) => d.channel),
    ).toEqual(['email', 'whatsapp']);
    await h.dispatcher.dispatchDue();
    expect(h.channels.whatsapp.sent).toHaveLength(1);
    expect(h.channels.whatsapp.sent[0]?.body).toBe(
      'ವಾಟ್ಸಾಪ್: order ord_1 ಗಾಗಿ ₹1,180.00 ಹಿಡಿದಿಡಲಾಗಿದೆ.',
    );
  });

  it('writes in English to an English customer and to a Hindi one while no Hindi text is published', async () => {
    h.people.set(USER_ID, [person(USER_ID, 'en-IN', '+919900000001')]);
    h.people.set(USER_2_ID, [person(USER_2_ID, 'hi-IN', '+919900000002')]);
    await deliver(captured(USER_ID));
    await deliver(captured(USER_2_ID));
    const keys = (await h.service.db.select().from(notifications)).map((n) => n.templateKey);
    expect(keys).toEqual(['hold.held', 'hold.held']);
    await h.dispatcher.dispatchDue();
    expect(h.channels.sms.sent.map((m) => m.body)).toEqual([
      '₹1,180.00 held for order ord_1.',
      '₹1,180.00 held for order ord_1.',
    ]);
  });

  it('writes in a language added at runtime once its `<key>.ta` template is published (R3-34)', async () => {
    h.people.set(USER_ID, [person(USER_ID, 'ta-IN', '+919900000001')]);
    // A Tamil pack's template is a draft until Ops publish it: English meanwhile.
    expect((await templateIn(h.service.db, 'hold.held', 'ta-IN'))?.templateKey).toBe('hold.held');
    await publish('hold.held.ta', {
      category: 'transactional',
      channels: {
        sms: { body: '{{purposeLabel}} க்காக {{money amount}} நிறுத்தி வைக்கப்பட்டுள்ளது.' },
        whatsapp: { body: '{{purposeLabel}} க்காக {{money amount}} நிறுத்தி வைக்கப்பட்டுள்ளது.' },
        email: { subject: '{{brand.name}}: பணம் நிறுத்தப்பட்டது', body: '<p>{{money amount}}</p>' },
      },
    });
    expect((await templateIn(h.service.db, 'hold.held', 'ta'))?.templateKey).toBe('hold.held.ta');
    await deliver(captured(USER_ID));
    const [notification] = await h.service.db.select().from(notifications);
    expect(notification).toMatchObject({ templateKey: 'hold.held.ta' });
    await h.dispatcher.dispatchDue();
    expect(h.channels.sms.sent[0]?.body).toBe(
      'order ord_1 க்காக ₹1,180.00 நிறுத்தி வைக்கப்பட்டுள்ளது.',
    );
  });

  it('treats an unknown or missing language as English', async () => {
    expect((await templateIn(h.service.db, 'hold.held', 'xx-YY'))?.templateKey).toBe('hold.held');
    expect((await templateIn(h.service.db, 'hold.held', null))?.templateKey).toBe('hold.held');
    expect((await templateIn(h.service.db, 'hold.held', 'kn'))?.templateKey).toBe('hold.held.kn');
  });

  it('writes in English while only English is approved on the person’s phone channel (M1)', async () => {
    const approve = (templateKey: string) =>
      h.service.db.insert(providerTemplates).values({
        id: newId('ptp'),
        templateKey,
        channel: 'sms',
        templateVersion: 1,
        provider: 'mock',
        providerRef: `ref-${templateKey}`,
        body: '{{1}}',
        expressions: ['money amount'],
        status: 'approved',
        submittedBy: 'usr_01M4T0000000000000000ADMN1',
        createdAt: h.clock.now(),
        updatedAt: h.clock.now(),
      });
    const registered = createNotifier({
      clock: h.clock,
      brandName: brand.names.product,
      resolver: h.resolver,
      channels: ['email', 'sms'],
      domains: DOMAINS,
      registered: { sms: 'mock' },
    });
    const notify = (raw: object) =>
      consumeEvent(h.service.db, {
        consumer: 'comms',
        raw,
        prepare: (event) => registered.recipientsOf(event),
        handle: (event, tx, recipients) =>
          registered.handle(tx, event, recipients).then(() => undefined),
      });
    h.people.set(USER_ID, [person(USER_ID, 'kn-IN', '+919900000001')]);
    await approve('hold.held');
    await notify(captured(USER_ID));
    h.clock.advance(1_000);
    await approve('hold.held.kn');
    await notify(captured(USER_ID));
    const keys = (
      await h.service.db.select().from(notifications).orderBy(asc(notifications.createdAt))
    ).map((n) => n.templateKey);
    expect(keys).toEqual(['hold.held', 'hold.held.kn']);
  });

  it('writes in English when the language’s template cannot be sent, and the event goes through', async () => {
    // Ops' edit to the Kannada version asks for a variable the event never sends (i18n.md U8).
    // A second version of the Kannada template (the first is published before each test).
    await publish(
      'hold.held.kn',
      HELD_KN,
      { ...SCHEMA, required: [...SCHEMA.required, 'projectName'] },
      2,
    );
    h.people.set(USER_ID, [person(USER_ID, 'kn-IN', '+919900000001')]);
    await deliver(captured(USER_ID));
    const [notification] = await h.service.db.select().from(notifications);
    expect(notification).toMatchObject({ templateKey: 'hold.held' });
    await h.dispatcher.dispatchDue();
    expect(h.channels.sms.sent.map((m) => m.body)).toEqual(['₹1,180.00 held for order ord_1.']);
  });
});

describe('a direct send in a language', () => {
  beforeEach(async () => {
    await h.reset();
    await publish(
      'otp.login',
      { category: 'security', channels: { sms: { body: '{{code}} is your code.' } } },
      OTP_SCHEMA,
    );
    await publish(
      'otp.login.kn',
      { category: 'security', channels: { sms: { body: '{{code}} ನಿಮ್ಮ ಕೋಡ್.' } } },
      OTP_SCHEMA,
    );
  });

  it('uses the language’s template, and English without one', async () => {
    const send = (locale?: 'kn-IN' | 'hi-IN') =>
      h.client('svc-identity').POST('/internal/send', {
        body: {
          templateKey: 'otp.login',
          to: { kind: 'phone', value: '+919900000009' },
          variables: { code: '123456' },
          ...(locale ? { locale } : {}),
        },
      });
    expect((await send('kn-IN')).response.status).toBe(200);
    h.clock.advance(1_000);
    expect((await send('hi-IN')).response.status).toBe(200);
    expect(h.channels.sms.sent.map((m) => m.body)).toEqual([
      '123456 ನಿಮ್ಮ ಕೋಡ್.',
      '123456 is your code.',
    ]);
  });

  it('sends English while only English is approved on a registered channel, or the language’s text is broken', async () => {
    await h.service.db.insert(providerTemplates).values({
      id: newId('ptp'),
      templateKey: 'otp.login',
      channel: 'sms',
      templateVersion: 1,
      provider: 'memory-sms',
      providerRef: 'ref-otp',
      body: '{{1}} is your code.',
      expressions: ['code'],
      status: 'approved',
      submittedBy: 'usr_01M4T0000000000000000ADMN1',
      createdAt: h.clock.now(),
      updatedAt: h.clock.now(),
    });
    const sms = h.channels.sms as { requiresRegisteredTemplate?: boolean };
    const before = sms.requiresRegisteredTemplate;
    sms.requiresRegisteredTemplate = true;
    try {
      const res = await h.client('svc-identity').POST('/internal/send', {
        body: {
          templateKey: 'otp.login',
          to: { kind: 'phone', value: '+919900000009' },
          variables: { code: '123456' },
          locale: 'kn-IN',
        },
      });
      expect(res.response.status).toBe(200);
      // English's registered text, since the Kannada one is not approved yet.
      expect(h.channels.sms.sent[0]?.providerTemplateRef).toBe('ref-otp');
    } finally {
      sms.requiresRegisteredTemplate = before;
    }
    // A Kannada text that asks for a variable the sender does not have: English goes instead.
    await publish(
      'otp.login.kn',
      { category: 'security', channels: { sms: { body: '{{code}} {{name}}' } } },
      {
        ...OTP_SCHEMA,
        required: ['code', 'brand', 'name'],
        properties: { ...OTP_SCHEMA.properties, name: { type: 'string' } },
      },
      2,
    );
    h.clock.advance(1_000);
    const broken = await h.client('svc-identity').POST('/internal/send', {
      body: {
        templateKey: 'otp.login',
        to: { kind: 'phone', value: '+919900000009' },
        variables: { code: '654321' },
        locale: 'kn-IN',
      },
    });
    expect(broken.response.status).toBe(200);
    expect(h.channels.sms.sent).toHaveLength(2);
    expect(h.channels.sms.sent[1]?.body).toBe('654321 is your code.');
  });

  // Since R3-34 a direct send takes any known language's tag (ta-IN); an unknown one is refused.
  it('refuses a language no deployment knows', async () => {
    const res = await h.client('svc-identity').POST('/internal/send', {
      body: {
        templateKey: 'otp.login',
        to: { kind: 'phone', value: '+919900000009' },
        variables: { code: '123456' },
        locale: 'xx-IN' as 'kn-IN',
      },
    });
    expect(res.response.status).toBe(400);
  });
});
