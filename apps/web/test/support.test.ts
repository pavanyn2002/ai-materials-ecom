// The customer's support requests (support.md §3, §4): the promise line, when a reply and a rating
// are offered, the timeline's words, and the new-request form's parsing and preselection.
import { describe, expect, it } from 'vitest';
import {
  aboutOf,
  canRate,
  canWrite,
  entryLine,
  linkOf,
  newRequestPath,
  parseNewRequest,
  preselect,
  promiseLine,
  recordedComplaint,
  reopenUntil,
  visibleEntries,
  type Ticket,
  type TicketEntry,
} from '../src/lib/account/support';

const ULID = '0'.repeat(26);
const PRJ = `prj_${ULID}`;
const PMS = `pms_${ULID}`;
const QJB = `qjb_${ULID}`;
const MTO = `mto_${ULID}`;
const NOW = new Date('2026-10-16T06:00:00.000Z');

function ticket(over: Partial<Ticket> = {}): Ticket {
  return {
    id: `tkt_${ULID}`,
    kind: 'question',
    channel: 'web',
    externalRef: null,
    subject: 'Grout colour',
    status: 'open',
    projectId: null,
    milestoneId: null,
    quickJobId: null,
    orderId: null,
    serviceRequestId: null,
    respondBy: '2026-10-17T06:00:00.000Z',
    resolveBy: '2026-10-19T06:00:00.000Z',
    firstResponseAt: null,
    resolution: null,
    resolvedAt: null,
    csatScore: null,
    createdAt: '2026-10-16T06:00:00.000Z',
    updatedAt: '2026-10-16T06:00:00.000Z',
    ...over,
  };
}

const entry = (over: Partial<TicketEntry>): TicketEntry => ({
  id: `ste_${ULID}`,
  kind: 'reply',
  visibility: 'customer',
  body: 'Hello',
  actorType: 'staff',
  actorId: null,
  createdAt: NOW.toISOString(),
  ...over,
});

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};

describe('the promise line', () => {
  it('says when we reply, then when we resolve, then that it is resolved', () => {
    expect(promiseLine(ticket(), 'en')).toBe('We will reply by 17 Oct, 11:30 am');
    expect(promiseLine(ticket({ firstResponseAt: NOW.toISOString() }), 'en')).toBe(
      'We will resolve it by 19 Oct 2026',
    );
    expect(promiseLine(ticket({ status: 'resolved', resolvedAt: NOW.toISOString() }), 'en')).toBe(
      'Resolved 16 Oct 2026',
    );
    expect(promiseLine(ticket({ status: 'closed' }), 'en')).toBe('Resolved');
  });
});

describe('writing and rating', () => {
  const resolved = ticket({ status: 'resolved', resolvedAt: '2026-10-10T06:00:00.000Z' });

  it('lets the customer write while open, and reopen within 7 days of resolution', () => {
    expect(canWrite(ticket(), NOW)).toBe(true);
    expect(canWrite(ticket({ status: 'waiting' }), NOW)).toBe(true);
    expect(reopenUntil(resolved)?.toISOString()).toBe('2026-10-17T06:00:00.000Z');
    expect(canWrite(resolved, NOW)).toBe(true);
    expect(canWrite(resolved, new Date('2026-10-17T06:00:01.000Z'))).toBe(false);
    expect(canWrite(ticket({ status: 'closed' }), NOW)).toBe(false);
    expect(reopenUntil(ticket())).toBeNull();
  });

  it('asks for a rating once, after resolution', () => {
    expect(canRate(ticket())).toBe(false);
    expect(canRate(resolved)).toBe(true);
    expect(canRate(ticket({ status: 'closed' }))).toBe(true);
    expect(canRate({ ...resolved, csatScore: 4 })).toBe(false);
  });
});

describe('the timeline', () => {
  it('names who wrote each entry', () => {
    expect(entryLine(entry({ kind: 'created', actorType: 'user' }), 'en')).toEqual({
      who: 'You opened this request',
      text: 'Hello',
      mine: true,
    });
    expect(entryLine(entry({ kind: 'created' }), 'en').who).toBe('Our team logged this for you');
    expect(entryLine(entry({ kind: 'customer_message', actorType: 'user' }), 'en').mine).toBe(true);
    expect(entryLine(entry({ kind: 'reply' }), 'en').who).toBe('Our team');
    expect(entryLine(entry({ kind: 'reopened', actorType: 'user', body: null }), 'en').who).toBe(
      'You reopened it',
    );
    expect(entryLine(entry({ kind: 'reopened' }), 'en').who).toBe('Our team reopened it');
    expect(entryLine(entry({ kind: 'resolved' }), 'en').who).toBe('Resolved');
    expect(entryLine(entry({ kind: 'csat', actorType: 'user' }), 'en').who).toBe('Your rating');
    expect(entryLine(entry({ kind: 'status' }), 'en').who).toBe('Update');
  });

  it('never shows an internal note (S1)', () => {
    const shown = visibleEntries([entry({}), entry({ id: 'x', visibility: 'internal' })]);
    expect(shown.map((e) => e.visibility)).toEqual(['customer']);
  });
});

describe('what a request is about', () => {
  it('reads a link from an id by its prefix', () => {
    expect(linkOf(PRJ, PMS)).toEqual({ projectId: PRJ, milestoneId: PMS });
    expect(linkOf(PRJ, 'pms_bad')).toEqual({ projectId: PRJ });
    expect(linkOf(QJB)).toEqual({ quickJobId: QJB });
    expect(linkOf(MTO, PMS)).toEqual({ orderId: MTO });
    expect(linkOf('usr_x')).toBeNull();
    expect(linkOf(undefined)).toBeNull();
  });

  it('preselects only a well-formed id of the kind its parameter names', () => {
    expect(preselect({ projectId: PRJ, milestoneId: PMS })).toEqual({
      projectId: PRJ,
      milestoneId: PMS,
    });
    expect(preselect({ quickJobId: QJB })).toEqual({ quickJobId: QJB });
    expect(preselect({ orderId: MTO })).toEqual({ orderId: MTO });
    expect(preselect({ projectId: QJB, milestoneId: PMS })).toEqual({});
    expect(preselect({ orderId: '<script>' })).toEqual({});
    expect(aboutOf({ orderId: MTO })).toBe(MTO);
    expect(aboutOf({})).toBeUndefined();
  });

  it('builds the "Get help with this" link', () => {
    expect(newRequestPath({ projectId: PRJ, milestoneId: PMS })).toBe(
      `/account/support/new?projectId=${PRJ}&milestoneId=${PMS}`,
    );
    expect(newRequestPath({})).toBe('/account/support/new');
  });
});

describe('the new-request form', () => {
  const base = { kind: 'grievance', subject: 'Tiles cracked', message: 'Three tiles cracked.' };

  it('sends the kind, title, message and the chosen link', () => {
    expect(parseNewRequest(form({ ...base, about: PRJ, milestoneId: PMS }))).toEqual({
      ok: true,
      value: { ...base, links: { projectId: PRJ, milestoneId: PMS } },
    });
    expect(parseNewRequest(form({ ...base, about: '', milestoneId: PMS }))).toEqual({
      ok: true,
      value: base,
    });
  });

  it('names what is wrong', () => {
    expect(parseNewRequest(form({ ...base, subject: 'a' }))).toEqual({
      ok: false,
      error: 'support_subject',
    });
    expect(parseNewRequest(form({ ...base, message: ' ' }))).toEqual({
      ok: false,
      error: 'support_message',
    });
    expect(parseNewRequest(form({ ...base, kind: 'refund' }))).toEqual({
      ok: false,
      error: 'form',
    });
    expect(parseNewRequest(form({ ...base, about: 'usr_x' }))).toEqual({
      ok: false,
      error: 'form',
    });
  });
});

describe('the complaint as recorded (TC-01, consumer-protection-2026.md CP8, CP9)', () => {
  const created = (over: Partial<TicketEntry> = {}): TicketEntry => ({
    id: `ste_${ULID}`,
    kind: 'created',
    visibility: 'customer',
    body: 'Three tiles cracked.',
    actorType: 'staff',
    actorId: 'usr_staff',
    createdAt: '2026-10-16T06:00:05.000Z',
    ...over,
  });

  it('is the first entry recorded, with how it reached us', () => {
    const reply = created({ id: `ste_${'1'.repeat(26)}`, kind: 'reply', body: 'On it.' });
    expect(
      recordedComplaint(ticket({ channel: 'phone', projectId: PRJ }), [created(), reply], 'en'),
    ).toEqual({
      text: 'Three tiles cracked.',
      recordedAt: '2026-10-16T06:00:05.000Z',
      how: 'Our team recorded it from your phone call.',
      about: [PRJ],
    });
  });

  it('names the National Consumer Helpline and its docket for a forwarded complaint', () => {
    const copy = recordedComplaint(
      ticket({ kind: 'grievance', channel: 'nch', externalRef: 'NCH/2026/0042' }),
      [created()],
      'en',
    );
    expect(copy.how).toBe(
      'The National Consumer Helpline forwarded it to us, docket NCH/2026/0042.',
    );
  });

  it('falls back to the ticket when no words were recorded', () => {
    expect(recordedComplaint(ticket(), [], 'en')).toMatchObject({
      text: null,
      recordedAt: '2026-10-16T06:00:00.000Z',
      how: 'You wrote it in your account on our website.',
    });
  });
});
