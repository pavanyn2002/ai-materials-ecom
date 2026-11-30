// AI assists in Ops (docs/design/ai-assists-ops.md §8): every registered prompt sends no personal
// data (G2, A3); a ticket's summary and suggested reply and a lead's summary through the mock;
// refusals answered 200 without a draft; a reply sent from a draft is marked and audited, and a
// draft that is not the sender's own is refused (A2); permissions (A1).
import { findPersonalData, type AiPrompt } from '@platform/ai';
import { auditLog } from '@platform/db-kit';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AI_PROMPTS, coreModules } from '../src/app';
import { supportTicketEntries } from './schema';
import { startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const customer = () => h.client('household-owner');
const admin = () => h.client('staff-admin');
const supportStaff = () => h.client('staff-support');
const path = (id: string) => ({ params: { path: { id } } });
const sentText = (i = -1) =>
  h.ai.requests
    .at(i)!
    .parts.map((p) => (p.kind === 'text' ? p.text : ''))
    .join('\n');

async function ticket() {
  const opened = await customer().POST('/v1/support/tickets', {
    body: {
      kind: 'complaint',
      subject: 'Tiles cracked after a week',
      message: 'Three tiles cracked. Call me on 98450 12345 or meera.k@example.in.',
    },
  });
  expect(opened.response.status).toBe(201);
  const id = opened.data!.id;
  await supportStaff().POST('/admin/support/tickets/{id}/entries', {
    ...path(id),
    body: { kind: 'note', body: 'Seller says the carrier dropped the pallet.' },
  });
  return id;
}

describe('the registered prompts (G2, A3)', () => {
  it.each(AI_PROMPTS.map((p) => [p.purpose, p as AiPrompt<unknown, unknown>] as const))(
    '%s sends its sample without contact details, identity numbers or names',
    async (_purpose, prompt) => {
      const result = await coreModules(h.deps).ai.gateway.draft(prompt, prompt.sample, {
        orgKey: 'staff',
        actorRef: 'usr_test',
      });
      expect(result.ok).toBe(true);
      const text = sentText();
      expect(findPersonalData(text)).toEqual([]);
      for (const name of prompt.names?.(prompt.sample) ?? []) {
        expect(text.toLowerCase()).not.toContain(name.toLowerCase());
      }
    },
  );
});

describe("a ticket's summary and suggested reply", () => {
  it('summarises a ticket for staff, internal notes included, without contact details', async () => {
    const id = await ticket();
    const { data, response } = await supportStaff().POST(
      '/admin/support/tickets/{id}/ai/summary',
      path(id),
    );
    expect(response.status).toBe(200);
    expect(data).toMatchObject({
      draft: { summary: expect.stringContaining('Tiles cracked'), openQuestions: [] },
      meta: { aiGenerated: true, purpose: 'ticket_summary' },
    });
    const sent = sentText();
    expect(sent).toContain('internal note');
    expect(sent).toContain('[phone]');
    expect(findPersonalData(sent)).toEqual([]);
  });

  it('suggests a reply; sending it marks the entry and audits it as AI-assisted (A2)', async () => {
    const id = await ticket();
    const suggested = await supportStaff().POST('/admin/support/tickets/{id}/ai/reply', path(id));
    expect(suggested.data).toMatchObject({ draft: { reply: expect.any(String) } });
    const callId = (suggested.data as { meta: { callId: string } }).meta.callId;
    // The customer view never reveals it; staff see it.
    const sent = await supportStaff().POST('/admin/support/tickets/{id}/entries', {
      ...path(id),
      body: { kind: 'reply', body: 'Edited: we are on it.', aiCallId: callId },
    });
    expect(sent.response.status).toBe(200);
    const [entry] = await h.service.db
      .select()
      .from(supportTicketEntries)
      .where(and(eq(supportTicketEntries.ticketId, id), eq(supportTicketEntries.kind, 'reply')));
    expect(entry?.aiCallId).toBe(callId);
    const view = await supportStaff().GET('/admin/support/tickets/{id}', path(id));
    expect(view.data?.entries.find((e) => e.kind === 'reply')).toMatchObject({ aiAssisted: true });
    const mine = await customer().GET('/v1/support/tickets/{id}', path(id));
    expect(JSON.stringify(mine.data)).not.toContain('aiAssisted');
    const audits = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'support.ticket.reply'));
    expect(audits.at(-1)?.after).toEqual({ aiAssisted: true });
  });

  it("refuses a draft id that is not the sender's own, or not a reply draft (A2)", async () => {
    const id = await ticket();
    const summary = await supportStaff().POST('/admin/support/tickets/{id}/ai/summary', path(id));
    const summaryCall = (summary.data as { meta: { callId: string } }).meta.callId;
    const reply = await supportStaff().POST('/admin/support/tickets/{id}/ai/reply', path(id));
    const replyCall = (reply.data as { meta: { callId: string } }).meta.callId;
    const send = (who: ReturnType<typeof admin>, aiCallId: string, kind: 'reply' | 'note') =>
      who.POST('/admin/support/tickets/{id}/entries', {
        ...path(id),
        body: { kind, body: 'Sent from a draft', aiCallId },
      });
    // The same draft on another ticket, then sent twice.
    const other = await ticket();
    const elsewhere = await supportStaff().POST('/admin/support/tickets/{id}/entries', {
      ...path(other),
      body: { kind: 'reply', body: 'Wrong ticket', aiCallId: replyCall },
    });
    expect(elsewhere.response.status).toBe(422);
    expect((await send(supportStaff(), replyCall, 'reply')).response.status).toBe(200);
    expect((await send(supportStaff(), replyCall, 'reply')).error).toMatchObject({
      error: { code: 'AI_CALL_UNKNOWN' },
    });
    // Someone else's draft, a summary's id, a note, and a draft from yesterday.
    expect((await send(admin(), replyCall, 'reply')).error).toMatchObject({
      error: { code: 'AI_CALL_UNKNOWN' },
    });
    expect((await send(supportStaff(), summaryCall, 'reply')).response.status).toBe(422);
    expect((await send(supportStaff(), replyCall, 'note')).response.status).toBe(422);
    h.clock.advance(25 * 3_600_000);
    expect((await send(supportStaff(), replyCall, 'reply')).response.status).toBe(422);
  });

  it('answers without a draft when the assist is off, and refuses a reply nobody can receive', async () => {
    const id = await ticket();
    await admin().PUT('/admin/ai/purposes/{purpose}', {
      params: { path: { purpose: 'ticket_summary' } },
      body: { enabled: false, dailyQuota: 10 },
    });
    const off = await supportStaff().POST('/admin/support/tickets/{id}/ai/summary', path(id));
    expect(off.response.status).toBe(200);
    expect(off.data).toEqual({ draft: null, reason: 'disabled' });
    h.ai.inject('refuse');
    expect(
      (await supportStaff().POST('/admin/support/tickets/{id}/ai/reply', path(id))).data,
    ).toEqual({ draft: null, reason: 'refused' });

    const callerOnly = await supportStaff().POST('/admin/support/tickets', {
      body: {
        kind: 'question',
        channel: 'phone',
        customerId: null,
        subject: 'Unknown caller asks about tiles',
        message: 'Asked about delivery times.',
      },
    });
    const noCustomer = await supportStaff().POST(
      '/admin/support/tickets/{id}/ai/reply',
      path(callerOnly.data!.id),
    );
    expect(noCustomer.error).toMatchObject({ error: { code: 'NO_CUSTOMER' } });
  });

  it('needs support:read to summarise and support:manage to draft a reply (A1)', async () => {
    const id = await ticket();
    expect(
      (await h.client('staff-ops').POST('/admin/support/tickets/{id}/ai/summary', path(id)))
        .response.status,
    ).toBe(403);
    expect(
      (await customer().POST('/admin/support/tickets/{id}/ai/reply', path(id))).response.status,
    ).toBe(403);
  });
});

describe("a lead's summary", () => {
  it('summarises a lead for presales without its name or number (A3)', async () => {
    const walkIn = await admin().POST('/admin/crm/leads', {
      body: { channel: 'walk_in', name: 'Meera Krishnan', phone: '9900000008', city: 'Pune' },
    });
    const id = walkIn.data!.lead.id;
    await admin().POST('/admin/crm/leads/{id}/activities', {
      params: { path: { id } },
      body: { kind: 'note', summary: 'Meera wants the kitchen redone; call 9900000008.' },
    });
    const { data, response } = await supportStaff().POST(
      '/admin/crm/leads/{id}/ai/summary',
      path(id),
    );
    expect(response.status).toBe(200);
    expect(data).toMatchObject({
      draft: { summary: expect.stringContaining('walk_in'), nextStep: expect.any(String) },
      meta: { purpose: 'lead_summary' },
    });
    const sent = sentText();
    expect(sent).not.toMatch(/Meera|Krishnan|9900000008/);
    expect(sent).toContain('[name] wants the kitchen redone');
    expect(
      (await h.client('org-owner').POST('/admin/crm/leads/{id}/ai/summary', path(id))).response
        .status,
    ).toBe(403);
  });

  it('keeps the brief from the model for viewers who may not read it (L2)', async () => {
    const walkIn = await admin().POST('/admin/crm/leads', {
      body: { channel: 'walk_in', name: 'Ravi', phone: '9900000011', city: 'Pune' },
    });
    const id = walkIn.data!.lead.id;
    await admin().PUT('/admin/crm/leads/{id}/qualification', {
      params: { path: { id } },
      body: {
        budgetBand: '3l_7l',
        timeline: 'within_1m',
        propertyType: 'apartment',
        services: ['tiling'],
        brief: 'Owner wants Italian marble in the living room only.',
      },
    });
    await supportStaff().POST('/admin/crm/leads/{id}/ai/summary', path(id));
    expect(sentText()).not.toContain('Italian marble');
    await admin().POST('/admin/crm/leads/{id}/ai/summary', path(id));
    expect(sentText()).toContain('Italian marble');
  });
});
