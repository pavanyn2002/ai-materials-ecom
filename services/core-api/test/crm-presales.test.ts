// CRM slice C (docs/design/crm.md §11): qualification (L7), follow-ups, scripts and quick replies,
// booking through Scheduling, and the ad lead-form and call-tracking webhooks.
import { auditLog } from '@platform/db-kit';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { crmServiceFor } from '../src/crm-wiring';
import { crmLeads, idempotencyKeys, schedulingBookings } from './schema';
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
});

const AGENT = 'usr_01M4T000000000000000AGENT1';
const CUSTOMER = 'usr_01M4T000000000000000CSTMR1';
const admin = () => h.client('staff-admin');
const support = () => h.client('staff-support');

const QUALIFICATION = {
  budgetBand: '1l_3l' as const,
  timeline: 'within_1m' as const,
  propertyType: 'apartment' as const,
  services: ['tiling'],
  brief: 'Two bathrooms, floor and walls; tiles chosen; wants it done before Diwali.',
};
const ADDRESS = 'adr_01M4T00000000000000000ADR1';

async function lead(phone = '+919900000001') {
  const { lead } = await crm.ingest(
    { channel: 'web_form', name: 'Priya Rao', phone, city: 'Bengaluru' },
    { type: 'system' },
  );
  return lead.id;
}

const params = (id: string) => ({ params: { path: { id } } });

/** A presales calendar open 09:00–18:00 IST every day. */
async function calendar(ref = AGENT) {
  const created = await admin().POST('/admin/scheduling/resources', {
    body: { kind: 'staff', ref, name: 'Presales', skills: ['consult', 'site_visit'] },
  });
  expect(created.response.status, JSON.stringify(created.error)).toBe(201);
  const hours = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    startMinute: 540,
    endMinute: 1080,
  }));
  await admin().PUT('/admin/scheduling/resources/{id}/hours', {
    ...params(created.data!.id),
    body: { hours },
  });
  return created.data!.id;
}

describe('qualification (L7)', () => {
  it('is needed before a lead is qualified, and keeps the brief from read-only staff', async () => {
    const id = await lead();
    const early = await admin().POST('/admin/crm/leads/{id}/status', {
      ...params(id),
      body: { status: 'qualified' },
    });
    expect(early.error?.error.code).toBe('QUALIFICATION_REQUIRED');
    const saved = await admin().PUT('/admin/crm/leads/{id}/qualification', {
      ...params(id),
      body: QUALIFICATION,
    });
    expect(saved.data?.lead.qualification).toEqual(QUALIFICATION);
    const moved = await admin().POST('/admin/crm/leads/{id}/status', {
      ...params(id),
      body: { status: 'qualified' },
    });
    expect(moved.data?.lead.status).toBe('qualified');
    const masked = await support().GET('/admin/crm/leads/{id}', params(id));
    expect(masked.data?.lead.qualification).toEqual({
      budgetBand: '1l_3l',
      timeline: 'within_1m',
      propertyType: 'apartment',
      services: ['tiling'],
    });
    const audit = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'crm.lead.qualified'));
    expect(JSON.stringify(audit)).not.toContain('Diwali');
  });

  it('cannot be changed on a closed lead', async () => {
    const id = await lead();
    await admin().POST('/admin/crm/leads/{id}/status', {
      ...params(id),
      body: { status: 'junk', reason: 'Test submission' },
    });
    const late = await admin().PUT('/admin/crm/leads/{id}/qualification', {
      ...params(id),
      body: QUALIFICATION,
    });
    expect(late.error?.error.code).toBe('LEAD_CLOSED');
  });
});

describe('follow-ups', () => {
  it('come due in order, and a logged call or closing the lead clears them', async () => {
    const [a, b, c] = [await lead(), await lead('+919900000002'), await lead('+919900000003')];
    const at = (minutes: number) =>
      new Date(h.clock.now().getTime() + minutes * 60_000).toISOString();
    for (const [id, minutes] of [
      [a, 60],
      [b, 30],
      [c, 600],
    ] as const) {
      const set = await admin().PUT('/admin/crm/leads/{id}/follow-up', {
        ...params(id),
        body: { at: at(minutes), note: 'Call back after site measurement' },
      });
      expect(set.data?.lead.nextFollowUpAt).toBe(at(minutes));
    }
    const past = await admin().PUT('/admin/crm/leads/{id}/follow-up', {
      ...params(a),
      body: { at: at(-5) },
    });
    expect(past.error?.error.code).toBe('FOLLOW_UP_OUT_OF_RANGE');
    expect(
      (
        await admin().PUT('/admin/crm/leads/{id}/follow-up', {
          ...params(a),
          body: { at: at(91 * 24 * 60) },
        })
      ).error?.error.code,
    ).toBe('FOLLOW_UP_OUT_OF_RANGE');

    h.clock.advance(61 * 60_000);
    const due = async () =>
      (
        await support().GET('/admin/crm/leads', { params: { query: { followUpDue: 'true' } } })
      ).data?.leads.map((l) => l.id);
    expect(await due()).toEqual([b, a]);
    await admin().POST('/admin/crm/leads/{id}/activities', {
      ...params(b),
      body: { kind: 'call', summary: 'Measured; quote next week.' },
    });
    await admin().POST('/admin/crm/leads/{id}/status', {
      ...params(a),
      body: { status: 'lost', reason: 'Went with a local contractor' },
    });
    expect(await due()).toEqual([]);
    const cleared = await admin().PUT('/admin/crm/leads/{id}/follow-up', {
      ...params(c),
      body: { at: null },
    });
    expect(cleared.data?.lead.nextFollowUpAt).toBeNull();
  });
});

describe('scripts and quick replies', () => {
  it('are kept by admins, read by agents, and filtered by kind and service', async () => {
    const script = await admin().POST('/admin/crm/snippets', {
      body: {
        kind: 'script',
        title: 'Tiling qualification',
        body: 'Ask the area, the tile size and whether old tiles come off.',
        serviceCode: 'tiling',
        active: true,
      },
    });
    expect(script.response.status).toBe(201);
    await admin().POST('/admin/crm/snippets', {
      body: {
        kind: 'quick_reply',
        title: 'Greeting',
        body: 'Thanks for writing to us. An expert will call you shortly.',
        serviceCode: null,
        active: true,
      },
    });
    await admin().POST('/admin/crm/snippets', {
      body: {
        kind: 'script',
        title: 'Painting qualification',
        body: 'Ask the rooms, the finish and the move-in date.',
        serviceCode: 'painting',
        active: true,
      },
    });
    const tiling = await support().GET('/admin/crm/snippets', {
      params: { query: { serviceCode: 'tiling' } },
    });
    expect(tiling.data?.snippets.map((s) => s.title)).toEqual(['Greeting', 'Tiling qualification']);
    const replies = await support().GET('/admin/crm/snippets', {
      params: { query: { kind: 'quick_reply' } },
    });
    expect(replies.data?.snippets).toHaveLength(1);

    const retired = await admin().PUT('/admin/crm/snippets/{id}', {
      params: { path: { id: script.data!.id } },
      body: { ...script.data!, active: false },
    });
    expect(retired.data?.active).toBe(false);
    const missing = await admin().PUT('/admin/crm/snippets/{id}', {
      params: { path: { id: 'snp_01M4T000000000000000000000' } },
      body: { ...script.data!, active: false },
    });
    expect(missing.response.status).toBe(404);
    const denied = await support().POST('/admin/crm/snippets', {
      body: { kind: 'script', title: 'X1', body: 'Body', serviceCode: null, active: true },
    });
    expect(denied.response.status).toBe(403);
  });
});

describe('booking through Scheduling', () => {
  it('books a qualified lead’s consultation and site visit and moves it along', async () => {
    const resourceId = await calendar();
    const id = await lead();
    const tomorrow = (hhmm: string) => new Date(`2026-10-14T${hhmm}:00+05:30`).toISOString();
    const unqualified = await admin().POST('/admin/crm/leads/{id}/bookings', {
      ...params(id),
      body: { type: 'consult', startsAt: tomorrow('10:00'), userId: CUSTOMER },
    });
    expect(unqualified.error?.error.code).toBe('QUALIFICATION_REQUIRED');

    await admin().PUT('/admin/crm/leads/{id}/qualification', {
      ...params(id),
      body: QUALIFICATION,
    });
    // A qualification alone is not enough: the lead must be qualified (L7).
    const early = await admin().POST('/admin/crm/leads/{id}/bookings', {
      ...params(id),
      body: { type: 'consult', startsAt: tomorrow('10:00'), userId: CUSTOMER },
    });
    expect(early.error?.error.code).toBe('QUALIFICATION_REQUIRED');
    await admin().POST('/admin/crm/leads/{id}/status', {
      ...params(id),
      body: { status: 'qualified' },
    });
    const consult = await admin().POST('/admin/crm/leads/{id}/bookings', {
      ...params(id),
      body: { type: 'consult', startsAt: tomorrow('10:00'), userId: CUSTOMER },
    });
    expect(consult.response.status, JSON.stringify(consult.error)).toBe(201);
    expect(consult.data?.lead).toMatchObject({ status: 'consult_booked', userId: CUSTOMER });

    const [booking] = await h.service.db
      .select()
      .from(schedulingBookings)
      .where(eq(schedulingBookings.id, consult.data!.bookingId));
    expect(booking).toMatchObject({ contextRef: id, subjectKind: 'user', subjectRef: CUSTOMER });

    const visit = await admin().POST('/admin/crm/leads/{id}/bookings', {
      ...params(id),
      body: {
        type: 'site_visit',
        startsAt: tomorrow('14:00'),
        userId: CUSTOMER,
        resourceId,
        locationRef: ADDRESS,
      },
    });
    expect(visit.response.status, JSON.stringify(visit.error)).toBe(201);
    expect(visit.data?.lead.status).toBe('inspection_booked');

    // A second site visit while one is upcoming: reschedule that one instead.
    const again = await admin().POST('/admin/crm/leads/{id}/bookings', {
      ...params(id),
      body: {
        type: 'site_visit',
        startsAt: tomorrow('16:00'),
        userId: CUSTOMER,
        resourceId,
        locationRef: ADDRESS,
      },
    });
    expect(again.error?.error.code).toBe('LEAD_ALREADY_BOOKED');
    const view = await admin().GET('/admin/crm/leads/{id}', params(id));
    expect(view.data?.activities.filter((a) => a.kind === 'booking')).toHaveLength(2);
  });
});

describe('double clicks', () => {
  const qualifiedLead = async () => {
    const id = await lead();
    await admin().PUT('/admin/crm/leads/{id}/qualification', {
      ...params(id),
      body: QUALIFICATION,
    });
    await admin().POST('/admin/crm/leads/{id}/status', {
      ...params(id),
      body: { status: 'qualified' },
    });
    return id;
  };
  const consultAt = (id: string, key?: string) =>
    admin().POST('/admin/crm/leads/{id}/bookings', {
      ...params(id),
      body: {
        type: 'consult',
        startsAt: new Date('2026-10-14T10:00:00+05:30').toISOString(),
        userId: CUSTOMER,
      },
      ...(key ? { headers: { 'idempotency-key': key } } : {}),
    });

  it('book one consultation when two requests race, even with two colleagues free', async () => {
    await calendar();
    await calendar('usr_01M4T000000000000000AGENT2');
    const id = await qualifiedLead();
    const results = await Promise.all([consultAt(id), consultAt(id)]);
    expect(results.map((r) => r.response.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.error)?.error?.error.code).toBe('LEAD_ALREADY_BOOKED');
    expect(await h.service.db.select().from(schedulingBookings)).toHaveLength(1);
  });

  it('replay the first booking to a retry with the same Idempotency-Key', async () => {
    await calendar();
    const id = await qualifiedLead();
    const key = 'test-key-retry-0001';
    const first = await consultAt(id, key);
    const retry = await consultAt(id, key);
    expect(first.response.status).toBe(201);
    expect(retry.response.status).toBe(201);
    expect(retry.data?.bookingId).toBe(first.data?.bookingId);
    expect(await h.service.db.select().from(schedulingBookings)).toHaveLength(1);
    const malformed = await consultAt(id, 'bad key!');
    expect(malformed.response.status).toBe(400);
  });
});

describe('crashes and the video provider (ADR-0023)', () => {
  const qualifiedLead = async () => {
    const id = await lead();
    await admin().PUT('/admin/crm/leads/{id}/qualification', {
      ...params(id),
      body: QUALIFICATION,
    });
    await admin().POST('/admin/crm/leads/{id}/status', {
      ...params(id),
      body: { status: 'qualified' },
    });
    return id;
  };
  const startsAt = new Date('2026-10-14T10:00:00+05:30');
  const KEY = '00000000-0000-4000-8000-000000000002';

  it('leaves no booking, key or meeting when the request dies before its commit, and a late retry books once', async () => {
    await calendar();
    const id = await qualifiedLead();
    const input = { type: 'consult' as const, startsAt, userId: CUSTOMER };
    // The route's steps, dying after the booking is written but before the commit.
    const dying = crm.withMeeting(
      input,
      (meeting) =>
        crm.idempotent(`bookForLead:${AGENT}`, KEY, { lead: id }, async (tx) => {
          await crm.book(id, input, { type: 'staff', id: AGENT }, { tx, meeting });
          throw new Error('process died before the commit');
        }),
      (result) => !result.replayed,
    );
    await expect(dying).rejects.toThrow('process died');
    expect(await h.service.db.select().from(schedulingBookings)).toHaveLength(0);
    expect(await h.service.db.select().from(idempotencyKeys)).toHaveLength(0);
    expect(h.video.open.size).toBe(0);
    expect((await h.service.db.select().from(crmLeads))[0]?.status).toBe('qualified');

    h.clock.advance(10 * 60_000);
    const retry = await admin().POST('/admin/crm/leads/{id}/bookings', {
      ...params(id),
      body: { type: 'consult', startsAt: startsAt.toISOString(), userId: CUSTOMER },
      headers: { 'idempotency-key': KEY },
    });
    expect(retry.response.status, JSON.stringify(retry.error)).toBe(201);
    expect(await h.service.db.select().from(schedulingBookings)).toHaveLength(1);
    expect([...h.video.open]).toEqual([retry.data!.bookingId]);
  });

  it('never calls the video provider while a transaction is open, and cancels a replay’s meeting', async () => {
    await calendar();
    const id = await qualifiedLead();
    const waitingInTransaction: number[] = [];
    const create = h.video.create;
    h.video.create = async (meeting) => {
      const result = await h.service.db.execute(
        sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and state = 'idle in transaction'`,
      );
      waitingInTransaction.push((result.rows[0] as { n: number }).n);
      return create(meeting);
    };
    try {
      const book = () =>
        admin().POST('/admin/crm/leads/{id}/bookings', {
          ...params(id),
          body: { type: 'consult', startsAt: startsAt.toISOString(), userId: CUSTOMER },
          headers: { 'idempotency-key': KEY },
        });
      const first = await book();
      const replay = await book();
      expect(replay.data?.bookingId).toBe(first.data?.bookingId);
      expect(waitingInTransaction).toEqual([0, 0]);
      // The replay's own meeting was cancelled; only the booking's remains.
      expect([...h.video.open]).toEqual([first.data!.bookingId]);
    } finally {
      h.video.create = create;
    }
  });
});

describe('ad lead forms', () => {
  const ad = (over: Record<string, unknown> = {}) => ({
    leadRef: 'meta-lead-1',
    platform: 'meta' as const,
    phone: '+91 99000 00001',
    name: 'Priya Rao',
    city: 'Bengaluru',
    serviceCode: 'tiling',
    campaign: 'blr-bathrooms-oct',
    at: h.clock.now().toISOString(),
    ...over,
  });
  const post = (signed: { body: string; headers: Record<string, string> }, provider = 'mock') =>
    h.app.inject({
      method: 'POST',
      url: `/v1/webhooks/lead-ads/${provider}`,
      headers: signed.headers,
      payload: signed.body,
    });

  it('joins the number’s lead with the campaign, once per platform lead', async () => {
    await lead();
    const first = await post(
      h.leadAds.webhook([ad(), ad({ leadRef: 'meta-lead-2', phone: '00000000' })]),
    );
    expect(first.json(), first.body).toEqual({ received: true, applied: 1 });
    await post(h.leadAds.webhook([ad()]));
    const [row] = await h.service.db.select().from(crmLeads);
    // A redelivery after the lead closes opens nothing.
    await crm.transition(row!.id, 'junk', 'Duplicate enquiry', { type: 'system' });
    await post(h.leadAds.webhook([ad()]));
    expect(await h.service.db.select().from(crmLeads)).toHaveLength(1);
    expect(row).toMatchObject({ channels: ['web_form', 'ad_form'] });
    expect(row?.attribution).toMatchObject({
      first: { source: 'meta', medium: 'paid_social', campaign: 'blr-bathrooms-oct' },
    });
    const view = await admin().GET('/admin/crm/leads/{id}', params(row!.id));
    expect(view.data?.activities.filter((a) => a.kind === 'form')).toHaveLength(2);
  });

  it('refuses unsigned, malformed and unknown-provider calls', async () => {
    const signed = h.leadAds.webhook([ad()]);
    expect(
      (await post({ ...signed, headers: { 'content-type': 'application/json' } })).statusCode,
    ).toBe(401);
    expect((await post(signed, 'acme')).statusCode).toBe(404);
    const bad = h.leadAds.webhook([{ ...ad(), platform: 'tiktok' } as never]);
    expect((await post(bad)).statusCode).toBe(400);
  });
});

describe('tracked calls', () => {
  const call = (over: Record<string, unknown> = {}) => ({
    callRef: 'call-1',
    direction: 'inbound' as const,
    customer: '+919900000001',
    status: 'missed' as const,
    durationSeconds: 0,
    agentUserId: null,
    at: h.clock.now().toISOString(),
    ...over,
  });
  const post = (signed: { body: string; headers: Record<string, string> }) =>
    h.app.inject({
      method: 'POST',
      url: '/v1/webhooks/calls/mock',
      headers: signed.headers,
      payload: signed.body,
    });

  it('opens a lead for a missed call, whose clock keeps running until a call is answered', async () => {
    expect((await post(h.calls.webhook([call()]))).json()).toEqual({ received: true, applied: 1 });
    const [missed] = await h.service.db.select().from(crmLeads);
    expect(missed).toMatchObject({ source: 'call', firstRespondedAt: null });

    await post(
      h.calls.webhook([
        call({
          callRef: 'call-2',
          direction: 'outbound',
          status: 'answered',
          durationSeconds: 200,
          agentUserId: AGENT,
        }),
        call({
          callRef: 'call-3',
          direction: 'outbound',
          customer: '+919900000099',
          status: 'answered',
        }),
      ]),
    );
    const [answered] = await h.service.db.select().from(crmLeads);
    expect(answered?.firstRespondedAt).not.toBeNull();
    const view = await admin().GET('/admin/crm/leads/{id}', params(answered!.id));
    expect(view.data?.activities.map((a) => [a.kind, a.summary, a.actor])).toEqual([
      ['call', 'Inbound call, missed', 'customer'],
      ['call', 'Outbound call, answered (4 min)', AGENT],
    ]);
    // Only the number with a lead was logged; the other call made none.
    expect(await h.service.db.select().from(crmLeads)).toHaveLength(1);
  });

  it('counts an answered inbound call as the first response', async () => {
    await post(h.calls.webhook([call({ status: 'answered', durationSeconds: 90 })]));
    const [row] = await h.service.db.select().from(crmLeads);
    expect(row?.firstRespondedAt).not.toBeNull();
  });
});
