// Scheduling rules without a database (docs/design/scheduling.md S2, S3): India time, working
// hours, slot generation with notice, horizon, buffers and busy time, and booking lengths.
import { describe, expect, it } from 'vitest';
import {
  beforeCutoff,
  blockedRange,
  hasMeeting,
  hoursProblems,
  isoWeekday,
  istDate,
  istInstant,
  lengthOf,
  overlaps,
  slotsFor,
  TYPES,
  typeRulesOf,
  type Hours,
} from '../src/modules/scheduling';

const ALL_WEEK = (start: number, end: number): Hours[] =>
  [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, startMinute: start, endMinute: end }));
const ist = (s: Date) => s.toISOString();

describe('India time (S3)', () => {
  it('converts between instants and IST dates and minutes', () => {
    expect(istDate(new Date('2026-10-13T18:29:00Z'))).toBe('2026-10-13');
    expect(istDate(new Date('2026-10-13T18:30:00Z'))).toBe('2026-10-14');
    expect(ist(istInstant('2026-10-14', 600))).toBe('2026-10-14T04:30:00.000Z');
    expect(isoWeekday('2026-10-12')).toBe(1);
    expect(isoWeekday('2026-10-18')).toBe(7);
  });
});

describe('working hours', () => {
  it('stay on the half-hour grid, inside a day, without overlaps', () => {
    expect(hoursProblems(ALL_WEEK(540, 1080))).toEqual([]);
    const fields = hoursProblems([
      { weekday: 0, startMinute: 540, endMinute: 600 },
      { weekday: 1, startMinute: 545, endMinute: 600 },
      { weekday: 2, startMinute: 600, endMinute: 540 },
      { weekday: 3, startMinute: 540, endMinute: 720 },
      { weekday: 3, startMinute: 660, endMinute: 780 },
    ]).map((p) => p.message);
    expect(fields).toEqual([
      'Weekdays run 1 (Monday) to 7 (Sunday).',
      'Hours start and end on the hour or half hour.',
      'A window starts before it ends, within one day.',
      'Windows overlap on weekday 3.',
    ]);
  });
});

describe('slots (S2)', () => {
  const now = new Date('2026-10-13T06:00:00Z'); // 11:30 IST, Tuesday 13 October

  it('offer every half hour inside the hours, after the notice', () => {
    const slots = slotsFor({
      type: 'consult',
      minutes: 30,
      hours: ALL_WEEK(600, 780),
      busy: [],
      fromDate: '2026-10-13',
      days: 2,
      now,
    });
    // Today: notice is 2 h, so 13:30 IST is the earliest, past the 13:00 close. Tomorrow: all six.
    expect(slots.map((s) => ist(s.startsAt))).toEqual([
      '2026-10-14T04:30:00.000Z',
      '2026-10-14T05:00:00.000Z',
      '2026-10-14T05:30:00.000Z',
      '2026-10-14T06:00:00.000Z',
      '2026-10-14T06:30:00.000Z',
      '2026-10-14T07:00:00.000Z',
    ]);
    expect(ist(slots[0]!.endsAt)).toBe('2026-10-14T05:00:00.000Z');
  });

  it('keep travel buffers clear of busy time, and stop at the horizon', () => {
    const busy = [{ from: istInstant('2026-10-14', 660), until: istInstant('2026-10-14', 720) }];
    const visits = slotsFor({
      type: 'site_visit',
      minutes: 60,
      hours: ALL_WEEK(540, 900),
      busy,
      fromDate: '2026-10-14',
      days: 1,
      now,
    }).map((s) => (s.startsAt.getTime() - istInstant('2026-10-14', 0).getTime()) / 60_000);
    // 09:00–15:00 windows of an hour; anything whose 30-minute buffers touch 11:00–12:00 is out.
    expect(visits).toEqual([540, 570, 750, 780, 810, 840]);
    const far = slotsFor({
      type: 'consult',
      minutes: 30,
      hours: ALL_WEEK(600, 630),
      busy: [],
      fromDate: '2026-10-26',
      days: 3,
      now,
    });
    expect(far.map((s) => istDate(s.startsAt))).toEqual(['2026-10-26', '2026-10-27']);
  });

  it('compute blocked ranges, lengths and cutoffs', () => {
    const start = istInstant('2026-10-14', 600);
    expect(blockedRange('quick_job', start, 90)).toEqual({
      from: istInstant('2026-10-14', 570),
      until: istInstant('2026-10-14', 720),
    });
    expect(lengthOf('consult')).toBe(30);
    expect(lengthOf('quick_job', 90)).toBe(90);
    expect(() => lengthOf('quick_job', 45)).toThrow(/half hours/);
    expect(() => lengthOf('consult', 60)).toThrow(/30 to 30/);
    expect(beforeCutoff('consult', start, new Date(start.getTime() - 3_600_000))).toBe(true);
    expect(beforeCutoff('consult', start, new Date(start.getTime() - 3_599_000))).toBe(false);
    const a = { from: start, until: istInstant('2026-10-14', 630) };
    expect(
      overlaps(a, { from: istInstant('2026-10-14', 630), until: istInstant('2026-10-14', 660) }),
    ).toBe(false);
    expect(
      overlaps(a, { from: istInstant('2026-10-14', 629), until: istInstant('2026-10-14', 660) }),
    ).toBe(true);
  });
});

describe('the rules in force (configuration.md S3)', () => {
  const now = new Date('2026-10-13T06:00:00Z'); // 11:30 IST
  const start = new Date('2026-10-13T10:00:00Z');

  it('slots, buffers, cutoffs and video follow the rules given', () => {
    const rules = { ...TYPES.consult, noticeMinutes: 0, bufferMinutes: 15, cutoffMinutes: 600 };
    const today = slotsFor({
      type: 'consult',
      minutes: 30,
      hours: ALL_WEEK(600, 780),
      busy: [],
      fromDate: '2026-10-13',
      days: 1,
      now,
      rules,
    });
    // No notice: today's first slot is now, 11:30 IST.
    expect(today.map((x) => ist(x.startsAt))[0]).toBe('2026-10-13T06:00:00.000Z');
    expect(blockedRange('consult', start, 30, rules).from).toEqual(
      new Date(start.getTime() - 15 * 60_000),
    );
    expect(beforeCutoff('consult', start, now)).toBe(true);
    expect(beforeCutoff('consult', start, now, rules)).toBe(false);
    expect(hasMeeting('quick_job', { kind: 'vendor' })).toBe(false);
    expect(hasMeeting('quick_job', { kind: 'vendor' }, true)).toBe(true);
  });

  it('reads each type from the settings, the cutoff at the instant given', () => {
    const asked: [string, Date | undefined][] = [];
    const reader = {
      at: ((d: { key: string; default: unknown }, at?: Date) => {
        asked.push([d.key, at]);
        return d.key.endsWith('cutoff_minutes') ? 90 : d.default;
      }) as never,
      ref: (() => null) as never,
    };
    const made = new Date('2026-10-01T00:00:00Z');
    expect(typeRulesOf(reader)('site_visit', made)).toEqual({
      ...TYPES.site_visit,
      cutoffMinutes: 90,
    });
    expect(asked).toContainEqual(['scheduling.types.site_visit.cutoff_minutes', made]);
  });
});
