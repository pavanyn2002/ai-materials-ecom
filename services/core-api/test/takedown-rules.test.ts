// Takedown rules (docs/design/intermediary-takedowns.md §2): the deadline from receipt (T1), the
// kind read from an id, the queue's order (overdue first), the order's status from its content
// (T5) and when a reply may close it. Pure, with property tests for the invariants.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CLOCK_OF,
  COMPLAINT_HOURS,
  COMPLAINT_HOURS_SETTING,
  dueAt,
  isOverdue,
  isTargetRef,
  ORDER_HOURS,
  ORDER_HOURS_SETTING,
  purgeAfter,
  queueOrder,
  replyProblem,
  RETAIN_DAYS_SETTING,
  statusAfter,
  TAKEDOWN,
  TAKEDOWN_KINDS,
  TAKEDOWN_STATUSES,
  TARGET_KINDS,
  TARGET_STATUSES,
  targetKindOf,
  type TakedownStatus,
  type TargetStatus,
} from '../src/modules/takedowns';

const HOUR = 3_600_000;
const T0 = new Date('2026-11-27T04:30:00.000Z');
const ULID = '01M4T000000000000000000001';

describe('the clocks (T1)', () => {
  it('ship the rules’ hours: 36 for orders, 24 for complaints, 180 days kept', () => {
    expect([ORDER_HOURS, COMPLAINT_HOURS]).toEqual([36, 24]);
    expect(ORDER_HOURS_SETTING).toMatchObject({
      key: 'takedowns.deadlines.order_hours',
      default: 36,
      kind: 'statutory',
      timing: 'dated',
      approval: 'two',
    });
    expect(ORDER_HOURS_SETTING.type).toMatchObject({ max: 36 });
    expect(COMPLAINT_HOURS_SETTING).toMatchObject({ default: 24, type: { max: 24 } });
    expect(RETAIN_DAYS_SETTING).toMatchObject({ default: 180, type: { min: 180 } });
    for (const d of [ORDER_HOURS_SETTING, COMPLAINT_HOURS_SETTING, RETAIN_DAYS_SETTING]) {
      expect(d.help).toContain('CA/lawyer to confirm');
    }
  });

  it('runs court and government orders on the orders’ clock, complaints on their own', () => {
    expect(CLOCK_OF).toEqual({
      court_order: 'order',
      government_order: 'order',
      individual_complaint: 'complaint',
    });
  });

  it('puts the deadline its hours after receipt, always later than it', () => {
    expect(dueAt(T0, 36).toISOString()).toBe('2026-11-28T16:30:00.000Z');
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 4e12 }), fc.integer({ min: 1, max: 36 }), (t, h) => {
        const due = dueAt(new Date(t), h);
        expect(due.getTime() - t).toBe(h * HOUR);
      }),
    );
  });

  it('purges its retention after the reply', () => {
    expect(purgeAfter(T0, 180).toISOString()).toBe('2027-05-26T04:30:00.000Z');
  });
});

describe('content ids', () => {
  it('reads the kind from the prefix, and refuses anything else', () => {
    expect(targetKindOf(`rev_${ULID}`)).toBe('review');
    expect(targetKindOf(`pfi_${ULID}`)).toBe('portfolio_photo');
    expect(targetKindOf(`prj_${ULID}`)).toBe('gallery');
    expect(targetKindOf(`cpi_${ULID}`)).toBe('listing');
    expect(targetKindOf(`cmg_${ULID}`)).toBe('message');
    expect(targetKindOf(`usr_${ULID}`)).toBe(null);
    expect(targetKindOf('rev_short')).toBe(null);
    expect(targetKindOf(` rev_${ULID}`)).toBe(null);
    expect(isTargetRef('review', `cmg_${ULID}`)).toBe(false);
  });

  it('names one kind for any id it accepts', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 40 }), (ref) => {
        const kinds = TARGET_KINDS.filter((k) => isTargetRef(k, ref));
        expect(kinds.length).toBeLessThanOrEqual(1);
        expect(targetKindOf(ref)).toBe(kinds[0] ?? null);
      }),
    );
  });
});

type Row = { id: string; status: TakedownStatus; dueAt: Date; repliedAt: Date | null };
const row = fc.record({
  id: fc.string({ minLength: 1, maxLength: 6 }),
  status: fc.constantFrom(...TAKEDOWN_STATUSES),
  dueAt: fc.integer({ min: 0, max: 1e7 }).map((n) => new Date(T0.getTime() + (n - 5e6) * 1000)),
  repliedAt: fc.option(
    fc.integer({ min: 0, max: 1e7 }).map((n) => new Date(T0.getTime() - n * 1000)),
  ),
});

describe('the queue (§4)', () => {
  it('puts overdue orders first, then open by deadline, then those awaiting the reply', () => {
    const at = (h: number) => new Date(T0.getTime() + h * HOUR);
    const orders: Row[] = [
      { id: 'a', status: 'actioned', dueAt: at(-10), repliedAt: null },
      { id: 'b', status: 'open', dueAt: at(5), repliedAt: null },
      { id: 'c', status: 'open', dueAt: at(-1), repliedAt: null },
      { id: 'd', status: 'open', dueAt: at(2), repliedAt: null },
      { id: 'e', status: 'open', dueAt: at(-3), repliedAt: null },
    ];
    expect(queueOrder(orders, T0).map((o) => o.id)).toEqual(['e', 'c', 'd', 'b', 'a']);
    expect(orders.map((o) => o.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('never puts an order that is not overdue before one that is, and keeps every order', () => {
    fc.assert(
      fc.property(fc.array(row, { maxLength: 30 }), (orders) => {
        const sorted = queueOrder(orders, T0);
        expect(sorted).toHaveLength(orders.length);
        const firstCalm = sorted.findIndex((o) => !isOverdue(o, T0));
        if (firstCalm >= 0)
          expect(sorted.slice(firstCalm).some((o) => isOverdue(o, T0))).toBe(false);
        const lastClosed = sorted.map((o) => o.status).lastIndexOf('closed');
        const firstClosed = sorted.findIndex((o) => o.status === 'closed');
        if (firstClosed >= 0)
          expect(lastClosed - firstClosed + 1).toBe(
            orders.filter((o) => o.status === 'closed').length,
          );
      }),
    );
  });

  it('is overdue only while open, at or past the deadline', () => {
    expect(isOverdue({ status: 'open', dueAt: T0 }, T0)).toBe(true);
    expect(isOverdue({ status: 'open', dueAt: new Date(T0.getTime() + 1) }, T0)).toBe(false);
    expect(isOverdue({ status: 'actioned', dueAt: new Date(0) }, T0)).toBe(false);
  });
});

const target = fc.record({ status: fc.constantFrom<TargetStatus>(...TARGET_STATUSES) });

describe('the order’s status and its reply (T5)', () => {
  it('is open while content waits, actioned once none does, and stays closed', () => {
    expect(statusAfter('open', [{ status: 'pending' }, { status: 'removed' }])).toBe('open');
    expect(statusAfter('open', [{ status: 'removed' }, { status: 'not_found' }])).toBe('actioned');
    expect(statusAfter('actioned', [{ status: 'pending' }])).toBe('open');
    expect(statusAfter('closed', [{ status: 'pending' }])).toBe('closed');
    fc.assert(
      fc.property(fc.constantFrom(...TAKEDOWN_STATUSES), fc.array(target), (from, targets) => {
        const to = statusAfter(from, targets);
        if (to !== from) expect(TAKEDOWN.can(from, to)).toBe(true);
      }),
    );
  });

  it('closes as complied with nothing waiting, as declined with nothing removed', () => {
    expect(replyProblem('open', 'complied', [{ status: 'pending' }])).toBe('TAKEDOWN_PENDING');
    expect(replyProblem('actioned', 'complied', [{ status: 'removed' }])).toBe(null);
    expect(replyProblem('actioned', 'declined', [{ status: 'removed' }])).toBe('TAKEDOWN_REMOVED');
    expect(replyProblem('open', 'declined', [{ status: 'pending' }])).toBe(null);
    expect(replyProblem('closed', 'declined', [])).toBe('TAKEDOWN_CLOSED');
  });

  it('knows each kind of order', () => {
    expect(TAKEDOWN_KINDS).toEqual(['court_order', 'government_order', 'individual_complaint']);
  });
});
