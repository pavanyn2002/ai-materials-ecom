// The personal-data breach register (docs/design/dpdp-loose-ends.md §4, §9): Ops record a breach
// with its clocks fixed from the settings, add steps and the facts as they firm up, record each
// notice with its text (nothing is sent), and close it once contained and every notice is in; the
// sweep flags an overdue clock once; Support and Finance read only; the audit trail carries no
// free text.
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditLog, dataBreaches } from './schema';
import { createBreaches, type NoticeKind } from '../src/modules/breaches';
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

const HOUR = 3_600_000;
const SECRET = 'Priya Sharma, +919900000123';
const iso = (ms: number) => new Date(ms).toISOString();
const ago = (hours: number) => iso(h.clock.now().getTime() - hours * HOUR);
const path = (id: string) => ({ params: { path: { id } } });

async function record(over: Record<string, unknown> = {}) {
  const res = await h.client('staff-breaches').POST('/admin/breaches', {
    body: {
      title: 'Project pages shown to another customer',
      summary: `A cache served one project page to another account. Reported by ${SECRET}.`,
      awareAt: ago(1),
      categories: ['address', 'contact'],
      principalKinds: ['customers'],
      ...over,
    },
  });
  expect(res.response.status).toBe(201);
  return res.data!;
}

const notice = (id: string, kind: NoticeKind, over: Record<string, unknown> = {}) =>
  h.client('staff-breaches').POST('/admin/breaches/{id}/notices', {
    ...path(id),
    body: {
      kind,
      outcome: 'sent',
      sentAt: ago(0),
      channel: 'Email, as counsel advised',
      body: `The notice as sent, naming ${SECRET} only in the text.`,
      ...over,
    },
  });

describe('recording a breach', () => {
  it('fixes its clocks from awareness by the settings in force: 24, 72 and 72 hours', async () => {
    const aware = h.clock.now().getTime() - HOUR;
    const { breach } = await record();
    expect(breach).toMatchObject({
      status: 'open',
      awareAt: iso(aware),
      categories: ['address', 'contact'],
      principalKinds: ['customers'],
      affectedCount: null,
      overdue: false,
      nextDueAt: iso(aware + 24 * HOUR),
      createdBy: 'usr_01M4T00000000000000BREACH',
    });
    expect(breach.clocks).toEqual([
      { kind: 'board_intimation', dueAt: iso(aware + 24 * HOUR), state: 'due' },
      { kind: 'board_report', dueAt: iso(aware + 72 * HOUR), state: 'due' },
      { kind: 'principals', dueAt: iso(aware + 72 * HOUR), state: 'due' },
    ]);
  });

  it('refuses times ahead of now or out of order, and bad input', async () => {
    const future = await h.client('staff-breaches').POST('/admin/breaches', {
      body: {
        title: 'Later',
        summary: 'Something that has not happened yet.',
        awareAt: ago(-1),
        categories: ['other'],
        principalKinds: ['staff'],
      },
    });
    expect(future.error?.error.code).toBe('BREACH_IN_FUTURE');
    const order = await h.client('staff-breaches').POST('/admin/breaches', {
      body: {
        title: 'Out of order',
        summary: 'Started after it was found, which cannot be.',
        awareAt: ago(5),
        startedAt: ago(2),
        categories: ['other'],
        principalKinds: ['staff'],
      },
    });
    expect(order.error?.error.code).toBe('BREACH_TIMELINE');
    const empty = await h.client('staff-breaches').POST('/admin/breaches', {
      body: {
        title: 'No kinds',
        summary: 'Nothing ticked at all here.',
        awareAt: ago(1),
        categories: [],
        principalKinds: ['staff'],
      },
    });
    expect(empty.response.status).toBe(400);
  });
});

describe('working on a breach', () => {
  it('takes steps and facts, each notice once with its text, and closes when all are in', async () => {
    const { breach } = await record();
    const id = breach.id;
    const step = await h.client('staff-breaches').POST('/admin/breaches/{id}/steps', {
      ...path(id),
      body: { kind: 'contain', takenAt: ago(0.5), note: 'Cache purged; the route closed.' },
    });
    expect(step.data?.steps).toMatchObject([
      { kind: 'contain', note: 'Cache purged; the route closed.' },
    ]);

    // Not contained yet, and no notice: it cannot close.
    const early = await h
      .client('staff-breaches')
      .POST('/admin/breaches/{id}/close', { ...path(id), body: { note: 'Done.' } });
    expect(early.error?.error.code).toBe('BREACH_NOT_CONTAINED');
    const facts = await h.client('staff-breaches').POST('/admin/breaches/{id}/facts', {
      ...path(id),
      body: { containedAt: ago(0.5), affectedCount: 2 },
    });
    expect(facts.data?.breach).toMatchObject({ containedAt: ago(0.5), affectedCount: 2 });

    const intimation = await notice(id, 'board_intimation');
    expect(intimation.data?.notices).toMatchObject([
      { kind: 'board_intimation', outcome: 'sent', channel: 'Email, as counsel advised' },
    ]);
    expect(intimation.data?.breach.clocks[0]?.state).toBe('sent');
    expect((await notice(id, 'board_intimation')).error?.error.code).toBe('NOTICE_RECORDED');
    // Sent needs how it went; not owed takes counsel's reason instead.
    expect((await notice(id, 'board_report', { channel: undefined })).error?.error.code).toBe(
      'VALIDATION',
    );
    expect(
      (
        await h.client('staff-breaches').POST('/admin/breaches/{id}/close', {
          ...path(id),
          body: { note: 'Done.' },
        })
      ).error?.error.code,
    ).toBe('BREACH_NOTICES_OPEN');
    await notice(id, 'board_report');
    const people = await notice(id, 'principals', {
      outcome: 'not_owed',
      channel: undefined,
      body: 'Counsel: the addresses were not readable by the other account.',
    });
    expect(people.data?.breach.clocks.map((c) => c.state)).toEqual(['sent', 'sent', 'not_owed']);
    expect(people.data?.breach.nextDueAt).toBeNull();

    const closed = await h
      .client('staff-breaches')
      .POST('/admin/breaches/{id}/close', { ...path(id), body: { note: 'Contained; all told.' } });
    expect(closed.data?.breach).toMatchObject({
      status: 'closed',
      closeNote: 'Contained; all told.',
    });
    // Closed: nothing more is taken.
    expect(
      (
        await h.client('staff-breaches').POST('/admin/breaches/{id}/steps', {
          ...path(id),
          body: { kind: 'other', takenAt: ago(0), note: 'Late note.' },
        })
      ).error?.error.code,
    ).toBe('BREACH_CLOSED');
    const register = await h.client('staff-breaches-reader').GET('/admin/breaches', {
      params: { query: { view: 'closed' } },
    });
    expect(register.data?.breaches.map((b) => b.id)).toEqual([id]);

    // The trail names every step by ids, kinds and times; never the words written.
    const trail = closed.data!.trail.map((t) => t.action);
    expect(trail).toEqual([
      'breaches.recorded',
      'breaches.step.recorded',
      'breaches.facts.updated',
      'breaches.notice.recorded',
      'breaches.notice.recorded',
      'breaches.notice.recorded',
      'breaches.closed',
    ]);
    const rows = await h.service.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.aggregateType, 'data_breach'), eq(auditLog.aggregateId, id)));
    expect(JSON.stringify(rows)).not.toContain('Priya');
    expect(JSON.stringify(rows)).not.toContain('+9199');
  });

  it("records the Board's extension of the report and runs the report's clock to it", async () => {
    const { breach } = await record({ awareAt: ago(80) });
    expect(breach.clocks.map((c) => c.state)).toEqual(['overdue', 'overdue', 'overdue']);
    const early = await h.client('staff-breaches').POST('/admin/breaches/{id}/extension', {
      ...path(breach.id),
      body: { until: ago(9), reference: 'DPB/2026/17' },
    });
    expect(early.error?.error.code).toBe('EXTENSION_EARLY');
    const extended = await h.client('staff-breaches').POST('/admin/breaches/{id}/extension', {
      ...path(breach.id),
      body: { until: ago(-48), reference: 'DPB/2026/17' },
    });
    expect(extended.data?.breach).toMatchObject({
      reportExtendedTo: ago(-48),
      extensionReference: 'DPB/2026/17',
    });
    expect(extended.data?.breach.clocks.map((c) => c.state)).toEqual(['overdue', 'due', 'overdue']);
  });
});

describe('the sweep', () => {
  it('flags each overdue clock once, and none with its notice recorded', async () => {
    const late: { id: string; kind: NoticeKind }[] = [];
    const breaches = createBreaches({
      db: h.service.db,
      clock: h.clock,
      settings: h.deps.settings,
      onOverdue: (o) => late.push({ id: o.id, kind: o.kind }),
    });
    const { breach } = await record({ awareAt: ago(30) });
    await notice(breach.id, 'board_intimation', { sentAt: ago(29) });
    expect(await breaches.sweep()).toBe(0);
    h.clock.advance(43 * HOUR);
    expect(await breaches.sweep()).toBe(2);
    expect(late.map((l) => l.kind).sort()).toEqual(['board_report', 'principals']);
    expect(await breaches.sweep()).toBe(0);
    const [row] = await h.service.db
      .select()
      .from(dataBreaches)
      .where(eq(dataBreaches.id, breach.id));
    expect(row).toMatchObject({ intimationLateAt: null });
    expect(row?.reportLateAt).toEqual(h.clock.now());
    const flagged = await h.service.db
      .select()
      .from(auditLog)
      .where(
        and(eq(auditLog.aggregateId, breach.id), eq(auditLog.action, 'breaches.clock.overdue')),
      )
      .orderBy(asc(auditLog.createdAt));
    expect(flagged).toHaveLength(2);
    // The register shows it overdue.
    const register = await h.client('staff-breaches-reader').GET('/admin/breaches');
    expect(register.data?.breaches[0]).toMatchObject({ id: breach.id, overdue: true });
  });
});

describe('permissions', () => {
  it('lets Support and Finance read, Ops manage, and nobody else in', async () => {
    const { breach } = await record();
    const reader = h.client('staff-breaches-reader');
    expect((await reader.GET('/admin/breaches/{id}', path(breach.id))).response.status).toBe(200);
    expect(
      (
        await reader.POST('/admin/breaches/{id}/steps', {
          ...path(breach.id),
          body: { kind: 'other', takenAt: ago(0), note: 'Not mine.' },
        })
      ).response.status,
    ).toBe(403);
    expect(
      (
        await reader.POST('/admin/breaches', {
          body: {
            title: 'Not mine',
            summary: 'Readers cannot record a breach.',
            awareAt: ago(1),
            categories: ['other'],
            principalKinds: ['staff'],
          },
        })
      ).response.status,
    ).toBe(403);
    for (const token of ['staff-privacy', 'household-owner', 'svc-workers']) {
      expect((await h.client(token).GET('/admin/breaches')).response.status).toBe(403);
    }
    expect(
      (await h.client('staff-breaches').GET('/admin/breaches/{id}', path(`pdb_${'0'.repeat(26)}`)))
        .response.status,
    ).toBe(404);
  });
});
