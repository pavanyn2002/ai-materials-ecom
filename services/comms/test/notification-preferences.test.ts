// R2-67 through the harness (notification-preferences.md §8): quiet hours, the transactional
// fallback, the marketing gate and the referral-reward message.
import { PaymentCapturedV1, TemplateVersionPublishedV1 } from '@platform/contracts';
import { newId } from '@platform/kernel';
import { consumeEvent } from '@platform/outbox';
import { asc } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { channelDeliveries } from '../src/db/schema';
import { followMarketingConsent } from '../src/preferences';
import { handleTemplateEvent } from '../src/read-model';
import { startHarness, USER_2_ID, USER_ID, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  await publish('growth.referral_rewarded', REWARDED);
  await publish('hold.held', HELD);
  await publish('otp.login', OTP);
  h.people.set(USER_ID, [contact(USER_ID, 'c1')]);
  h.people.set(USER_2_ID, [contact(USER_2_ID, 'c2')]);
});

/** 22:00 IST on 13 October; 08:00 IST the next morning; 08:15, when every held message is due. */
const NIGHT = new Date('2026-10-13T16:30:00.000Z');
const MORNING = new Date('2026-10-14T02:30:00.000Z');
const SPREAD_MS = 15 * 60_000;
const RELEASED = new Date(MORNING.getTime() + SPREAD_MS);
const inRelease = (at: Date | null | undefined) =>
  !!at && at.getTime() >= MORNING.getTime() && at.getTime() < RELEASED.getTime();

const schema = (properties: Record<string, unknown>) => ({
  type: 'object',
  required: ['brand', ...Object.keys(properties)],
  properties: { brand: { type: 'object' }, ...properties },
});
const REWARDED = {
  content: {
    category: 'lifecycle',
    channels: {
      sms: { body: 'Your referral earned {{reward}}: {{link}}' },
      email: { subject: 'Your referral earned {{reward}}', body: '<p>{{link}}</p>' },
    },
  },
  variablesSchema: schema({ reward: { type: 'string' }, link: { type: 'string' } }),
};
const HELD = {
  content: {
    category: 'transactional',
    channels: {
      sms: { body: '{{money amount}} held for {{purposeLabel}}.' },
      email: { subject: 'Payment held', body: '<p>{{money amount}}</p>' },
    },
  },
  variablesSchema: schema({
    amount: {
      type: 'object',
      required: ['amountPaise', 'currency'],
      properties: { amountPaise: { type: 'string' }, currency: { const: 'INR' } },
    },
    purposeLabel: { type: 'string' },
  }),
};
const OTP = {
  content: { category: 'security', channels: { sms: { body: '{{code}} is your code.' } } },
  variablesSchema: schema({ code: { type: 'string' } }),
};

const contact = (userId: string, tag: string) => ({
  ref: userId,
  userId,
  email: `${tag}@example.com`,
  phone: tag === 'c1' ? '+919900000001' : '+919900000002',
});

async function publish(
  key: string,
  template: { content: object; variablesSchema: object },
  version = 1,
) {
  await consumeEvent(h.service.db, {
    consumer: 'comms',
    raw: TemplateVersionPublishedV1.schema.parse({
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
    }),
    handle: (event, tx) => handleTemplateEvent(tx, event, h.clock),
  });
}

const envelope = (type: string, data: object, producer = 'core-api', at = h.clock.now()) => ({
  id: newId('evt'),
  type,
  occurredAt: at.toISOString(),
  producer,
  data,
});

const deliver = (raw: object) =>
  consumeEvent(h.service.db, {
    consumer: 'comms',
    raw,
    prepare: (event) => h.notifier.recipientsOf(event),
    handle: async (event, tx, recipients) => {
      await followMarketingConsent(tx, event, h.clock);
      await h.notifier.handle(tx, event, recipients);
    },
  });

const rewarded = (kind: 'customer' | 'vendor' = 'customer') =>
  envelope('growth.referral.rewarded.v1', {
    referralId: 'rfl_01M4T000000000000000000RFL',
    kind,
    referrerRef: USER_ID,
    referredRef: USER_2_ID,
  });

const captured = () =>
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
    'payments',
  );

const consent = (granted: boolean, at = h.clock.now()) =>
  deliver(
    envelope(
      'identity.consent.recorded.v1',
      { userId: USER_ID, purpose: 'marketing', granted },
      'identity',
      at,
    ),
  );

const deliveries = () =>
  h.service.db.select().from(channelDeliveries).orderBy(asc(channelDeliveries.channel));

const setPreferences = (preferences: object[]) =>
  h.client('user-1').PUT('/v1/me/preferences', { body: { preferences } as never });

describe('quiet hours', () => {
  it('holds a lifecycle message sent at 22:00 IST and delivers it at 08:00', async () => {
    h.clock.set(NIGHT);
    await deliver(rewarded());
    const queued = await deliveries();
    expect(queued).toHaveLength(4);
    // Released across 08:00–08:15, each delivery at its own fixed minute.
    expect(queued.every((d) => inRelease(d.nextAttemptAt))).toBe(true);
    expect(new Set(queued.map((d) => d.nextAttemptAt?.getTime())).size).toBeGreaterThan(1);

    expect(await h.dispatcher.dispatchDue()).toBe(0);
    h.clock.set(new Date(MORNING.getTime() - 1_000));
    expect(await h.dispatcher.dispatchDue()).toBe(0);
    expect(h.channels.email.sent).toHaveLength(0);

    h.clock.set(RELEASED);
    expect(await h.dispatcher.dispatchDue()).toBe(4);
    expect(h.channels.email.sent.map((m) => m.to).sort()).toEqual([
      'c1@example.com',
      'c2@example.com',
    ]);
    expect(h.channels.sms.sent[0]?.body).toBe(
      'Your referral earned a coupon: https://brand.example/account/refer',
    );
  });

  it('holds a retry that falls into the quiet hours without counting an attempt', async () => {
    h.clock.set(new Date(NIGHT.getTime() - 61 * 60_000)); // 20:59 IST
    h.people.set(USER_ID, [{ ...contact(USER_ID, 'c1'), phone: null }]);
    await deliver(rewarded('vendor'));
    h.channels.email.failNext();
    await h.dispatcher.dispatchDue();
    h.clock.advance(60_000); // 21:00 IST: the retry is due, but quiet
    expect(await h.dispatcher.dispatchDue()).toBe(0);
    const [email] = (await deliveries()).filter((d) => d.channel === 'email');
    expect(email).toMatchObject({ status: 'queued', attempts: 1 });
    expect(inRelease(email?.nextAttemptAt)).toBe(true);
  });

  it('sends money messages before a night of held ones at the morning release', async () => {
    h.clock.set(NIGHT);
    await deliver(rewarded());
    h.clock.set(RELEASED);
    await deliver(captured()); // due now, later than every held delivery
    await h.dispatcher.dispatchDue();
    expect(h.channels.email.sent.map((m) => m.subject)).toEqual([
      'Payment held',
      'Your referral earned a coupon',
      'Your referral earned a coupon',
    ]);
  });

  it('does not send a held marketing message after consent is withdrawn in the night', async () => {
    await publish(
      'growth.referral_rewarded',
      { ...REWARDED, content: { ...REWARDED.content, category: 'marketing' } },
      2,
    );
    h.clock.set(new Date(NIGHT.getTime() - 60 * 60_000));
    await consent(true);
    h.clock.set(NIGHT);
    await deliver(rewarded('vendor'));
    expect(await deliveries()).toHaveLength(2);

    h.clock.set(new Date(NIGHT.getTime() + 60 * 60_000)); // 23:00 IST
    await consent(false);
    h.clock.set(RELEASED);
    await h.dispatcher.dispatchDue();
    expect(h.channels.email.sent).toHaveLength(0);
    expect(h.channels.sms.sent).toHaveLength(0);
    expect((await deliveries()).map((d) => [d.status, d.lastErrorCode, d.attempts])).toEqual([
      ['suppressed', 'OPTED_OUT', 1],
      ['suppressed', 'OPTED_OUT', 1],
    ]);
  });

  it('does not send a held lifecycle message on a channel switched off in the night', async () => {
    h.clock.set(NIGHT);
    await deliver(rewarded('vendor'));
    await setPreferences([{ category: 'lifecycle', channel: 'email', enabled: false }]);
    h.clock.set(RELEASED);
    await h.dispatcher.dispatchDue();
    expect(h.channels.email.sent).toHaveLength(0);
    expect(h.channels.sms.sent).toHaveLength(1);
  });

  it('sends an OTP and a money message at 22:00 at once', async () => {
    h.clock.set(NIGHT);
    const otp = await h.client('svc-identity').POST('/internal/send', {
      body: {
        templateKey: 'otp.login',
        to: { kind: 'phone', value: '+919900000001' },
        variables: { code: '123456' },
      },
    });
    expect(otp.data).toMatchObject({ channel: 'sms', status: 'sent' });

    await deliver(captured());
    expect(await h.dispatcher.dispatchDue()).toBe(2);
    expect(h.channels.email.sent).toHaveLength(1);
  });
});

describe('opted-out channels', () => {
  it('skips a lifecycle channel the person switched off', async () => {
    expect(
      (await setPreferences([{ category: 'lifecycle', channel: 'email', enabled: false }])).response
        .status,
    ).toBe(204);
    await deliver(rewarded('vendor'));
    expect((await deliveries()).map((d) => d.channel)).toEqual(['sms']);
  });

  it('sends a money message on its own channels when every one of them is switched off', async () => {
    await setPreferences([
      { category: 'transactional', channel: 'email', enabled: false },
      { category: 'transactional', channel: 'sms', enabled: false },
      { category: 'transactional', channel: 'whatsapp', enabled: false },
    ]);
    await deliver(captured());
    expect((await deliveries()).map((d) => d.channel)).toEqual(['email', 'sms']);
  });
});

describe('the preferences routes', () => {
  it('answers the matrix, the consent copy and the quiet hours', async () => {
    const { data } = await h.client('user-1').GET('/v1/me/preferences');
    expect(data).toMatchObject({
      marketingConsent: false,
      quietHours: { start: '21:00', end: '08:00', timeZone: 'Asia/Kolkata' },
    });
    expect(data?.preferences).toHaveLength(16);
  });

  it('turns marketing on only after Identity records consent, and off on withdrawal', async () => {
    const on = [{ category: 'marketing', channel: 'sms', enabled: true }];
    const refused = await setPreferences(on);
    expect(refused.response.status).toBe(409);
    expect(refused.error?.error.code).toBe('CONSENT_MISSING');

    await consent(true);
    await setPreferences([{ category: 'marketing', channel: 'email', enabled: false }]);
    const given = (await h.client('user-1').GET('/v1/me/preferences')).data!;
    expect(given.marketingConsent).toBe(true);
    expect(
      given.preferences.filter((p) => p.category === 'marketing').map((p) => p.enabled),
    ).toEqual([false, true, true, true]);

    await consent(false);
    expect((await setPreferences(on)).response.status).toBe(409);
  });

  it('keeps a withdrawal when an older grant arrives after it', async () => {
    const at = h.clock.now();
    await consent(false, new Date(at.getTime() + 2 * 60_000));
    await consent(true, new Date(at.getTime() + 60_000));
    const { data } = await h.client('user-1').GET('/v1/me/preferences');
    expect(data?.marketingConsent).toBe(false);
    expect(
      data?.preferences.filter((p) => p.category === 'marketing').map((p) => p.enabled),
    ).toEqual([false, false, false, false]);
  });

  it('changes nothing when one change in the batch is refused', async () => {
    const res = await setPreferences([
      { category: 'lifecycle', channel: 'sms', enabled: false },
      { category: 'security', channel: 'sms', enabled: false },
    ]);
    expect(res.error?.error.code).toBe('CATEGORY_LOCKED');
    const { data } = await h.client('user-1').GET('/v1/me/preferences');
    expect(
      data?.preferences.find((p) => p.category === 'lifecycle' && p.channel === 'sms'),
    ).toMatchObject({ enabled: true });
  });
});

describe('the referral reward', () => {
  it('reaches only the referring vendor for a vendor referral, linking to Pro', async () => {
    await deliver(rewarded('vendor'));
    await h.dispatcher.dispatchDue();
    expect(h.channels.email.sent.map((m) => m.to)).toEqual(['c1@example.com']);
    expect(h.channels.sms.sent[0]?.body).toBe(
      'Your referral earned a materials coupon: https://pro.brand.example/refer',
    );
  });
});
