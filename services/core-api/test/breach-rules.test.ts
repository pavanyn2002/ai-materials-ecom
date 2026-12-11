// The breach register's pure rules (docs/design/dpdp-loose-ends.md §2, §6, §9): the clocks from
// awareness, a clock's state, the overdue set, closing, the facts' order in time and the
// register's order, with properties where there are invariants.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  closeProblem,
  clocksFrom,
  clocksOf,
  clockState,
  dueOf,
  extensionProblem,
  INTIMATION_HOURS,
  nextDue,
  noticeTimeProblem,
  NOTICE_KINDS,
  overdueKinds,
  PRINCIPAL_HOURS,
  registerOrder,
  REPORT_HOURS,
  timelineProblem,
  type NoticeFact,
} from '../src/modules/breaches';

const HOUR = 3_600_000;
const AWARE = new Date('2026-11-27T00:00:00.000Z');
const SHIPPED = { intimation: INTIMATION_HOURS, report: REPORT_HOURS, principals: PRINCIPAL_HOURS };
const breach = (extended: Date | null = null) => ({
  ...clocksFrom(AWARE, SHIPPED),
  reportExtendedTo: extended,
});
const at = (hours: number) => new Date(AWARE.getTime() + hours * HOUR);
const sent = (kind: NoticeFact['kind'], hours: number): NoticeFact => ({
  kind,
  outcome: 'sent',
  sentAt: at(hours),
});

describe('the clocks', () => {
  it('run from awareness by the shipped hours: 24, 72 and 72', () => {
    expect(breach()).toEqual({
      intimationDueAt: at(24),
      reportDueAt: at(72),
      principalsDueAt: at(72),
      reportExtendedTo: null,
    });
    // The Board's extension moves the report's deadline only.
    expect(dueOf('board_report', breach(at(120)))).toEqual(at(120));
    expect(dueOf('board_intimation', breach(at(120)))).toEqual(at(24));
    expect(extensionProblem(at(72), at(72))).toBe(true);
    expect(extensionProblem(at(72), at(73))).toBe(false);
  });

  it('are due, overdue at the deadline, sent, sent late or not owed', () => {
    expect(clockState(at(24), undefined, at(23))).toBe('due');
    expect(clockState(at(24), undefined, at(24))).toBe('overdue');
    expect(clockState(at(24), sent('board_intimation', 20), at(30))).toBe('sent');
    expect(clockState(at(24), sent('board_intimation', 25), at(30))).toBe('sent_late');
    expect(
      clockState(at(24), { kind: 'principals', outcome: 'not_owed', sentAt: at(50) }, at(99)),
    ).toBe('not_owed');
  });

  it('list every notice once, and the next deadline still waiting', () => {
    const clocks = clocksOf(breach(), [sent('board_intimation', 2)], at(30));
    expect(clocks.map((c) => [c.kind, c.state])).toEqual([
      ['board_intimation', 'sent'],
      ['board_report', 'due'],
      ['principals', 'due'],
    ]);
    expect(nextDue(breach(), [sent('board_intimation', 2)], at(30))).toEqual(at(72));
    expect(
      nextDue(
        breach(),
        NOTICE_KINDS.map((k) => sent(k, 1)),
        at(30),
      ),
    ).toBeNull();
  });

  it('are overdue exactly when unrecorded at or past their deadline (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 200 }),
        fc.subarray([...NOTICE_KINDS]),
        fc.option(fc.integer({ min: 73, max: 400 }), { nil: null }),
        (nowHours, recorded, extendedHours) => {
          const b = breach(extendedHours === null ? null : at(extendedHours));
          const notices = recorded.map((k) => sent(k, 1));
          const now = at(nowHours);
          const overdue = overdueKinds(b, notices, now);
          for (const kind of NOTICE_KINDS) {
            const expected = !recorded.includes(kind) && dueOf(kind, b).getTime() <= now.getTime();
            expect(overdue.includes(kind)).toBe(expected);
          }
          // Recording every notice leaves nothing overdue, whatever the time.
          expect(
            overdueKinds(
              b,
              NOTICE_KINDS.map((k) => sent(k, 500)),
              now,
            ),
          ).toEqual([]);
        },
      ),
    );
  });
});

describe('closing', () => {
  it('needs containment and every notice, sent or not owed', () => {
    const all = NOTICE_KINDS.map((k) => sent(k, 1));
    expect(closeProblem('open', null, all)).toBe('BREACH_NOT_CONTAINED');
    expect(closeProblem('open', at(1), all.slice(1))).toBe('BREACH_NOTICES_OPEN');
    expect(closeProblem('open', at(1), all)).toBeNull();
    expect(
      closeProblem('open', at(1), [
        ...all.slice(0, 2),
        { kind: 'principals', outcome: 'not_owed', sentAt: at(2) },
      ]),
    ).toBeNull();
    expect(closeProblem('closed', at(1), all)).toBe('BREACH_CLOSED');
  });
});

describe('the facts in time', () => {
  const now = at(100);
  it('start no later than awareness, contain no earlier than the start, none ahead of now', () => {
    expect(timelineProblem({ awareAt: AWARE, startedAt: at(-5), containedAt: at(2) }, now)).toBe(
      null,
    );
    expect(timelineProblem({ awareAt: AWARE, startedAt: at(1), containedAt: null }, now)).toBe(
      'BREACH_TIMELINE',
    );
    expect(timelineProblem({ awareAt: AWARE, startedAt: at(-5), containedAt: at(-6) }, now)).toBe(
      'BREACH_TIMELINE',
    );
    expect(timelineProblem({ awareAt: at(101), startedAt: null, containedAt: null }, now)).toBe(
      'BREACH_IN_FUTURE',
    );
    // Contained before it was found is fine: found afterwards.
    expect(timelineProblem({ awareAt: AWARE, startedAt: null, containedAt: at(-1) }, now)).toBe(
      null,
    );
  });

  it('give a notice after awareness and not ahead of now', () => {
    expect(noticeTimeProblem(AWARE, at(-1), now)).toBe(true);
    expect(noticeTimeProblem(AWARE, at(1), now)).toBe(false);
    expect(noticeTimeProblem(AWARE, at(101), now)).toBe(true);
  });
});

describe('the register', () => {
  type Row = { id: string; status: 'open' | 'closed'; awareAt: Date; closedAt: Date | null };
  const rows: Row[] = [
    { id: 'a', status: 'closed', awareAt: at(0), closedAt: at(10) },
    { id: 'b', status: 'open', awareAt: at(0), closedAt: null },
    { id: 'c', status: 'open', awareAt: at(1), closedAt: null },
    { id: 'd', status: 'closed', awareAt: at(0), closedAt: at(20) },
    { id: 'e', status: 'open', awareAt: at(2), closedAt: null },
  ];
  const next = (row: Row) =>
    row.id === 'c'
      ? { overdue: true, nextDue: at(5) }
      : row.id === 'b'
        ? { overdue: false, nextDue: at(50) }
        : { overdue: false, nextDue: null };

  it('puts overdue first, then by next deadline, then nothing waiting, closed last', () => {
    expect(registerOrder(rows, next).map((r) => r.id)).toEqual(['c', 'b', 'e', 'd', 'a']);
    // The input is not changed.
    expect(rows.map((r) => r.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('orders rows of one rank by their deadline, else by when the breach was known, then by id', () => {
    const open = (id: string, awareHours: number): Row => ({
      id,
      status: 'open',
      awareAt: at(awareHours),
      closedAt: null,
    });
    const closed = (id: string, closedAt: Date | null): Row => ({
      id,
      status: 'closed',
      awareAt: at(0),
      closedAt,
    });
    const due: Record<string, number> = { late2: 9, late1: 4, soon2: 60, soon1: 40, soonTie: 40 };
    const mixed: Row[] = [
      closed('z-never-stamped', null),
      closed('y', at(30)),
      closed('x', at(30)),
      open('idle2', 7),
      open('idle1', 3),
      open('idle0', 3),
      open('soon2', 0),
      open('soonTie', 0),
      open('soon1', 0),
      open('late2', 0),
      open('late1', 0),
    ];
    const state = (row: Row) =>
      row.id in due
        ? { overdue: row.id.startsWith('late'), nextDue: at(due[row.id]!) }
        : { overdue: false, nextDue: null };

    expect(registerOrder(mixed, state).map((r) => r.id)).toEqual([
      'late1',
      'late2',
      'soon1',
      'soonTie',
      'soon2',
      'idle0',
      'idle1',
      'idle2',
      'x',
      'y',
      'z-never-stamped',
    ]);
    expect(registerOrder([mixed[0]!, mixed[0]!], state)).toHaveLength(2);
  });

  it('is a permutation whatever the input order (property)', () => {
    fc.assert(
      fc.property(fc.shuffledSubarray(rows, { minLength: 0 }), (shuffled) => {
        const ordered = registerOrder(shuffled, next);
        expect(ordered.map((r) => r.id).sort()).toEqual(shuffled.map((r) => r.id).sort());
        // Stable: the same set in any order sorts the same.
        expect(registerOrder([...shuffled].reverse(), next).map((r) => r.id)).toEqual(
          ordered.map((r) => r.id),
        );
      }),
    );
  });
});
