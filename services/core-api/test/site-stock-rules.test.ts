// TD-26's pure rules (docs/design/site-inventory.md S2 to S11): a quantity moved between buckets,
// never below nothing and always accounted for (property tests over random movements); what
// receipts accepted per line and lot; what returns took and gave back per line; lots taken and
// given back; an issue's units still out; a count's difference; the keeping forms' checks; a
// transfer's lines and receipt; who keeps a site and who corrects it.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { siteStockRules as R } from '../src/modules/commerce';

const line = (lineNo: number, counted: number, accepted: number, held = 0) => ({
  lineNo,
  counted,
  accepted,
  held,
});

describe('buckets (S2)', () => {
  it('moves a quantity from one bucket to another and keeps every unit accounted for', () => {
    let b = R.moved(R.NO_STOCK, 'supplier', 'available', 100);
    expect(b).toMatchObject({ available: 100, received: 100 });
    b = R.moved(b, 'available', 'issued', 40);
    b = R.moved(b, 'issued', 'consumed', 32);
    b = R.moved(b, 'issued', 'available', 6);
    b = R.moved(b, 'issued', 'wasted', 2);
    b = R.moved(b, 'available', 'count', 1);
    b = R.moved(b, 'available', 'in_transit', 20);
    b = R.moved(b, 'in_transit', 'site', 19);
    b = R.moved(b, 'in_transit', 'lost', 1);
    expect(b).toMatchObject({
      available: 45,
      issued: 0,
      consumed: 32,
      wasted: 2,
      adjusted: -1,
      inTransit: 0,
      transferredOut: 19,
      lost: 1,
    });
    expect(R.accountedFor(b)).toBe(true);
    expect(R.belowNothing(b)).toBeNull();
    // The original is never changed.
    expect(R.NO_STOCK.available).toBe(0);
  });

  it('names the first bucket a movement would leave below nothing; a count may be', () => {
    expect(R.belowNothing(R.moved(R.NO_STOCK, 'available', 'issued', 1))).toBe('available');
    expect(R.belowNothing(R.moved(R.NO_STOCK, 'available', 'count', 0))).toBeNull();
    expect(R.belowNothing({ ...R.NO_STOCK, adjusted: -5 })).toBeNull();
  });

  it('gives each kind its way; a reversal has none of its own', () => {
    expect(R.pathOf('receipt')).toEqual({ from: 'supplier', to: 'available' });
    expect(R.pathOf('supplier_return')).toEqual({ from: 'available', to: 'returned' });
    expect(R.pathOf('consumption')).toEqual({ from: 'issued', to: 'consumed' });
    expect(R.pathOf('consumption', false)).toEqual({ from: 'available', to: 'consumed' });
    expect(R.pathOf('waste', false)).toEqual({ from: 'available', to: 'wasted' });
    expect(R.pathOf('transfer_in')).toEqual({ from: 'site', to: 'available' });
    expect(R.pathOf('count_match')).toEqual({ from: 'available', to: 'count' });
    expect(() => R.pathOf('reversal')).toThrow();
  });

  it('never leaves a bucket below nothing nor a unit unaccounted for, whatever is tried (property)', () => {
    const ways = R.MOVEMENT_KINDS.filter((k) => k !== 'reversal').map((k) => R.pathOf(k));
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(fc.integer({ min: 0, max: ways.length - 1 }), fc.integer({ min: 1, max: 50 })),
          {
            maxLength: 60,
          },
        ),
        (steps) => {
          let b = R.NO_STOCK;
          for (const [i, q] of steps) {
            const way = ways[i]!;
            const next = R.moved(b, way.from, way.to, q);
            // The ledger refuses what would go below nothing (S2); otherwise it moves.
            if (R.belowNothing(next) === null) b = next;
            expect(R.belowNothing(b)).toBeNull();
            expect(R.accountedFor(b)).toBe(true);
          }
        },
      ),
    );
  });
});

describe('what receipts accepted, per line and lot (S3)', () => {
  it('counts each current version in its batch and an inspection release in the receipt’s batch', () => {
    const got = R.acceptedByLot(
      [
        { rootId: 'grn_a', lines: [{ lineNo: 1, accepted: 50, batch: ' b-7 ' }] },
        {
          rootId: 'grn_b',
          lines: [
            { lineNo: 1, accepted: 30, batch: null },
            { lineNo: 2, accepted: 0, batch: 'x' },
          ],
        },
      ],
      [
        { receiptRootId: 'grn_a', lineNo: 1, decision: 'accept', quantity: 10 },
        { receiptRootId: 'grn_a', lineNo: 1, decision: 'reject', quantity: 5 },
        { receiptRootId: 'grn_gone', lineNo: 1, decision: 'accept', quantity: 99 },
      ],
    );
    expect(Object.fromEntries(got)).toEqual({ '1|B-7': 60, '1|': 30 });
    expect(R.splitLotKey('1|B-7')).toEqual({ lineNo: 1, lot: 'B-7' });
    expect(R.lotOf(null)).toBe('');
  });
});

describe('what a return takes from the store, fixed when it is asked (S4)', () => {
  it('takes what never entered first, never more than asked', () => {
    // 60 counted, 50 accepted, 10 damaged or rejected: a return of 15 takes 5 from the store.
    expect(R.returnTake(line(1, 60, 50), [], 15)).toBe(5);
    expect(R.returnTake(line(1, 60, 50), [], 8)).toBe(0);
    // Earlier returns used the units that never entered first.
    expect(R.returnTake(line(1, 60, 50), [{ quantity: 8, taken: 0 }], 4)).toBe(2);
    expect(R.returnTake(line(1, 60, 50), [{ quantity: 15, taken: 5 }], 4)).toBe(4);
  });

  it('counts held goods neither as in the store nor as never entered', () => {
    // 10 counted, 6 accepted, 4 held: what may be returned is the accepted 6, all from the store.
    expect(R.returnTake(line(1, 10, 6, 4), [], 4)).toBe(4);
  });

  it('takes nothing of a line never received', () => {
    expect(R.returnTake(line(1, 0, 0), [], 3)).toBe(0);
  });

  it('takes from lots in lot order, and gives back to the last lot first', () => {
    expect(
      R.takeFromLots(7, [
        { lot: 'B', quantity: 5 },
        { lot: 'A', quantity: 4 },
      ]),
    ).toEqual([
      { lot: 'A', quantity: 4 },
      { lot: 'B', quantity: 3 },
    ]);
    expect(R.takeFromLots(10, [{ lot: 'A', quantity: 4 }])).toBeNull();
    expect(
      R.giveBackToLots(5, [
        { lot: 'A', quantity: 4 },
        { lot: 'B', quantity: 3 },
      ]),
    ).toEqual([
      { lot: 'B', quantity: 3 },
      { lot: 'A', quantity: 2 },
    ]);
  });
});

describe('issues, counts and the keeping forms (S5 to S9)', () => {
  const mv = (
    id: string,
    kind: Parameters<typeof R.pathOf>[0],
    quantity: number,
    issueId: string | null = null,
    fromIssue = true,
  ) => ({
    id,
    kind,
    issueId,
    quantity,
    ...((p) => ({ fromBucket: p.from, toBucket: p.to }))(R.pathOf(kind, fromIssue)),
  });

  it('keeps an issue’s units out until used, returned or wasted against it', () => {
    const rows = [
      mv('ssm_i', 'issue', 40),
      mv('ssm_c', 'consumption', 32, 'ssm_i'),
      mv('ssm_r', 'crew_return', 6, 'ssm_i'),
      mv('ssm_other', 'consumption', 3, 'ssm_j'),
    ];
    expect(R.outstanding('ssm_i', rows)).toBe(2);
    // A consumption reversed puts its units back with the crew.
    const reversal = {
      id: 'ssm_x',
      kind: 'reversal' as const,
      issueId: 'ssm_i',
      quantity: 32,
      fromBucket: 'consumed' as const,
      toBucket: 'issued' as const,
    };
    expect(R.outstanding('ssm_i', [...rows, reversal])).toBe(34);
  });

  it('needs a count to say what the store showed when it was counted (S7)', () => {
    const at = '2026-10-01T10:00:00.000Z';
    expect(
      R.keepProblems(
        { kind: 'count', balanceId: 'b', counted: 3, note: 'Saturday count', occurredAt: at },
        false,
      ),
    ).toHaveLength(1);
    expect(R.countIsStale({ available: 30 }, 50, false)).toBe(true);
    expect(R.countIsStale({ available: 50 }, 50, true)).toBe(true);
    expect(R.countIsStale({ available: 50 }, 50, false)).toBe(false);
  });

  it('makes a count’s difference, or nothing when it matches', () => {
    expect(R.countDifference(10, 12)).toEqual({ kind: 'count_gain', quantity: 2 });
    expect(R.countDifference(10, 7)).toEqual({ kind: 'count_loss', quantity: 3 });
    expect(R.countDifference(10, 10)).toBeNull();
  });

  const at = '2026-10-01T10:00:00.000Z';
  it('checks each form', () => {
    expect(
      R.keepProblems(
        { kind: 'issue', balanceId: 'b', quantity: 5, crew: 'Masons', occurredAt: at },
        false,
      ),
    ).toEqual([]);
    expect(
      R.keepProblems(
        { kind: 'issue', balanceId: 'b', quantity: 5, crew: '  ', occurredAt: at },
        false,
      ),
    ).toHaveLength(1);
    expect(
      R.keepProblems(
        { kind: 'issue', balanceId: 'b', quantity: 0, crew: 'M', occurredAt: at },
        false,
      ),
    ).toHaveLength(1);
    expect(
      R.keepProblems({ kind: 'consumption', balanceId: 'b', quantity: 1, occurredAt: at }, false),
    ).toHaveLength(1);
    expect(
      R.keepProblems({ kind: 'consumption', balanceId: 'b', quantity: 1, occurredAt: at }, true),
    ).toEqual([]);
    expect(
      R.keepProblems({ kind: 'crew_return', balanceId: 'b', quantity: 1, occurredAt: at }, true),
    ).toHaveLength(1);
    expect(
      R.keepProblems({ kind: 'waste', balanceId: 'b', quantity: 1, occurredAt: at }, false),
    ).toHaveLength(1);
    expect(
      R.keepProblems(
        { kind: 'waste', balanceId: 'b', quantity: 1, reason: 'other', occurredAt: at },
        false,
      ),
    ).toHaveLength(1);
    expect(
      R.keepProblems(
        { kind: 'waste', balanceId: 'b', quantity: 1, reason: 'breakage', occurredAt: at },
        false,
      ),
    ).toEqual([]);
    expect(
      R.keepProblems(
        {
          kind: 'count',
          balanceId: 'b',
          counted: 0,
          expected: 2,
          note: 'Saturday count',
          occurredAt: at,
        },
        false,
      ),
    ).toEqual([]);
    expect(
      R.keepProblems(
        { kind: 'count', balanceId: 'b', counted: 3, expected: 3, occurredAt: at },
        false,
      ),
    ).toHaveLength(1);
    expect(
      R.keepProblems(
        {
          kind: 'count',
          balanceId: 'b',
          counted: -1,
          expected: 3,
          note: 'ok then',
          occurredAt: at,
        },
        false,
      ),
    ).toHaveLength(1);
  });

  it('takes when it happened within the days back and not ahead of the clock', () => {
    const now = new Date('2026-10-10T10:00:00Z');
    expect(R.occurredAtOk(new Date('2026-10-10T10:04:00Z'), now, 7)).toBe(true);
    expect(R.occurredAtOk(new Date('2026-10-10T10:06:00Z'), now, 7)).toBe(false);
    expect(R.occurredAtOk(new Date('2026-10-03T10:00:00Z'), now, 7)).toBe(true);
    expect(R.occurredAtOk(new Date('2026-10-03T09:59:00Z'), now, 7)).toBe(false);
    expect(R.occurredAtOk(new Date('nonsense'), now, 7)).toBe(false);
  });
});

describe('transfers and who keeps (S10, S11)', () => {
  it('checks a transfer’s lines and its receipt', () => {
    expect(R.transferProblems([{ balanceId: 'a', quantity: 1 }])).toEqual([]);
    expect(R.transferProblems([])).toHaveLength(1);
    expect(
      R.transferProblems([
        { balanceId: 'a', quantity: 1 },
        { balanceId: 'a', quantity: 2 },
      ]),
    ).toHaveLength(1);
    expect(R.receiptOfTransfer([{ sent: 20 }, { sent: 5 }], [20, 5], null)).toEqual({
      lost: [0, 0],
    });
    expect(R.receiptOfTransfer([{ sent: 20 }], [19], 'One bag burst')).toEqual({ lost: [1] });
    expect(R.receiptOfTransfer([{ sent: 20 }], [19], '')).toHaveProperty('problem');
    expect(R.receiptOfTransfer([{ sent: 20 }], [21], 'x')).toHaveProperty('problem');
    expect(R.receiptOfTransfer([{ sent: 20 }, { sent: 1 }], [20], null)).toHaveProperty('problem');
  });

  it('lets owners keep every site, custodians where the business says, and corrections by its choice', () => {
    const custodian = { owner: false, userId: 'usr_c' };
    expect(R.keepsSite({ owner: true, userId: 'usr_o' }, 'assigned', [])).toBe(true);
    expect(R.keepsSite(custodian, 'any_site', [])).toBe(true);
    expect(R.keepsSite(custodian, 'assigned', ['usr_x'])).toBe(false);
    expect(R.keepsSite(custodian, 'assigned', ['usr_c'])).toBe(true);
    expect(R.mayCorrect({ owner: false }, 'custodians')).toBe(true);
    expect(R.mayCorrect({ owner: false }, 'owners')).toBe(false);
    expect(R.mayCorrect({ owner: true }, 'owners')).toBe(true);
  });
});
