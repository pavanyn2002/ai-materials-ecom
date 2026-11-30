// Comms' provider instances (docs/design/adaptability.md §8, R3-33): an SMS provider switch sends
// the next message through the instance activated, each delivery keeps the instance that sent it
// and takes receipts from that instance's webhook only (its own secret), template registrations
// are each instance's own, an instance that cannot be built fails closed, and with none in force
// the environment's channels send as before. The internal test route answers ok or a reason only.
import { createECDH, createHmac } from 'node:crypto';
import { brand } from '@brand/config';
import { BookingConfirmedV1, TemplateVersionPublishedV1 } from '@platform/contracts';
import { newId } from '@platform/kernel';
import {
  createAdapterRegistry,
  envSecrets,
  secretEnvName,
  type DeployEnv,
} from '@platform/kernel/providers';
import { consumeEvent } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { channelDeliveries } from '../src/db/schema';
import { createDispatcher } from '../src/dispatch';
import { createNotifier } from '../src/notify';
import { createCommsProviders, type RemoteItem } from '../src/provider-instances';
import type { WebhookItem } from '../src/providers';
import { handleTemplateEvent } from '../src/read-model';
import { createRegistrations } from '../src/registrations';
import { senderAdapters } from '../src/sender-adapters';
import { environmentSenders, type SenderSource } from '../src/senders';
import { startHarness, USER_ID, type Harness } from './harness';

const ENV: DeployEnv = 'development';
const ref = (kind: string, name: string) => `${ENV}/providers/${kind}/${name}`;
const ALPHA_SECRET = 'a'.repeat(32);
const BETA_SECRET = 'b'.repeat(32);

/** Secrets as the environment variables named after them hold them (the local port). */
const secretsOf = (values: Record<string, Record<string, string>>) =>
  envSecrets(
    Object.fromEntries(
      Object.entries(values).map(([name, value]) => [secretEnvName(name), JSON.stringify(value)]),
    ),
  );

function vapidPair() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    VAPID_PUBLIC_KEY: ecdh.getPublicKey().toString('base64url'),
    VAPID_PRIVATE_KEY: ecdh.getPrivateKey().toString('base64url'),
  };
}

const VAPID = vapidPair();
const secrets = secretsOf({
  [ref('sms', 'alpha')]: { WEBHOOK_SECRET: ALPHA_SECRET },
  [ref('sms', 'beta')]: { WEBHOOK_SECRET: BETA_SECRET },
  [ref('sms', 'short')]: { WEBHOOK_SECRET: 'too-short' },
  [ref('push', 'vapid')]: VAPID,
  [ref('push', 'crossed')]: { ...VAPID, VAPID_PRIVATE_KEY: vapidPair().VAPID_PRIVATE_KEY },
});
const adapters = createAdapterRegistry(
  senderAdapters({ from: 'Brand <noreply@brand.example>', write: () => undefined }),
);

let revision = 0;
/** A `provider_instance` item in force, as core-api's internal route answers it. */
const item = (
  kind: string,
  name: string,
  body: Record<string, unknown> = {},
  itemId = `cfi_${kind}_${name}`,
): RemoteItem => {
  revision += 1;
  return {
    kind: 'provider_instance',
    key: `${kind}:${name}`,
    itemId,
    revision,
    body: {
      kind,
      adapter: 'mock',
      config: { name: `${name}-mock` },
      secretRef: ref(kind, name),
      active: true,
      ...body,
    },
  };
};

const OTP = {
  content: { category: 'security', channels: { sms: { body: '{{code}} is your code.' } } },
  variablesSchema: {
    type: 'object',
    required: ['brand', 'code'],
    properties: { brand: { type: 'object' }, code: { type: 'string' } },
  },
};
const PHONE = 'Your {{bookingLabel}} is booked for {{datetime startsAt}}. Details: {{link}}';
const BOOKING = {
  content: {
    category: 'transactional',
    channels: {
      sms: { body: PHONE },
      email: { subject: 'Booking confirmed', body: '<p>Booked.</p>' },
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

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  await publish('otp.login', OTP);
  await publish('booking.confirmed', BOOKING);
  h.people.set(USER_ID, [
    { ref: USER_ID, userId: USER_ID, email: 'priya@example.com', phone: '+919900000001' },
  ]);
});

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
  await consumeEvent(h.service.db, {
    consumer: 'comms.templates',
    raw: envelope,
    handle: (event, tx) => handleTemplateEvent(tx, event, h.clock),
  });
}

/** Comms with the instances core-api answers (mutable), over the harness's memory channels. */
async function commsWith(items: RemoteItem[], options: { production?: boolean } = {}) {
  const providers = createCommsProviders({
    adapters,
    read: async () => items,
    secrets,
    clock: h.clock,
    env: ENV,
    production: options.production ?? false,
  });
  await providers.sync();
  const senders: SenderSource = providers.senders(environmentSenders(h.channels));
  const app = await buildApp({
    ...h.deps,
    senders,
    providers: { adapters, secrets, env: ENV, production: options.production ?? false },
  });
  const registrations = createRegistrations({
    db: h.service.db,
    clock: h.clock,
    providers: {},
    senders,
  });
  const registeredName = (kind: 'sms' | 'whatsapp') => {
    const provider = senders.messaging(kind);
    return provider?.requiresRegisteredTemplate ? provider.name : undefined;
  };
  const notifier = createNotifier({
    clock: h.clock,
    brandName: brand.names.product,
    resolver: h.resolver,
    channels: ['email', 'sms'],
    domains: {
      web: 'https://brand.example',
      pro: 'https://pro.brand.example',
      seller: 'https://seller.brand.example',
      ops: 'https://ops.brand.example',
    },
    registered: {
      get sms() {
        return registeredName('sms');
      },
    },
  });
  const dispatcher = createDispatcher({
    db: h.service.db,
    clock: h.clock,
    hmacKey: h.deps.hmacKey,
    brandName: brand.names.product,
    channels: h.channels,
    senders,
    breaker: h.deps.breaker!,
    resolver: h.resolver,
  });
  opened.push(app);
  return { providers, senders, app, registrations, notifier, dispatcher };
}
type Comms = Awaited<ReturnType<typeof commsWith>>;
const opened: Awaited<ReturnType<typeof buildApp>>[] = [];
afterEach(async () => {
  for (const app of opened.splice(0)) await app.close();
});

const sendOtp = (comms: Comms) =>
  comms.app.inject({
    method: 'POST',
    url: '/internal/send',
    headers: { authorization: 'Bearer svc-identity' },
    payload: {
      templateKey: 'otp.login',
      to: { kind: 'phone', value: '+919900000002' },
      variables: { code: '123456' },
    },
  });

/** Registers a template at a named SMS provider and lets it approve (the mock does on a check). */
async function register(comms: Comms, provider: string, templateKey = 'otp.login') {
  const res = await comms.app.inject({
    method: 'POST',
    url: '/admin/provider-templates',
    headers: { authorization: 'Bearer staff-admin' },
    payload: { templateKey, channel: 'sms', provider },
  });
  expect(res.statusCode, res.body).toBe(201);
  expect(res.json()).toMatchObject({ provider, status: 'submitted' });
  await comms.registrations.refresh();
}

/** A body signed as the mock signs its webhooks, with the given secret. */
function signed(items: WebhookItem[], secret: string) {
  const body = JSON.stringify({ items });
  const signature = createHmac('sha256', secret).update(body).digest('hex');
  return { body, headers: { 'content-type': 'application/json', 'x-mock-signature': signature } };
}
const postWebhook = (comms: Comms, name: string, hook: ReturnType<typeof signed>) =>
  comms.app.inject({
    method: 'POST',
    url: `/v1/webhooks/messaging/${name}`,
    payload: hook.body,
    headers: hook.headers,
  });

const deliveries = () => h.service.db.select().from(channelDeliveries);

describe('switching the SMS provider (§8: new work only)', () => {
  it('sends the next message through the instance activated, each keeping its own', async () => {
    // Beta is in force but takes no new messages yet.
    const items = [item('sms', 'alpha'), item('sms', 'beta', { active: false })];
    const comms = await commsWith(items);
    await register(comms, 'alpha');
    const first = await sendOtp(comms);
    expect(first.json(), first.body).toMatchObject({ channel: 'sms', status: 'sent' });

    // The switch: beta takes new messages; alpha stays in force for its receipts.
    items.splice(0, items.length, item('sms', 'alpha', { active: false }), item('sms', 'beta'));
    await comms.providers.sync();
    // Registrations are each instance's own: not registered at beta yet, a registered-only
    // channel is skipped (M1), never sent by alpha instead.
    expect((await sendOtp(comms)).json()).toMatchObject({ error: { code: 'DELIVERY_FAILED' } });
    await register(comms, 'beta');
    expect((await sendOtp(comms)).json()).toMatchObject({ channel: 'sms', status: 'sent' });

    const sent = (await deliveries()).filter((d) => d.status === 'sent');
    expect(sent.map((d) => [d.provider, d.providerInstance])).toEqual([
      ['alpha', 'sms:alpha'],
      ['beta', 'sms:beta'],
    ]);
    // Each went out through its own provider account (the mocks' own message ids).
    expect(sent[0]!.providerMessageId).toMatch(/^alpha-mock-/);
    expect(sent[1]!.providerMessageId).toMatch(/^beta-mock-/);
    // The environment's channel sent nothing.
    expect(h.channels.sms.calls).toBe(0);
  });

  it('queues and dispatches event messages through the instance taking new work', async () => {
    const items = [item('sms', 'alpha'), item('sms', 'beta', { active: false })];
    const comms = await commsWith(items);
    // Ops registers the template at beta before switching to it.
    await register(comms, 'alpha', 'booking.confirmed');
    await register(comms, 'beta', 'booking.confirmed');
    items.splice(0, items.length, item('sms', 'alpha', { active: false }), item('sms', 'beta'));
    await comms.providers.sync();
    await consumeEvent(h.service.db, {
      consumer: 'comms',
      raw: BookingConfirmedV1.schema.parse({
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
      }),
      handle: (event, tx) => comms.notifier.handle(tx, event).then(() => undefined),
    });
    await comms.dispatcher.dispatchDue();
    const sms = (await deliveries()).find((d) => d.channel === 'sms');
    expect(sms).toMatchObject({ status: 'sent', provider: 'beta', providerInstance: 'sms:beta' });
    expect(sms?.providerMessageId).toMatch(/^beta-mock-/);
  });

  it('fails closed while the instance meant to take messages cannot be built', async () => {
    // Its secret was never put: not ready, so nothing goes out, least of all by the default.
    const comms = await commsWith([item('sms', 'gamma')]);
    expect(comms.providers.states()).toEqual([
      expect.objectContaining({ key: 'sms:gamma', ready: false, problem: 'secret_missing' }),
    ]);
    expect((await sendOtp(comms)).json()).toMatchObject({ error: { code: 'DELIVERY_FAILED' } });
    expect(h.channels.sms.calls).toBe(0);
  });

  it('sends through the environment’s channels while no instance is in force (C10)', async () => {
    const comms = await commsWith([]);
    expect((await sendOtp(comms)).json()).toMatchObject({ channel: 'sms', status: 'sent' });
    expect(h.channels.sms.sent).toHaveLength(1);
    const [delivery] = await deliveries();
    expect(delivery).toMatchObject({ provider: 'memory-sms', providerInstance: null });
  });
});

describe('receipts per instance (§8: webhooks at …/<name>, each with its own secret)', () => {
  it('applies a receipt only from the instance that sent the message', async () => {
    const items = [item('sms', 'alpha')];
    const comms = await commsWith(items);
    await register(comms, 'alpha');
    await sendOtp(comms);
    items.splice(0, items.length, item('sms', 'alpha', { active: false }), item('sms', 'beta'));
    await comms.providers.sync();
    const [sent] = await deliveries();
    const receipt: WebhookItem[] = [
      {
        kind: 'status',
        channel: 'sms',
        providerMessageId: sent!.providerMessageId!,
        status: 'delivered',
      },
    ];

    // Another instance's secret on alpha's path, or alpha's on beta's: refused.
    expect((await postWebhook(comms, 'alpha', signed(receipt, BETA_SECRET))).statusCode).toBe(401);
    expect((await postWebhook(comms, 'beta', signed(receipt, ALPHA_SECRET))).statusCode).toBe(401);
    // Beta, properly signed, cannot touch a message alpha sent.
    const fromBeta = await postWebhook(comms, 'beta', signed(receipt, BETA_SECRET));
    expect(fromBeta.json()).toEqual({ received: true, applied: 0 });
    const [still] = await deliveries();
    expect(still?.status).toBe('sent');
    // Alpha, no longer taking new messages but in force, still takes its own receipts.
    const fromAlpha = await postWebhook(comms, 'alpha', signed(receipt, ALPHA_SECRET));
    expect(fromAlpha.json()).toEqual({ received: true, applied: 1 });
    const [delivered] = await h.service.db
      .select()
      .from(channelDeliveries)
      .where(eq(channelDeliveries.id, sent!.id));
    expect(delivered?.status).toBe('delivered');
    // An instance no longer in force has no webhook path.
    items.splice(0, items.length, item('sms', 'beta'));
    await comms.providers.sync();
    expect((await postWebhook(comms, 'alpha', signed([], ALPHA_SECRET))).statusCode).toBe(404);
  });

  it('knows no SES instance that is not in force', async () => {
    const comms = await commsWith([]);
    const res = await comms.app.inject({
      method: 'POST',
      url: '/v1/webhooks/ses/second',
      payload: '{}',
      headers: { 'content-type': 'text/plain' },
    });
    expect(res.statusCode).toBe(404);
  });
});

describe('the internal test route (§8: ok or a reason, Comms’ kinds only)', () => {
  const ask = async (comms: Comms, body: object, token = 'svc-core-api') => {
    const res = await comms.app.inject({
      method: 'POST',
      url: '/internal/providers/test',
      headers: { authorization: `Bearer ${token}` },
      payload: body,
    });
    return { status: res.statusCode, text: res.body, json: res.json() as Record<string, unknown> };
  };
  const mock = (name: string) => ({
    kind: 'sms',
    adapter: 'mock',
    config: {},
    name,
    secretRef: ref('sms', name),
  });

  it('answers ok or a reason, nothing else', async () => {
    const comms = await commsWith([]);
    const ok = await ask(comms, mock('alpha'));
    expect(ok).toMatchObject({ status: 200, json: { ok: true, reason: null } });
    expect(Object.keys(ok.json).sort()).toEqual(['ok', 'reason']);

    const short = await ask(comms, mock('short'));
    expect(short.json).toEqual({ ok: false, reason: 'secret_missing' });
    expect(short.text).not.toContain('too-short');
    expect((await ask(comms, mock('gone'))).json).toEqual({
      ok: false,
      reason: 'secret_missing',
    });
    expect((await ask(comms, { ...mock('alpha'), adapter: 'msg91' })).json).toEqual({
      ok: false,
      reason: 'adapter_unknown',
    });
    const settings = { ...mock('alpha'), config: { token: 'x' } };
    expect((await ask(comms, settings)).json).toEqual({ ok: false, reason: 'config_invalid' });

    const push = {
      kind: 'push',
      adapter: 'webpush',
      config: { subject: 'mailto:ops@brand.example' },
    };
    const vapid = { ...push, name: 'vapid', secretRef: ref('push', 'vapid') };
    expect((await ask(comms, vapid)).json).toEqual({ ok: true, reason: null });
    const crossed = { ...push, name: 'crossed', secretRef: ref('push', 'crossed') };
    expect((await ask(comms, crossed)).json).toEqual({
      ok: false,
      reason: 'credentials_refused',
    });
    const ses = { kind: 'email', adapter: 'ses', config: { region: 'ap-south-1' } };
    expect((await ask(comms, ses)).json).toEqual({ ok: true, reason: null });
  });

  it('refuses stand-ins in production, others’ kinds and callers without the grant', async () => {
    const comms = await commsWith([], { production: true });
    expect((await ask(comms, mock('alpha'))).json).toEqual({
      ok: false,
      reason: 'not_for_production',
    });
    const elsewhere = await ask(comms, { kind: 'payments', adapter: 'mock', config: {} });
    expect(elsewhere.status).toBe(422);
    expect(elsewhere.json).toMatchObject({ error: { code: 'PROVIDER_KIND_NOT_HERE' } });
    expect((await ask(comms, mock('alpha'), 'svc-identity')).status).toBe(403);
  });
});
