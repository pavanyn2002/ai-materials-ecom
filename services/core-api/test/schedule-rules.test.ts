// Need-by scheduling's pure rules (docs/design/need-by.md N2–N4; plan TD-23): working days
// counted back from a need-by date through each disclosed buffer, the working week and holidays;
// a row's risk and next action (bought, left out, no date, no lead time, overdue, at risk, on
// track); which need-by dates may be set; and the alerts raised once and resolved with a reason.
import { describe, expect, it } from 'vitest';
import {
  alertMoves,
  alertStart,
  judgeRow,
  needByProblem,
  resolutionOf,
  SCHEDULE_BUFFERS,
  stateOf,
  workingDaysBefore,
  workingDaysBetween,
  workingOf,
  type LeadTime,
  type ScheduleRisk,
} from '../src/modules/commerce';

/** Monday to Saturday with no holidays, the shipped week. */
const WEEK = new Set<string>();
/** 2026-10-13 is a Tuesday. */
const TODAY = '2026-10-13';
const LEAD: LeadTime = {
  offerId: 'pri_1',
  leadDays: 1,
  transitDays: 0,
  stockFreshness: 'confirmed',
  stockCountedOn: TODAY,
};

describe('working days (N2)', () => {
  it('counts back over Sundays and holidays, never counting the date itself', () => {
    expect(workingDaysBefore('2026-11-30', 0, WEEK)).toBe('2026-11-30');
    // Monday 30 Nov back four: Sat 28, Fri 27, Thu 26, Wed 25.
    expect(workingDaysBefore('2026-11-30', 4, WEEK)).toBe('2026-11-25');
    // Back over Sunday 25 Oct.
    expect(workingDaysBefore('2026-10-27', 2, WEEK)).toBe('2026-10-24');
    const diwali = Object.assign(new Set(['2026-11-09']), {
      workingWeek: ['mon', 'tue', 'wed', 'thu', 'fri'] as const,
    });
    // Tue 10 Nov back two with Monday 9 a holiday and a five-day week: Fri 6, Thu 5.
    expect(workingDaysBefore('2026-11-10', 2, diwali)).toBe('2026-11-05');
    expect(() => workingDaysBefore(TODAY, -1, WEEK)).toThrow(RangeError);
  });

  it('counts the working days after a date up to another', () => {
    expect(workingDaysBetween(TODAY, TODAY, WEEK)).toBe(0);
    expect(workingDaysBetween(TODAY, '2026-10-15', WEEK)).toBe(2);
    // Sunday 18 Oct is not counted.
    expect(workingDaysBetween(TODAY, '2026-10-19', WEEK)).toBe(5);
    expect(workingDaysBetween('2026-10-19', TODAY, WEEK)).toBe(0);
  });

  it('discloses each part of the working back', () => {
    expect(workingOf({ ...LEAD, leadDays: 3, transitDays: 2 }, SCHEDULE_BUFFERS)).toEqual({
      approvalDays: 1,
      leadDays: 3,
      transitDays: 2,
      unloadingDays: 1,
      inspectionDays: 1,
      totalDays: 8,
    });
  });
});

describe('a row judged today (N3)', () => {
  const judge = (facts: Parameters<typeof judgeRow>[0]) =>
    judgeRow(facts, TODAY, SCHEDULE_BUFFERS, WEEK);

  it('is done once bought and not needed once left out, whatever its dates', () => {
    expect(judge({ state: 'ordered', needBy: '2026-10-14', lead: 'no_offer' })).toEqual({
      orderBy: null,
      working: null,
      risk: 'done',
      nextAction: 'none',
    });
    expect(judge({ state: 'left_out', needBy: '2026-10-14', lead: LEAD }).risk).toBe('not_needed');
  });

  it('asks for a date, a product or a seller before it guesses', () => {
    expect(judge({ state: 'to_order', needBy: null, lead: LEAD })).toMatchObject({
      risk: 'no_date',
      nextAction: 'set_need_by',
    });
    expect(judge({ state: 'to_order', needBy: '2026-11-30', lead: 'not_matched' })).toMatchObject({
      orderBy: null,
      risk: 'lead_time_unknown',
      nextAction: 'choose_product',
    });
    expect(judge({ state: 'to_order', needBy: '2026-11-30', lead: 'no_offer' })).toMatchObject({
      risk: 'lead_time_unknown',
      nextAction: 'find_seller',
    });
  });

  it('is on track, at risk within the warning, and overdue past its order-by date', () => {
    expect(judge({ state: 'to_order', needBy: '2026-11-30', lead: LEAD })).toMatchObject({
      orderBy: '2026-11-25',
      risk: 'on_track',
      nextAction: 'order_by',
    });
    // Tue 20 Oct back four: Mon 19, Sat 17, Fri 16, Thu 15; two working days away.
    expect(judge({ state: 'to_order', needBy: '2026-10-20', lead: LEAD })).toMatchObject({
      orderBy: '2026-10-15',
      risk: 'at_risk',
      nextAction: 'order_now',
    });
    // An order-by date of today is at risk, not yet overdue.
    expect(judge({ state: 'to_order', needBy: '2026-10-17', lead: LEAD })).toMatchObject({
      orderBy: TODAY,
      risk: 'at_risk',
    });
    expect(judge({ state: 'in_cart', needBy: '2026-10-16', lead: LEAD })).toMatchObject({
      orderBy: '2026-10-12',
      risk: 'overdue',
      nextAction: 'check_out',
    });
    // A need-by date already past is overdue too.
    expect(judge({ state: 'to_order', needBy: '2026-10-01', lead: LEAD }).risk).toBe('overdue');
  });

  it('reads a row’s buying state from its lineage', () => {
    expect(stateOf(false, undefined)).toBe('to_order');
    expect(stateOf(false, 'in_cart')).toBe('in_cart');
    expect(stateOf(true, 'in_cart')).toBe('left_out');
    // Bought before it was left out: it was bought.
    expect(stateOf(true, 'ordered')).toBe('ordered');
  });
});

describe('need-by dates a member may set (N1)', () => {
  it('takes a calendar date from today to two years ahead', () => {
    expect(needByProblem(TODAY, TODAY)).toBeNull();
    expect(needByProblem('2028-10-12', TODAY)).toBeNull();
    expect(needByProblem('2028-10-13', TODAY)).toMatch(/two years/);
    expect(needByProblem('2026-10-12', TODAY)).toMatch(/before today/);
    expect(needByProblem('2026-02-30', TODAY)).toMatch(/calendar date/);
    expect(needByProblem('13/10/2026', TODAY)).toMatch(/calendar date/);
  });
});

describe('alerts (N4)', () => {
  const risks = (entries: [number, ScheduleRisk][]) => new Map(entries);

  it('raises one per row and kind while it holds, and nothing again on a second judging', () => {
    const first = alertMoves(
      risks([
        [1, 'overdue'],
        [2, 'at_risk'],
        [3, 'on_track'],
        [4, 'lead_time_unknown'],
        [5, 'no_date'],
      ]),
      [],
    );
    expect(first).toEqual({
      raise: [
        { rowNo: 1, kind: 'overdue' },
        { rowNo: 2, kind: 'at_risk' },
        { rowNo: 4, kind: 'lead_time_unknown' },
      ],
      resolve: [],
    });
    expect(
      alertMoves(
        risks([
          [1, 'overdue'],
          [2, 'at_risk'],
          [4, 'lead_time_unknown'],
        ]),
        first.raise,
      ),
    ).toEqual({ raise: [], resolve: [] });
  });

  it('moves an at-risk alert to overdue, and resolves those that ended', () => {
    const open = [
      { rowNo: 1, kind: 'at_risk' as const },
      { rowNo: 2, kind: 'overdue' as const },
      { rowNo: 3, kind: 'overdue' as const },
    ];
    expect(
      alertMoves(
        risks([
          [1, 'overdue'],
          [2, 'done'],
        ]),
        open,
      ),
    ).toEqual({
      raise: [{ rowNo: 1, kind: 'overdue' }],
      resolve: open,
    });
    expect(resolutionOf('done')).toBe('ordered');
    expect(resolutionOf('overdue')).toBe('changed');
    expect(resolutionOf('on_track')).toBe('changed');
    expect(resolutionOf('not_needed')).toBe('not_needed');
    expect(resolutionOf('no_date')).toBe('cleared');
    expect(resolutionOf(undefined)).toBe('cleared');
  });

  it('raises nothing in the quiet hours, and resolves only the alerts whose risk ended', () => {
    const open = [
      { rowNo: 1, kind: 'at_risk' as const },
      { rowNo: 2, kind: 'overdue' as const },
      { rowNo: 3, kind: 'overdue' as const },
      { rowNo: 4, kind: 'lead_time_unknown' as const },
    ];
    expect(
      alertMoves(
        risks([
          // Turned overdue at midnight: its alert waits for the day's judging to move it.
          [1, 'overdue'],
          // Bought meanwhile: resolved at once.
          [2, 'done'],
          // Row 3's date was cleared (no risk kept for it); row 4 holds.
          [4, 'lead_time_unknown'],
          // Newly at risk: not raised until the alert hour.
          [5, 'at_risk'],
        ]),
        open,
        true,
      ),
    ).toEqual({
      raise: [],
      resolve: [
        { rowNo: 2, kind: 'overdue' },
        { rowNo: 3, kind: 'overdue' },
      ],
    });
  });

  it('starts the day’s alerts at the hour in IST', () => {
    expect(alertStart(TODAY, 8).toISOString()).toBe('2026-10-13T02:30:00.000Z');
  });
});
