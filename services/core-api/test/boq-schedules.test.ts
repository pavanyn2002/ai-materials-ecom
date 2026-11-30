// Need-by schedules (docs/design/need-by.md; plan TD-23): a business's members read the order-by
// dates worked back from its BOQ rows' need-by dates through the disclosed buffers and the buy
// box's lead time; those who prepare its purchases set and move the dates, a move kept with its
// reason; nobody else sees it. The sweep raises each overdue, at-risk or unknown-lead-time alert
// once (twice run, or retried, it raises nothing again), tells the business once, keeps a moved
// order-by date with why, and resolves alerts when their risk ends or the BOQ goes.
import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { coreModules } from '../src/app';
import {
  commerceBoqSchedules,
  commercePriceItems,
  commerceScheduleAlerts,
  commerceScheduleChanges,
} from './schema';
import { ORG_T, PRINCIPALS, startHarness, type Harness } from './harness';
import { marketplaceFixtures } from './marketplace-fixtures';

let h: Harness;
const m = marketplaceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  m.reset();
});

const owner = () => h.client('trade-owner');
const purchaser = () => h.client('trade-purchaser');
const member = () => h.client('trade-member');
const PURCHASER_ID = (PRINCIPALS['trade-purchaser'] as { userId: string }).userId;
const path = (id: string) => ({ params: { path: { id } } });
const TILE_ROW = { item: 'Grey floor tile TILE-600-GRY', quantity: '12', unit: 'boxes' };
const MYSTERY_ROW = { item: 'Hand-carved jali screen', quantity: '2', unit: 'nos' };
const ALERTED = 'commerce.boq.schedule_alerted.v1';
const sweep = () => coreModules(h.deps).commerce.scheduleSweep.sweep();

async function firmBoq(rows = [TILE_ROW], body: Record<string, unknown> = {}) {
  const res = await purchaser().POST('/v1/boqs', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: { name: 'Villa C', rows, orgId: ORG_T, ...body } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}

const setDates = (
  boqId: string,
  rows: { rowNo: number; needBy: string | null }[],
  extra: Record<string, unknown> = {},
  who = purchaser(),
) =>
  who.PUT('/v1/boqs/{id}/schedule', {
    ...path(boqId),
    body: { city: 'Bengaluru', rows, ...extra } as never,
  });

async function scheduled(boqId: string, rows: { rowNo: number; needBy: string | null }[]) {
  const res = await setDates(boqId, rows);
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
}

const openAlerts = (boqId: string) =>
  h.service.db
    .select()
    .from(commerceScheduleAlerts)
    .where(and(eq(commerceScheduleAlerts.boqId, boqId), isNull(commerceScheduleAlerts.resolvedAt)));

describe('who may see and set a schedule (N1, B11)', () => {
  it('lets members read it, those who prepare set it, and no one else see it', async () => {
    await m.market();
    const boq = await firmBoq();
    const empty = await member().GET('/v1/boqs/{id}/schedule', path(boq.id));
    expect(empty.response.status, JSON.stringify(empty.error)).toBe(200);
    expect(empty.data).toMatchObject({
      schedule: null,
      today: '2026-10-13',
      buffers: { approvalDays: 1, unloadingDays: 1, inspectionDays: 1, atRiskDays: 3 },
      counts: { noDate: 1 },
    });
    expect(empty.data?.rows[0]).toMatchObject({ risk: 'no_date', nextAction: 'set_need_by' });

    // A member who only reads may not set dates; another business, or the owner as a person,
    // is told the BOQ does not exist.
    expect((await setDates(boq.id, [], {}, member())).response.status).toBe(404);
    const other = h.client('org-owner');
    expect((await other.GET('/v1/boqs/{id}/schedule', path(boq.id))).response.status).toBe(404);
    expect((await setDates(boq.id, [], {}, other)).response.status).toBe(404);
    const asPerson = h.client('household-owner');
    expect((await asPerson.GET('/v1/boqs/{id}/schedule', path(boq.id))).response.status).toBe(404);

    // A person's own BOQ keeps no schedule.
    const own = await owner().POST('/v1/boqs', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: { name: 'My flat', rows: [TILE_ROW] } as never,
    });
    expect(own.response.status, JSON.stringify(own.error)).toBe(201);
    const personal = await owner().GET('/v1/boqs/{id}/schedule', path(own.data!.id));
    expect(personal.response.status).toBe(409);
    expect(personal.error).toMatchObject({ error: { code: 'SCHEDULE_FOR_BUSINESS' } });
  });
});

describe('order-by dates (N2, N3)', () => {
  it('works back from the need-by date through each disclosed part', async () => {
    await m.market();
    const boq = await firmBoq([TILE_ROW, MYSTERY_ROW]);
    const view = await scheduled(boq.id, [
      { rowNo: 1, needBy: '2026-11-30' },
      { rowNo: 2, needBy: '2026-11-30' },
    ]);
    expect(view.schedule).toMatchObject({ city: 'Bengaluru', version: 1, checkedAt: null });
    const [tile, mystery] = view.rows;
    // Monday 30 Nov back four working days (approval 1, lead 1, transit 0, unloading 1,
    // inspection 1): Wednesday 25 Nov.
    expect(tile).toMatchObject({
      quantity: 12,
      state: 'to_order',
      needBy: '2026-11-30',
      purchaserId: PURCHASER_ID,
      orderBy: '2026-11-25',
      previousOrderBy: null,
      working: {
        approvalDays: 1,
        leadDays: 1,
        transitDays: 0,
        unloadingDays: 1,
        inspectionDays: 1,
        totalDays: 4,
      },
      // The buy box's winner for 12 boxes in Bengaluru, its stock freshness shown (TD-08).
      lead: { offerId: expect.stringMatching(/^cpi_/), leadDays: 1, transitDays: 0 },
      risk: 'on_track',
      nextAction: 'order_by',
    });
    expect(['untracked', 'unconfirmed', 'confirmed', 'stale']).toContain(
      tile?.lead?.stockFreshness,
    );
    // No product for the row: its lead time is unknown and waits for review, never guessed.
    expect(mystery).toMatchObject({
      orderBy: null,
      lead: null,
      noLeadTime: 'not_matched',
      risk: 'lead_time_unknown',
      nextAction: 'choose_product',
    });
    expect(view.counts).toMatchObject({ onTrack: 1, leadTimeUnknown: 1 });

    // Delivered to a city no seller serves: no lead time either.
    const far = await setDates(boq.id, [], { city: 'Mysuru', version: 1 });
    expect(far.response.status, JSON.stringify(far.error)).toBe(200);
    expect(far.data?.schedule?.version).toBe(2);
    expect(far.data?.rows[0]).toMatchObject({
      noLeadTime: 'no_offer',
      risk: 'lead_time_unknown',
      nextAction: 'find_seller',
    });
    // An old version is refused.
    const stale = await setDates(boq.id, [], { version: 1 });
    expect(stale.response.status).toBe(409);
    expect(stale.error).toMatchObject({ error: { code: 'SCHEDULE_CHANGED' } });
  });

  it('says at risk within the warning and overdue past the order-by date', async () => {
    await m.market();
    const boq = await firmBoq([TILE_ROW, TILE_ROW]);
    const view = await scheduled(boq.id, [
      // Tuesday 20 Oct back four: Thursday 15 Oct, two working days away.
      { rowNo: 1, needBy: '2026-10-20' },
      // Friday 16 Oct back four: Monday 12 Oct, yesterday.
      { rowNo: 2, needBy: '2026-10-16' },
    ]);
    expect(view.rows.map((r) => [r.orderBy, r.risk, r.nextAction])).toEqual([
      ['2026-10-15', 'at_risk', 'order_now'],
      ['2026-10-12', 'overdue', 'order_now'],
    ]);
  });
});

describe('setting and moving dates (N1, N5)', () => {
  it('keeps each change with its reason, and refuses a past date or a move without one', async () => {
    await m.market();
    const boq = await firmBoq();
    await scheduled(boq.id, [{ rowNo: 1, needBy: '2026-11-30' }]);
    const past = await setDates(boq.id, [{ rowNo: 1, needBy: '2026-10-12' }], {
      reason: 'Slab early',
    });
    expect(past.response.status).toBe(422);
    expect(past.error).toMatchObject({ error: { code: 'SCHEDULE_INVALID' } });
    const unexplained = await setDates(boq.id, [{ rowNo: 1, needBy: '2026-12-07' }]);
    expect(unexplained.response.status).toBe(422);
    expect(unexplained.error).toMatchObject({ error: { code: 'SCHEDULE_REASON_REQUIRED' } });
    const missing = await setDates(boq.id, [{ rowNo: 9, needBy: '2026-12-07' }]);
    expect(missing.error).toMatchObject({ error: { code: 'SCHEDULE_INVALID' } });

    const moved = await setDates(boq.id, [{ rowNo: 1, needBy: '2026-12-07' }], {
      reason: 'Flooring moved a week',
    });
    expect(moved.response.status, JSON.stringify(moved.error)).toBe(200);
    const cleared = await setDates(boq.id, [{ rowNo: 1, needBy: null }], {
      reason: 'Client supplies the tiles',
    });
    expect(cleared.data?.rows[0]).toMatchObject({ needBy: null, risk: 'no_date' });
    expect(
      cleared.data?.changes.map((c) => [c.kind, c.before, c.after, c.reason, c.actorId]),
    ).toEqual([
      ['need_by', '2026-12-07', null, 'Client supplies the tiles', PURCHASER_ID],
      ['need_by', '2026-11-30', '2026-12-07', 'Flooring moved a week', PURCHASER_ID],
      ['need_by', null, '2026-11-30', null, PURCHASER_ID],
    ]);
    // The history is kept as made.
    await expect(
      h.service.db
        .update(commerceScheduleChanges)
        .set({ reason: 'rewritten' })
        .where(eq(commerceScheduleChanges.boqId, boq.id)),
    ).rejects.toThrow();
  });
});

describe('alerts (N4)', () => {
  it('raises each alert once, tells the business once, and lists it for its members', async () => {
    await m.market();
    const boq = await firmBoq([TILE_ROW, MYSTERY_ROW]);
    await scheduled(boq.id, [
      { rowNo: 1, needBy: '2026-10-16' },
      { rowNo: 2, needBy: '2026-11-30' },
    ]);
    expect(await sweep()).toBe(1);
    // Run again at once, and judged again as a retry would: nothing more is raised or told.
    expect(await sweep()).toBe(0);
    const [schedule] = await h.service.db
      .select()
      .from(commerceBoqSchedules)
      .where(eq(commerceBoqSchedules.boqId, boq.id));
    await coreModules(h.deps).commerce.scheduleSweep.judgeOne(schedule!);
    expect(await m.events(ALERTED)).toEqual([
      {
        boqId: boq.id,
        buyerOrgId: ORG_T,
        raisedOn: '2026-10-13',
        overdue: 1,
        atRisk: 0,
        leadTimeUnknown: 1,
      },
    ]);
    const open = await openAlerts(boq.id);
    expect(open.map((a) => [a.rowNo, a.kind, a.orderBy]).sort()).toEqual([
      [1, 'overdue', '2026-10-12'],
      [2, 'lead_time_unknown', null],
    ]);

    const listed = await member().GET('/v1/orgs/{orgId}/schedule-alerts', {
      params: { path: { orgId: ORG_T } },
    });
    expect(listed.response.status, JSON.stringify(listed.error)).toBe(200);
    expect(listed.data?.alerts.map((a) => [a.boqName, a.rowNo, a.item, a.kind]).sort()).toEqual([
      ['Villa C', 1, TILE_ROW.item, 'overdue'],
      ['Villa C', 2, MYSTERY_ROW.item, 'lead_time_unknown'],
    ]);
    const view = await member().GET('/v1/boqs/{id}/schedule', path(boq.id));
    expect(view.data?.alerts).toHaveLength(2);
    // Another business's session reaches none of them.
    const other = await h.client('org-owner').GET('/v1/orgs/{orgId}/schedule-alerts', {
      params: { path: { orgId: ORG_T } },
    });
    expect(other.response.status).toBe(403);
  });

  it('resolves an alert whose risk ended, and keeps the order-by date a lead time moved', async () => {
    await m.market();
    const boq = await firmBoq();
    const first = await scheduled(boq.id, [{ rowNo: 1, needBy: '2026-10-16' }]);
    const winner = first.rows[0]!.lead!.offerId;
    await sweep();
    expect((await openAlerts(boq.id)).map((a) => a.kind)).toEqual(['overdue']);

    await setDates(boq.id, [{ rowNo: 1, needBy: '2026-11-30' }], { reason: 'Site delayed' });
    expect(await sweep()).toBe(1);
    expect(await openAlerts(boq.id)).toEqual([]);
    const [resolved] = await h.service.db
      .select()
      .from(commerceScheduleAlerts)
      .where(eq(commerceScheduleAlerts.boqId, boq.id));
    expect(resolved).toMatchObject({ kind: 'overdue', resolution: 'changed' });

    // Every seller of the item now takes five days (as their own edits would set it), so whichever
    // offer wins the buy box carries it; the next day's judging keeps the move.
    const [won] = await h.service.db
      .select({ variantId: commercePriceItems.variantId })
      .from(commercePriceItems)
      .where(eq(commercePriceItems.id, winner));
    await h.service.db
      .update(commercePriceItems)
      .set({ leadDays: 5 })
      .where(eq(commercePriceItems.variantId, won!.variantId));
    h.clock.advance(86_400_000);
    expect(await sweep()).toBe(1);
    const view = await member().GET('/v1/boqs/{id}/schedule', path(boq.id));
    // Monday 30 Nov back eight working days: Friday 20 Nov.
    expect(view.data?.rows[0]).toMatchObject({ orderBy: '2026-11-20', risk: 'on_track' });
    expect(view.data?.changes[0]).toMatchObject({
      kind: 'order_by',
      before: '2026-11-25',
      after: '2026-11-20',
      daysBefore: 4,
      daysAfter: 8,
      actorId: null,
      reason: null,
    });
    // One alert was ever told.
    expect(await m.events(ALERTED)).toHaveLength(1);
  });

  it('keeps an open alert’s dates with its row’s, and tells no one again', async () => {
    await m.market();
    const boq = await firmBoq();
    await scheduled(boq.id, [{ rowNo: 1, needBy: '2026-10-16' }]);
    await sweep();
    // Thursday 15 Oct back four working days: Saturday 10 Oct; still overdue.
    const moved = await setDates(boq.id, [{ rowNo: 1, needBy: '2026-10-15' }], {
      reason: 'Slab a day early',
    });
    expect(moved.response.status, JSON.stringify(moved.error)).toBe(200);
    expect(await sweep()).toBe(1);
    const open = await openAlerts(boq.id);
    expect(open.map((a) => [a.kind, a.needBy, a.orderBy])).toEqual([
      ['overdue', '2026-10-15', '2026-10-10'],
    ]);
    expect(await m.events(ALERTED)).toHaveLength(1);
  });

  it('raises nothing at night before the alert hour, then moves the alert from it', async () => {
    await m.market();
    const boq = await firmBoq();
    // Saturday 17 Oct back four working days: today, Tuesday 13 Oct; at risk.
    await scheduled(boq.id, [{ rowNo: 1, needBy: '2026-10-17' }]);
    expect(await sweep()).toBe(1);
    expect((await openAlerts(boq.id)).map((a) => a.kind)).toEqual(['at_risk']);

    // 01:00 IST on 14 Oct: the row is overdue now, and its schedule is looked at again for its
    // open alert; nobody is told at night, and the alert stays as it was.
    h.clock.set(new Date('2026-10-13T19:30:00.000Z'));
    expect(await sweep()).toBe(1);
    expect((await openAlerts(boq.id)).map((a) => a.kind)).toEqual(['at_risk']);
    expect(await m.events(ALERTED)).toHaveLength(1);
    const night = await member().GET('/v1/boqs/{id}/schedule', path(boq.id));
    expect(night.data?.rows[0]).toMatchObject({ risk: 'overdue' });

    // 08:30 IST: the day's judging moves it to overdue and tells the business once.
    h.clock.set(new Date('2026-10-14T03:00:00.000Z'));
    expect(await sweep()).toBe(1);
    expect((await openAlerts(boq.id)).map((a) => a.kind)).toEqual(['overdue']);
    const told = await m.events(ALERTED);
    expect(told).toHaveLength(2);
    expect(told.at(-1)).toMatchObject({ raisedOn: '2026-10-14', overdue: 1, atRisk: 0 });
  });

  it('resolves a discarded BOQ’s alerts and lets its schedule go', async () => {
    await m.market();
    const boq = await firmBoq();
    await scheduled(boq.id, [{ rowNo: 1, needBy: '2026-10-16' }]);
    await sweep();
    const gone = await purchaser().DELETE('/v1/boqs/{id}', path(boq.id));
    expect(gone.response.status).toBe(204);
    h.clock.advance(86_400_000);
    expect(await sweep()).toBe(1);
    expect(await openAlerts(boq.id)).toEqual([]);
    const [resolved] = await h.service.db
      .select()
      .from(commerceScheduleAlerts)
      .where(eq(commerceScheduleAlerts.boqId, boq.id));
    expect(resolved?.resolution).toBe('discarded');
    expect(
      await h.service.db
        .select()
        .from(commerceBoqSchedules)
        .where(eq(commerceBoqSchedules.boqId, boq.id)),
    ).toEqual([]);
  });
});
