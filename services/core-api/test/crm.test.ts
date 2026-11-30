// The CRM through the API and its events (docs/design/crm.md L1–L6): the plan's verify (a
// WhatsApp message and a web form from one number make one lead; first-response breaches alarm),
// concurrency, the pipeline, assignment, masking and permissions.
import { Writable } from 'node:stream';
import { auditLog } from '@platform/db-kit';
import { createLogger } from '@platform/kernel/logger';
import { consumeEvent } from '@platform/outbox';
import { newId } from '@platform/kernel';
import { PRIVACY_NOTICE_VERSION } from '@platform/contracts/policies';
import { eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { crmServiceFor } from '../src/crm-wiring';
import { crmLeads, outboxEvents } from './schema';
import type { CrmService } from '../src/modules/crm';
import { startHarness, type Harness } from './harness';

let h: Harness;
let crm: CrmService;

beforeAll(async () => {
  h = await startHarness();
  crm = crmServiceFor({ db: h.service.db, clock: h.clock, crm: h.crm, video: h.video });
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  // 11:30 IST on a Tuesday: inside business hours.
  await crm.setAgent({ userId: AGENT, name: 'Asha Presales', active: true, cities: ['Bengaluru'] });
});

const AGENT = 'usr_01M4T000000000000000AGENT1';
const admin = () => h.client('staff-admin');
const support = () => h.client('staff-support');
const CONVERSATION = 'cnv_01M4T0000000000000000CNV01';

/** The public form, from `address` when given (the limit is per address; its test has its own). */
const form = (over: Record<string, unknown> = {}, address?: string) =>
  h.client().POST('/v1/leads', {
    ...(address ? { headers: { 'x-forwarded-for': address } } : {}),
    body: {
      name: 'Priya Rao',
      phone: '+91 99000 00001',
      email: 'priya@example.com',
      serviceCode: 'tiling',
      city: 'Bengaluru',
      message: 'Bathroom floor and walls, about 80 sq ft.',
      consent: true,
      attribution: {
        first: {
          source: 'google',
          medium: 'cpc',
          campaign: 'blr-tiling',
          term: null,
          content: null,
          clickId: null,
          referrerHost: null,
          landingPath: '/services/tiling',
          at: h.clock.now().toISOString(),
        },
        last: {
          source: 'google',
          medium: 'cpc',
          campaign: 'blr-tiling',
          term: null,
          content: null,
          clickId: null,
          referrerHost: null,
          landingPath: '/services/tiling',
          at: h.clock.now().toISOString(),
        },
      },
      ...over,
    } as never,
  });

/** Comms publishing an inbound message, as the core-api consumer receives it. */
async function whatsapp(
  messageId: string,
  phone = '+919900000001',
  body = 'Hi, can you tile my bathroom?',
) {
  h.conversations.set(CONVERSATION, {
    channel: 'whatsapp',
    phone,
    latestInbound: { id: messageId, body },
  });
  await crm.handleEvent({
    id: newId('evt'),
    type: 'comms.conversation.message_received.v1',
    occurredAt: h.clock.now().toISOString(),
    producer: 'comms',
    data: { conversationId: CONVERSATION, messageId, channel: 'whatsapp' },
  });
}

const leads = () => h.service.db.select().from(crmLeads);

/**
 * A web lead without the public endpoint, whose rate limit (L6) is per address and outlives one
 * test; only the tests about the form itself post it.
 */
const webLead = (phone: string) =>
  crm.ingest(
    { channel: 'web_form', name: 'Priya Rao', phone, serviceCode: 'tiling', city: 'Bengaluru' },
    { type: 'system' },
  );

describe('one inbox, one lead per number (L1), the plan’s verify', () => {
  it('joins a WhatsApp message and a web form from the same number into one lead', async () => {
    await whatsapp('cmg_01M4T000000000000000000001');
    expect((await form()).response.status).toBe(202);
    const all = await leads();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      status: 'new',
      source: 'whatsapp',
      channels: ['whatsapp', 'web_form'],
      name: 'Priya Rao',
      serviceCode: 'tiling',
      city: 'Bengaluru',
      assignedTo: AGENT,
    });
    expect(all[0]?.attribution).toMatchObject({ last: { campaign: 'blr-tiling' } });
    // The form's tick joins the lead with its notice (compliance.md K5).
    expect(all[0]?.contactNoticeVersion).toBe(PRIVACY_NOTICE_VERSION);
    const created = await h.service.db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.type, 'crm.lead.created.v1'));
    expect(created).toHaveLength(1);

    // The same message delivered twice adds nothing.
    await whatsapp('cmg_01M4T000000000000000000001');
    const view = await admin().GET('/admin/crm/leads/{id}', {
      params: { path: { id: all[0]!.id } },
    });
    expect(view.data?.activities.map((a) => a.kind)).toEqual(['inbound_message', 'form']);
    expect(view.data?.lead).toMatchObject({ phone: '+919900000001', email: 'priya@example.com' });
  });

  it('makes one lead when a form and a message arrive at the same moment', async () => {
    await Promise.all([
      form(),
      whatsapp('cmg_01M4T000000000000000000002'),
      form({ name: 'P. Rao' }),
    ]);
    expect(await leads()).toHaveLength(1);
  });

  it('opens a new lead once the earlier one is closed, and keeps reopening from clashing', async () => {
    await form();
    const [first] = await leads();
    await admin().POST('/admin/crm/leads/{id}/status', {
      params: { path: { id: first!.id } },
      body: { status: 'lost', reason: 'Chose another contractor' },
    });
    await form();
    expect((await leads()).map((l) => l.status).sort()).toEqual(['lost', 'new']);
    const reopen = await admin().POST('/admin/crm/leads/{id}/status', {
      params: { path: { id: first!.id } },
      body: { status: 'new' },
    });
    expect(reopen.error?.error.code).toBe('LEAD_OPEN_ELSEWHERE');
  });

  it('takes only consented, human, valid submissions (L6)', async () => {
    expect((await form({ consent: false })).response.status).toBe(400);
    // A bot's submission looks accepted but is dropped.
    expect((await form({ website: 'http://spam.example' })).response.status).toBe(202);
    expect((await form({ phone: '+910000000000' })).error?.error.code).toBe('PHONE_INVALID');
    expect(await leads()).toHaveLength(0);
  });
});

describe('first response (L3, L4), the plan’s verify', () => {
  it('alarms once when nobody answers by the deadline', async () => {
    await webLead('+919900000001');
    const [lead] = await leads();
    expect(lead?.firstResponseDueAt.toISOString()).toBe('2026-10-13T06:15:00.000Z');
    h.clock.advance(14 * 60_000);
    expect(await crm.sweepSla()).toBe(0);
    h.clock.advance(60_000);
    expect(await crm.sweepSla()).toBe(1);
    expect(await crm.sweepSla()).toBe(0);
    expect(h.breaches).toEqual([lead!.id]);
    const events = await h.service.db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.type, 'crm.lead.sla_breached.v1'));
    expect(events.map((e) => (e.envelope as { data: unknown }).data)).toEqual([
      { leadId: lead!.id, assignedTo: AGENT, dueAt: '2026-10-13T06:15:00.000Z' },
    ]);
    const overdue = await support().GET('/admin/crm/leads', {
      params: { query: { overdue: 'true' } },
    });
    expect(overdue.data?.leads.map((l) => l.id)).toEqual([lead!.id]);
  });

  it('stops the clock on a reply in the Comms inbox, a logged call, or a pipeline move', async () => {
    await whatsapp('cmg_01M4T000000000000000000003');
    await crm.handleEvent({
      id: newId('evt'),
      type: 'comms.conversation.replied.v1',
      occurredAt: h.clock.now().toISOString(),
      producer: 'comms',
      data: {
        conversationId: CONVERSATION,
        messageId: 'cmg_01M4T000000000000000000004',
        staffId: AGENT,
      },
    });
    await webLead('+919900000005');
    const byPhone = async (n: string) => (await leads()).find((l) => crm.phoneOf(l, true) === n)!;
    const other = await byPhone('+919900000005');
    await admin().POST('/admin/crm/leads/{id}/activities', {
      params: { path: { id: other.id } },
      body: { kind: 'call', summary: 'Called back; site visit next week.' },
    });
    await webLead('+919900000006');
    const third = await byPhone('+919900000006');
    await admin().POST('/admin/crm/leads/{id}/status', {
      params: { path: { id: third.id } },
      body: { status: 'contacted' },
    });
    await webLead('+919900000007');
    const noted = await byPhone('+919900000007');
    await admin().POST('/admin/crm/leads/{id}/activities', {
      params: { path: { id: noted.id } },
      body: { kind: 'note', summary: 'Internal note only.' },
    });

    h.clock.advance(60 * 60_000);
    expect(await crm.sweepSla()).toBe(1);
    expect(h.breaches).toEqual([noted.id]);
    const answered = await leads();
    expect(answered.filter((l) => l.firstRespondedAt).length).toBe(3);
  });
});

describe('event order and redelivery (review fixes)', () => {
  it('counts a reply that arrives before its message’s event, without a false alarm', async () => {
    h.conversations.set(CONVERSATION, {
      channel: 'whatsapp',
      phone: '+919900000001',
      latestInbound: { id: 'cmg_01M4T000000000000000000010', body: 'Need a painter' },
    });
    await crm.handleEvent({
      id: newId('evt'),
      type: 'comms.conversation.replied.v1',
      occurredAt: h.clock.now().toISOString(),
      producer: 'comms',
      data: {
        conversationId: CONVERSATION,
        messageId: 'cmg_01M4T000000000000000000011',
        staffId: AGENT,
      },
    });
    // The message's own event arrives late and adds nothing.
    await whatsapp('cmg_01M4T000000000000000000010', '+919900000001', 'Need a painter');
    const [lead] = await leads();
    expect(lead?.firstRespondedAt).not.toBeNull();
    const view = await admin().GET('/admin/crm/leads/{id}', {
      params: { path: { id: lead!.id } },
    });
    expect(view.data?.activities.map((a) => [a.kind, a.summary])).toEqual([
      ['inbound_message', 'Need a painter'],
      ['reply', null],
    ]);
    h.clock.advance(60 * 60_000);
    expect(await crm.sweepSla()).toBe(0);
  });

  it('keeps an older message’s text off a later message, and ignores a redelivery after closing', async () => {
    // The thread's latest message is a newer one than the event names.
    h.conversations.set(CONVERSATION, {
      channel: 'whatsapp',
      phone: '+919900000001',
      latestInbound: { id: 'cmg_01M4T000000000000000000013', body: 'Second message' },
    });
    await crm.handleEvent({
      id: newId('evt'),
      type: 'comms.conversation.message_received.v1',
      occurredAt: h.clock.now().toISOString(),
      producer: 'comms',
      data: {
        conversationId: CONVERSATION,
        messageId: 'cmg_01M4T000000000000000000012',
        channel: 'whatsapp',
      },
    });
    const [lead] = await leads();
    const first = await admin().GET('/admin/crm/leads/{id}', {
      params: { path: { id: lead!.id } },
    });
    expect(first.data?.activities[0]?.summary).toBeNull();
    await admin().POST('/admin/crm/leads/{id}/status', {
      params: { path: { id: lead!.id } },
      body: { status: 'junk', reason: 'Wrong number' },
    });
    await whatsapp('cmg_01M4T000000000000000000012');
    expect((await leads()).map((l) => l.status)).toEqual(['junk']);
  });
});

describe('the inbox pattern', () => {
  it('commits a message’s lead with the consumed-event record, or neither', async () => {
    h.conversations.set(CONVERSATION, {
      channel: 'whatsapp',
      phone: '+919900000001',
      latestInbound: { id: 'cmg_01M4T000000000000000000020', body: 'Hello' },
    });
    const raw = {
      id: newId('evt'),
      type: 'comms.conversation.message_received.v1',
      occurredAt: h.clock.now().toISOString(),
      producer: 'comms',
      data: {
        conversationId: CONVERSATION,
        messageId: 'cmg_01M4T000000000000000000020',
        channel: 'whatsapp',
      },
    };
    const consume = (fail: boolean) =>
      consumeEvent(h.service.db, {
        consumer: 'core-api',
        raw,
        prepare: (event) => crm.prepareEvent(event),
        handle: async (event, tx, thread) => {
          await crm.handleEvent(event, { tx, thread });
          if (fail) throw new Error('later step failed');
        },
      });
    await expect(consume(true)).rejects.toThrow('later step failed');
    expect(await leads()).toHaveLength(0);
    expect(await consume(false)).toBe('handled');
    expect(await leads()).toHaveLength(1);
    expect(await consume(false)).toBe('duplicate');
  });
});

describe('Ops', () => {
  it('records calls and walk-ins, reassigns, closes with a reason, and audits each move', async () => {
    const walkIn = await admin().POST('/admin/crm/leads', {
      body: { channel: 'walk_in', name: 'Ravi', phone: '9900000008', city: 'Pune' },
    });
    expect(walkIn.data?.lead).toMatchObject({ source: 'walk_in', assignedTo: AGENT });
    const id = walkIn.data!.lead.id;
    const call = await admin().POST('/admin/crm/leads', {
      body: { channel: 'call', phone: '9900000009' },
    });
    expect(call.data?.lead.firstRespondedAt).not.toBeNull();

    const reassigned = await admin().POST('/admin/crm/leads/{id}/assign', {
      params: { path: { id } },
      body: { agent: 'usr_01M4T000000000000000AGENT2' },
    });
    expect(reassigned.data?.lead.assignedTo).toBe('usr_01M4T000000000000000AGENT2');
    const noReason = await admin().POST('/admin/crm/leads/{id}/status', {
      params: { path: { id } },
      body: { status: 'junk' },
    });
    expect(noReason.error?.error.code).toBe('REASON_REQUIRED');
    const skip = await admin().POST('/admin/crm/leads/{id}/status', {
      params: { path: { id } },
      body: { status: 'won' },
    });
    expect(skip.error?.error.code).toBe('INVALID_TRANSITION');
    await admin().PUT('/admin/crm/leads/{id}/qualification', {
      params: { path: { id } },
      body: {
        budgetBand: 'under_1l',
        timeline: 'now',
        propertyType: 'apartment',
        services: ['tiling'],
        brief: 'Kitchen backsplash only, about 20 sq ft.',
      },
    });
    await admin().POST('/admin/crm/leads/{id}/status', {
      params: { path: { id } },
      body: { status: 'qualified' },
    });
    expect((await support().GET('/admin/crm/pipeline')).data?.stages).toEqual({
      new: 1,
      qualified: 1,
    });
    const audit = await h.service.db
      .select()
      .from(auditLog)
      .where(like(auditLog.action, 'crm.lead.%'));
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'crm.lead.created',
        'crm.lead.assigned',
        'crm.lead.status_changed',
        'crm.lead.call_logged',
      ]),
    );
    // Personal data never reaches the audit log in clear.
    expect(JSON.stringify(audit)).not.toContain('9900000008');
  });

  it('masks the number for read-only staff, and keeps the CRM to staff', async () => {
    await webLead('+919900000001');
    const [lead] = await leads();
    const view = await support().GET('/admin/crm/leads/{id}', {
      params: { path: { id: lead!.id } },
    });
    expect(view.data?.lead).toMatchObject({ phone: '+91 ••••• •0001', email: null });
    expect(
      (await h.client('org-owner').GET('/admin/crm/leads', { params: { query: {} } })).response
        .status,
    ).toBe(403);
    expect(
      (await support().POST('/admin/crm/leads', { body: { channel: 'call', phone: '9900000010' } }))
        .response.status,
    ).toBe(403);
    const agents = await admin().PUT('/admin/crm/agents', {
      body: { userId: AGENT, name: 'Asha', active: false, cities: [] },
    });
    expect(agents.data?.active).toBe(false);
    expect((await support().GET('/admin/crm/agents')).data?.agents).toHaveLength(1);
    await webLead('+919900000011');
    const unassigned = (await leads()).find((l) => l.id !== lead!.id);
    expect(unassigned?.assignedTo).toBeNull();
  });
});

describe('the public form (L6)', () => {
  it('is rate limited per address', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      statuses.push((await form({}, '203.0.113.77')).response.status);
    }
    expect(statuses).toContain(429);
  });
});

describe('personal data in error logs', () => {
  it('writes a real database failure with its code and constraint but none of its values', async () => {
    await webLead('+919900000001');
    const [lead] = await leads();
    // A second open lead for the number breaks L1's index, with personal data in the statement.
    const failure = await h.service.db
      .insert(crmLeads)
      .values({ ...lead!, id: 'led_01M4T0000000000000000DUP01', name: 'Secret Person' })
      .catch((error: unknown) => error);
    expect(String(failure)).toContain('Secret Person');

    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, done) {
        lines.push(String(chunk));
        done();
      },
    });
    createLogger({ service: 'core-api', destination: stream }).error(
      { err: failure },
      'unhandled error',
    );
    expect(lines[0]).not.toContain('Secret Person');
    expect(lines[0]).not.toContain(lead!.phoneHash);
    expect(lines[0]).toContain('crm_leads_open_phone_uq');
    expect(lines[0]).toContain('23505');
  });
});

describe('the visitor’s consent to be called (compliance.md K5)', () => {
  it('is recorded with the time and the notice from the form, and never from other channels', async () => {
    await crm.ingest({ channel: 'call', phone: '+91 99000 00001' }, { type: 'system' });
    const [called] = await h.service.db.select().from(crmLeads);
    expect(called).toMatchObject({ contactConsentAt: null, contactNoticeVersion: null });

    // The same number fills in the form: the open lead now holds the consent.
    await crm.ingest(
      { channel: 'web_form', phone: '+91 99000 00001', name: 'Priya Rao', contactConsent: true },
      { type: 'system' },
    );
    const [lead] = await h.service.db.select().from(crmLeads);
    expect(lead?.id).toBe(called?.id);
    expect(lead?.contactNoticeVersion).toBe(PRIVACY_NOTICE_VERSION);
    expect(lead?.contactConsentAt).toEqual(h.clock.now());
  });

  it('keeps the first consent time and first touch when another form joins the lead (SVC-27)', async () => {
    const touch = (campaign: string, at: Date) => ({
      source: 'google',
      medium: 'cpc',
      campaign,
      term: null,
      content: null,
      clickId: null,
      referrerHost: null,
      landingPath: '/services/tiling',
      at: at.toISOString(),
    });
    const first = h.clock.now();
    const submit = (name: string, attribution: Record<string, unknown>) =>
      crm.ingest(
        { channel: 'web_form', phone: '+91 99000 00001', name, contactConsent: true, attribution },
        { type: 'system' },
      );
    await submit('Priya Rao', {
      first: touch('blr-tiling', first),
      last: touch('blr-tiling', first),
    });
    h.clock.set(new Date(first.getTime() + 3_600_000));
    const later = h.clock.now();
    await submit('Anyone', { first: touch('other', later), last: touch('blr-bathrooms', later) });

    const [lead] = await leads();
    expect(lead?.contactConsentAt).toEqual(first);
    expect(lead?.attribution).toMatchObject({
      first: { campaign: 'blr-tiling' },
      last: { campaign: 'blr-bathrooms' },
    });
    // Each consent is its own record, with its time and notice.
    const consents = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'crm.lead.contact_consented'))
      .orderBy(auditLog.createdAt);
    const recorded = { noticeVersion: PRIVACY_NOTICE_VERSION, channel: 'web_form' };
    expect(consents.map((c) => [c.createdAt, c.after])).toEqual([
      [first, recorded],
      [later, recorded],
    ]);
  });
});

describe('the audit log of a closed lead (SVC-25)', () => {
  it('keeps the length of the reason, not its words', async () => {
    const { lead } = await webLead('+919900000011');
    await crm.transition(lead.id, 'junk', 'Wrong number, Mr Rao says', { type: 'system' });
    const [changed] = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'crm.lead.status_changed'));
    expect(changed?.after).toEqual({ from: 'new', to: 'junk', reasonLength: 25 });
  });
});

describe('the inbox pages (crm.md §5)', () => {
  it('pages fifty at a time, with each lead’s latest activity and consent time', async () => {
    for (let i = 0; i < 52; i += 1) {
      const made = await admin().POST('/admin/crm/leads', {
        body: { channel: 'walk_in', phone: `98000${String(i).padStart(5, '0')}`, city: 'Pune' },
      });
      expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    }
    const first = await admin().GET('/admin/crm/leads');
    expect(first.data?.leads).toHaveLength(50);
    expect(first.data?.nextCursor).toBe('50');
    const second = await admin().GET('/admin/crm/leads', {
      params: { query: { cursor: first.data!.nextCursor! } },
    });
    expect(second.data?.leads).toHaveLength(2);
    expect(second.data?.nextCursor).toBeNull();
    const ids = new Set([...first.data!.leads, ...second.data!.leads].map((l) => l.id));
    expect(ids.size).toBe(52);
    // A logged note is the lead's latest activity, in the list and on its page.
    const one = second.data!.leads[0]!;
    await admin().POST('/admin/crm/leads/{id}/activities', {
      params: { path: { id: one.id } },
      body: { kind: 'note', summary: 'Asked for a callback tomorrow.' },
    });
    const view = await admin().GET('/admin/crm/leads/{id}', { params: { path: { id: one.id } } });
    expect(view.data?.lead.lastActivityAt).not.toBeNull();
    expect(view.data?.lead.lastActivityAt).toBe(view.data?.activities.at(-1)?.at);
    // A call or note can move the lead between pages: read both again.
    const pageOne = await admin().GET('/admin/crm/leads');
    const pageTwo = await admin().GET('/admin/crm/leads', { params: { query: { cursor: '50' } } });
    const listed = [...(pageOne.data?.leads ?? []), ...(pageTwo.data?.leads ?? [])].find(
      (l) => l.id === one.id,
    );
    expect(listed?.lastActivityAt ?? null).toBe(view.data?.lead.lastActivityAt);
    // A walk-in gave no web consent.
    expect(view.data?.lead.contactConsentAt).toBeNull();
  });
});

describe('an event RSVP (trade-events.md E2, R2-63)', () => {
  it('becomes a lead with its event as the campaign, and the same number keeps one lead', async () => {
    const touch = (campaign: string, source = 'event', medium: string | null = 'rsvp') => ({
      source,
      medium,
      campaign,
      term: null,
      content: null,
      clickId: null,
      referrerHost: null,
      landingPath: `/trade/events/${campaign.replace('event:', '')}`,
      at: h.clock.now().toISOString(),
    });
    // A visitor who came from an ad, then RSVPs: the event is the latest campaign.
    const first = touch('blr-tiling', 'google', 'cpc');
    const rsvp = await form({
      serviceCode: undefined,
      message: 'RSVP: Tile launch evening on 30 Oct (business: Rao Interiors)',
      attribution: { first, last: touch('event:tile-launch-blr') },
    });
    expect(rsvp.response.status, JSON.stringify(rsvp.error)).toBe(202);
    const [lead] = await leads();
    expect(lead!.attribution).toMatchObject({
      first: { campaign: 'blr-tiling' },
      last: { source: 'event', medium: 'rsvp', campaign: 'event:tile-launch-blr' },
    });
    // A second RSVP from the number joins its lead; the newer event is its campaign now.
    await form({ attribution: { first, last: touch('event:design-week') } });
    const rows = await leads();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.attribution).toMatchObject({
      first: { campaign: 'blr-tiling' },
      last: { campaign: 'event:design-week' },
    });
  });
});
