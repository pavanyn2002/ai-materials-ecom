// The WhatsApp flows through the signed webhook (docs/design/whatsapp-onboarding.md §8): the
// enquiry's event once and no presales event for flow messages (W5), escalation, the application
// handed over to core-api by the job with its documents and link, retries and failure, the sweep,
// and no PAN or GSTIN in the inbox, audit rows or events (W4).
import { createCommsClient } from '@platform/contracts/clients/comms';
import { auditLog } from '@platform/db-kit';
import { injectFetch } from '@platform/testing';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { conversationMessages, outboxEvents, whatsappFlows } from '../src/db/schema';
import { mockMessagingProvider, type MockMessagingProvider } from '../src/providers';
import { createSealer } from '../src/seal';
import {
  createWhatsappBot,
  type DraftPayload,
  type OnboardingPort,
  type WhatsappBot,
} from '../src/whatsapp-bot';
import { startHarness, type Harness } from './harness';

let h: Harness;
let provider: MockMessagingProvider;
let app: Awaited<ReturnType<typeof buildApp>>;
let bot: WhatsappBot;

const DATA_KEY = Buffer.alloc(32, 7).toString('base64');
const DOMAINS = {
  web: 'https://brand.example',
  pro: 'https://pro.brand.example',
  seller: 'https://seller.brand.example',
  ops: 'https://ops.brand.example',
};
const PHONE = '+919900000001';
const TOKEN = 'T'.repeat(43);

/** core-api's drafts, as the job sees them. */
const core = {
  drafts: [] as DraftPayload[],
  documents: [] as { draftId: string; sourceRef: string; contentType: string; bytes: number }[],
  links: 0,
  down: false,
  /** The link step fails (the draft is saved first). */
  linkDown: false,
  refuse: new Set<string>(),
  discarded: [] as string[],
};
const onboarding: OnboardingPort = {
  async saveDraft(input) {
    if (core.down) throw new Error('draft save failed: HTTP 503');
    core.drafts.push(input);
    return { id: 'obd_01M4T00000000000000000DRF1' };
  },
  async addDocument(draftId, document) {
    if (core.refuse.has(document.sourceRef)) return 'refused';
    core.documents.push({
      draftId,
      sourceRef: document.sourceRef,
      contentType: document.contentType,
      bytes: Buffer.from(document.dataBase64, 'base64').length,
    });
    return 'added';
  },
  async handover() {
    if (core.linkDown) throw new Error('draft link failed: HTTP 503');
    core.links += 1;
    return { token: TOKEN };
  },
  async discard(draftId) {
    core.discarded.push(draftId);
  },
};
const catalogue = {
  services: async () => [
    { code: 'tiling', name: 'Tiling' },
    { code: 'painting', name: 'Painting' },
  ],
  trades: async () => [{ code: 'tiling', name: 'Tiling' }],
};

beforeAll(async () => {
  h = await startHarness();
  provider = mockMessagingProvider({ secret: 's'.repeat(32) });
  const flows = { onboarding, catalogue, domains: DOMAINS };
  app = await buildApp({
    ...h.deps,
    channels: { ...h.channels, whatsapp: provider.channel('whatsapp') },
    messaging: { whatsapp: provider },
    dataKey: DATA_KEY,
    whatsappFlows: flows,
    // Every flow: the sign-ups of both products (a single product's are in whatsapp-flows.test.ts).
    edition: 'combined',
  });
  bot = createWhatsappBot({
    db: h.service.db,
    clock: h.clock,
    sealer: createSealer(DATA_KEY),
    provider,
    ...flows,
    brandName: 'Brand',
    edition: 'combined',
  });
});
afterAll(async () => {
  await app?.close();
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  provider.reset();
  core.drafts.length = 0;
  core.documents.length = 0;
  core.links = 0;
  core.down = false;
  core.linkDown = false;
  core.refuse.clear();
  core.discarded.length = 0;
});

let seq = 0;
/** One customer message through the signed webhook. */
async function send(
  input: { text?: string; replyId?: string; media?: { ref: string; contentType: string } },
  id = `wamid.${(seq += 1)}`,
) {
  const hook = provider.webhook([
    {
      kind: 'inbound',
      channel: 'whatsapp',
      providerMessageId: id,
      from: PHONE,
      text: input.text ?? '',
      at: h.clock.now().toISOString(),
      ...(input.replyId ? { replyId: input.replyId } : {}),
      ...(input.media ? { media: input.media } : {}),
    },
  ]);
  const res = await app.inject({
    method: 'POST',
    url: '/v1/webhooks/messaging/mock',
    payload: hook.body,
    headers: hook.headers,
  });
  expect(res.statusCode).toBe(200);
  return res.json() as { applied: number };
}

const lastReply = () => provider.sent.at(-1)!;
const events = (type: string) =>
  h.service.db.select().from(outboxEvents).where(eq(outboxEvents.type, type));
const flows = () => h.service.db.select().from(whatsappFlows);

describe('the enquiry, the plan’s verify', () => {
  it('asks with reply buttons and lists and publishes one enquiry, not presales messages', async () => {
    await send({ text: 'Enquiry' });
    expect(lastReply()).toMatchObject({ channel: 'session', to: PHONE });
    expect(lastReply().options?.map((o) => o.id)).toEqual([
      'svc:tiling',
      'svc:painting',
      'svc:other',
    ]);
    await send({ text: 'Tiling', replyId: 'svc:tiling' });
    expect(lastReply().options?.map((o) => o.id)).toContain('pt:apartment');
    await send({ text: 'Apartment', replyId: 'pt:apartment' });
    const replay = `wamid.${seq}`;
    // The same provider message again moves nothing (W5).
    expect((await send({ text: 'Apartment', replyId: 'pt:apartment' }, replay)).applied).toBe(0);
    await send({ text: '560038' });
    await send({ text: '₹3–7 lakh', replyId: 'bb:3l_7l' });
    expect(lastReply().body).toMatch(/Our team has your enquiry/);

    const done = await events('comms.conversation.enquiry_completed.v1');
    expect(done).toHaveLength(1);
    expect((done[0]!.envelope as { data: unknown }).data).toMatchObject({
      serviceCode: 'tiling',
      propertyType: 'apartment',
      pincode: '560038',
      budgetBand: '3l_7l',
    });
    expect(await events('comms.conversation.message_received.v1')).toHaveLength(0);
    const [flow] = await flows();
    expect(flow).toMatchObject({
      kind: 'enquiry',
      status: 'completed',
      answers: {},
      secretsEnc: null,
    });

    // Staff see the whole conversation, the bot's messages marked as such.
    const staff = createCommsClient({
      baseUrl: 'http://comms.test',
      fetch: injectFetch(app),
      getToken: () => 'staff-support',
    });
    const list = await staff.GET('/admin/conversations', { params: { query: {} } });
    const thread = await staff.GET('/admin/conversations/{id}', {
      params: { path: { id: list.data!.conversations[0]!.id } },
    });
    const kinds = thread.data!.messages.map((m) => m.authorKind);
    expect(kinds.filter((k) => k === 'bot')).toHaveLength(5);
    expect(kinds.filter((k) => k === 'contact')).toHaveLength(5);
    expect(thread.data!.messages[1]!.body).toContain('• Tiling');
  });

  it('hands a person over to presales when asked, and leaves other messages alone', async () => {
    await send({ text: 'hi there' });
    expect(provider.sent).toHaveLength(0);
    expect(await events('comms.conversation.message_received.v1')).toHaveLength(1);

    await send({ text: 'quote' });
    await send({ text: 'AGENT' });
    expect(lastReply().body).toMatch(/A person from our team/);
    expect(await events('comms.conversation.message_received.v1')).toHaveLength(2);
    expect((await flows())[0]?.status).toBe('escalated');

    // The menu's "Talk to a person" goes the same way; STOP ends a flow quietly.
    await send({ text: 'menu' });
    expect(lastReply().options?.map((o) => o.id)).toContain('human');
    await send({ text: 'Talk to a person', replyId: 'human' });
    expect(await events('comms.conversation.message_received.v1')).toHaveLength(3);
    await send({ text: 'seller' });
    await send({ text: 'stop' });
    expect(lastReply().body).toMatch(/^Stopped/);
    expect((await flows()).map((f) => f.status).sort()).toEqual(['abandoned', 'escalated']);
  });

  it('answers a STOP outside a flow: no more offers on either phone channel (TC-05)', async () => {
    await send({ text: 'STOP' });
    expect(lastReply().body).toMatch(/no more offers from us on SMS or WhatsApp/);
    await send({ text: 'START' });
    expect(lastReply().body).toMatch(/^Offers to this number are allowed again/);
    // Inside a flow, STOP only ends the flow.
    await send({ text: 'vendor' });
    await send({ text: 'stop' });
    expect(lastReply().body).toMatch(/^Stopped/);
  });

  it('switches flows from the menu, and expires an idle flow', async () => {
    await send({ text: 'vendor' });
    await send({ text: 'menu' });
    await send({ text: 'Trade account', replyId: 'start:trade' });
    expect(lastReply().body).toMatch(/trade account application/);
    h.clock.advance(25 * 60 * 60_000);
    expect(await bot.sweep()).toBe(1);
    const statuses = (await flows()).map((f) => f.status).sort();
    expect(statuses).toEqual(['abandoned', 'expired']);
    await send({ text: 'Studio Nine' });
    // No flow takes it now: presales does.
    expect(await events('comms.conversation.message_received.v1')).toHaveLength(1);
  });
});

/** A registered vendor's answers, two documents, then Done. */
async function vendorFlow() {
  await send({ text: 'VENDOR' });
  await send({ text: 'Ravi Tiling Works' });
  await send({ text: 'Proprietorship', replyId: 'bt:proprietorship' });
  await send({ text: 'Ravi Kumar' });
  await send({ text: 'Yes, it has a GSTIN', replyId: 'gst:registered' });
  await send({ text: '29ABCPE1234F1Z5' });
  await send({ text: 'Tiling', replyId: 'tr:tiling' });
  await send({ text: '560038, 560008' });
  await send({ media: { ref: 'media.pan', contentType: 'image/jpeg' } });
  await send({ media: { ref: 'media.gst', contentType: 'application/pdf' } });
  await send({ text: 'Done', replyId: 'docs:done' });
}

describe('an application handed over to the web', () => {
  it('saves the draft with its documents at core-api and sends the one-time link', async () => {
    await vendorFlow();
    expect(lastReply().body).toMatch(/preparing a link/);
    expect((await flows())[0]?.status).toBe('handing_over');
    // A message meanwhile is answered, not taken as an answer.
    await send({ text: 'hello?' });
    expect(lastReply().body).toMatch(/on its way/);

    provider.media.set('media.gst', {
      bytes: new Uint8Array(Buffer.from('%PDF-1.4 test')),
      contentType: 'application/pdf',
    });
    expect(await bot.handOverDue()).toBe(1);
    expect(core.drafts).toEqual([
      {
        kind: 'vendor',
        phone: PHONE,
        conversationRef: expect.stringMatching(/^cnv_/),
        flowRef: expect.stringMatching(/^wfl_/),
        displayName: 'Ravi Tiling Works',
        legalName: 'Ravi Kumar',
        businessType: 'proprietorship',
        gstClassification: 'registered',
        pan: 'ABCPE1234F',
        gstin: '29ABCPE1234F1Z5',
        trades: ['tiling'],
        servicePincodes: ['560038', '560008'],
        profession: null,
      },
    ]);
    expect(core.documents.map((d) => [d.sourceRef, d.contentType])).toEqual([
      ['media.pan', 'image/png'],
      ['media.gst', 'application/pdf'],
    ]);
    expect(lastReply().body).toContain(`https://pro.brand.example/whatsapp/${TOKEN}`);
    expect(lastReply().body).not.toMatch(/could not be saved/);
    const [flow] = await flows();
    expect(flow).toMatchObject({
      status: 'handed_over',
      draftRef: 'obd_01M4T00000000000000000DRF1',
      answers: {},
      secretsEnc: null,
    });
    expect(await bot.handOverDue()).toBe(0);

    // W4: the GSTIN's message is kept masked; no audit row or event carries it.
    const bodies = (
      await h.service.db
        .select()
        .from(conversationMessages)
        .orderBy(asc(conversationMessages.createdAt))
    ).map((m) => m.body);
    expect(bodies).toContain('[GSTIN ending F1Z5]');
    // Nor the legal name (W4).
    expect(bodies).toContain('[legal name]');
    expect(bodies).not.toContain('Ravi Kumar');
    // The link's token is the customer's alone (W3): the inbox keeps it masked.
    expect(bodies.some((b) => b.includes('https://pro.brand.example/whatsapp/•••'))).toBe(true);
    expect(bodies.some((b) => b.includes(TOKEN))).toBe(false);
    const stored = JSON.stringify([
      bodies,
      await h.service.db.select().from(auditLog),
      await h.service.db.select().from(outboxEvents),
    ]);
    expect(stored).not.toContain('ABCPE1234F');
    expect(await events('comms.conversation.message_received.v1')).toHaveLength(0);
  });

  it('sends a seller’s and a trade buyer’s link to their own app, naming refused documents', async () => {
    await send({ text: 'seller' });
    await send({ text: 'Bharath Tiles' });
    await send({ text: 'Private limited', replyId: 'bt:private_limited' });
    await send({ text: 'Same as the name above', replyId: 'same' });
    await send({ text: '29AAACB1234C1Z5' });
    await send({ media: { ref: 'media.big', contentType: 'image/png' } });
    await send({ text: 'done' });
    core.refuse.add('media.big');
    await bot.handOverDue();
    expect(core.drafts[0]).toMatchObject({ kind: 'seller', gstClassification: 'registered' });
    expect(lastReply().body).toContain(`https://seller.brand.example/whatsapp/${TOKEN}`);
    expect(lastReply().body).toMatch(/1 of your documents could not be saved/);

    await send({ text: 'trade' });
    await send({ text: 'Studio Nine' });
    await send({ text: 'LLP', replyId: 'bt:llp' });
    await send({ text: 'same' });
    await send({ text: 'No GSTIN', replyId: 'gst:unregistered' });
    await send({ text: 'AAAFS1234Q' });
    await send({ text: 'Architect', replyId: 'pf:architect' });
    await send({ text: 'skip' });
    await bot.handOverDue();
    expect(core.drafts[1]).toMatchObject({
      kind: 'trade_buyer',
      pan: 'AAAFS1234Q',
      gstin: null,
      profession: 'architect',
    });
    expect(lastReply().body).toContain(`https://brand.example/account/trade/whatsapp/${TOKEN}`);
  });

  it('retries while core-api is down, then ends the flow with an apology', async () => {
    await vendorFlow();
    core.down = true;
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect(await bot.handOverDue()).toBe(1);
      // Not before its backoff.
      expect(await bot.handOverDue()).toBe(0);
      h.clock.advance(30_000 * 2 ** attempt);
    }
    const [flow] = await flows();
    expect(flow).toMatchObject({ status: 'failed', attempts: 5, secretsEnc: null, answers: {} });
    expect(flow?.lastError).toBe('draft save failed: HTTP 503');
    expect(lastReply().body).toMatch(/could not prepare your link/);
  });

  it('recovers when core-api comes back', async () => {
    await vendorFlow();
    core.down = true;
    await bot.handOverDue();
    core.down = false;
    h.clock.advance(31_000);
    await bot.handOverDue();
    expect((await flows())[0]?.status).toBe('handed_over');
  });

  it('cannot send the link once the window has closed', async () => {
    await vendorFlow();
    h.clock.advance(24 * 60 * 60_000);
    await bot.handOverDue();
    const [flow] = await flows();
    expect(flow?.status).toBe('failed');
    // Checked before anything reaches core-api.
    expect(core.drafts).toHaveLength(0);
    expect(core.links).toBe(0);
  });

  it('stops on STOP while the link is prepared, and discards a draft already saved', async () => {
    await vendorFlow();
    await send({ text: 'STOP' });
    expect(lastReply().body).toMatch(/^Stopped/);
    expect((await flows())[0]).toMatchObject({
      status: 'abandoned',
      answers: {},
      secretsEnc: null,
    });
    expect(await bot.handOverDue()).toBe(0);
    expect(core.drafts).toHaveLength(0);

    // Saved at core-api, then the link step failed; then STOP: the draft is discarded.
    await send({ text: 'seller' });
    await send({ text: 'Bharath Tiles' });
    await send({ text: 'Private limited', replyId: 'bt:private_limited' });
    await send({ text: 'same' });
    await send({ text: '29AAACB1234C1Z5' });
    await send({ text: 'done' });
    core.linkDown = true;
    await bot.handOverDue();
    expect(core.drafts).toHaveLength(1);
    await send({ text: 'stop' });
    expect(await bot.discardDue()).toBe(1);
    expect(core.discarded).toEqual(['obd_01M4T00000000000000000DRF1']);
    expect(await bot.discardDue()).toBe(0);
  });

  it('discards the draft and apologises once when the hand-over gives up', async () => {
    await vendorFlow();
    core.linkDown = true;
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await bot.handOverDue();
      h.clock.advance(30_000 * 2 ** attempt);
    }
    expect((await flows())[0]?.status).toBe('failed');
    const apologies = provider.sent.filter((m) => /could not prepare your link/.test(m.body));
    expect(apologies).toHaveLength(1);
    expect(await bot.discardDue()).toBe(1);
    expect(core.discarded).toEqual(['obd_01M4T00000000000000000DRF1']);
  });
});

describe('concurrency and entry words (review fixes)', () => {
  it('takes two entry words sent at once, both kept and one flow open', async () => {
    const results = await Promise.all([send({ text: 'enquiry' }), send({ text: 'vendor' })]);
    expect(results.map((r) => r.applied)).toEqual([1, 1]);
    const inbound = (await h.service.db.select().from(conversationMessages)).filter(
      (m) => m.direction === 'in',
    );
    expect(inbound).toHaveLength(2);
    const open = (await flows()).filter((f) => f.status === 'active');
    expect(open).toHaveLength(1);
  });

  it('switches flow on another entry word, unless the question asks for a name', async () => {
    await send({ text: 'vendor' });
    // At the name question, "SELLER" is the business's name.
    await send({ text: 'SELLER' });
    expect(lastReply().body).toMatch(/What kind of business/);
    // At a choice, another entry word starts that flow.
    await send({ text: 'trade' });
    expect(lastReply().body).toMatch(/trade account application/);
    expect((await flows()).map((f) => [f.kind, f.status]).sort()).toEqual([
      ['trade', 'active'],
      ['vendor', 'abandoned'],
    ]);
  });
});
