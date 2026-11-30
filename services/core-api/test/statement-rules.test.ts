// The customer's statement as lines (TF-UI-11): a payment per hold money reached and a refund per
// refund made or on its way, newest first; only the customer's own rows; the customer's own money
// (a promotion's contribution is not theirs); a refund named by its hold, a void one included. And
// the Payments adapter: what it reads, and a failure logged without the customer, answered 503.
import { describe, expect, it, vi } from 'vitest';
import {
  paymentsCustomerLedger,
  refsToName,
  statementLines,
  subjectKey,
  type LedgerHold,
  type LedgerRefund,
  type StatementSubject,
} from '../src/modules/statement';

const ME = 'usr_01M4T00000000000000000ME01';
const THEM = 'usr_01M4T00000000000000000TH01';
const T = (hours: number) => new Date(Date.UTC(2026, 9, 20, hours));

const hold = (over: Partial<LedgerHold> & Pick<LedgerHold, 'id'>): LedgerHold => ({
  customerRef: ME,
  purpose: 'milestone',
  purposeRef: 'pms_1',
  amountPaise: 10_000n,
  contributionPaise: 0n,
  status: 'held',
  custody: 'pa',
  heldAt: T(1),
  createdAt: T(0),
  ...over,
});

const refund = (over: Partial<LedgerRefund> & Pick<LedgerRefund, 'id'>): LedgerRefund => ({
  kind: 'hold',
  holdId: 'hld_1',
  customerRef: ME,
  amountPaise: 1_000n,
  status: 'completed',
  createdAt: T(5),
  completedAt: T(6),
  ...over,
});

const MILESTONE: StatementSubject = {
  kind: 'milestone',
  projectId: 'prj_1',
  serviceCode: 'kitchen',
  milestone: 'Handover',
};
const subjects = new Map([[subjectKey('milestone', 'pms_1'), MILESTONE]]);

describe('the statement’s lines (TF-UI-11)', () => {
  it('asks only for the customer’s own subjects, once each, payment links aside', () => {
    expect(
      refsToName(ME, [
        hold({ id: 'hld_1' }),
        hold({ id: 'hld_2' }),
        hold({ id: 'hld_3', customerRef: THEM, purposeRef: 'pms_9' }),
        hold({ id: 'hld_4', purpose: 'payment_link', purposeRef: 'INV-1' }),
        hold({ id: 'hld_5', purpose: 'quick_job', purposeRef: 'qjb_1' }),
      ]),
    ).toEqual([
      { purpose: 'milestone', purposeRef: 'pms_1' },
      { purpose: 'quick_job', purposeRef: 'qjb_1' },
    ]);
  });

  it('lists payments and refunds newest first, each with what it paid for', () => {
    const lines = statementLines(
      ME,
      {
        holds: [
          hold({ id: 'hld_1', heldAt: T(1) }),
          // Not held yet: when it was made stands in.
          hold({ id: 'hld_2', heldAt: null, createdAt: T(3), status: 'released' }),
        ],
        refunds: [
          refund({ id: 'rfd_1', completedAt: T(6) }),
          // On its way: when it was asked for.
          refund({ id: 'rfd_2', status: 'requested', createdAt: T(4), completedAt: null }),
        ],
      },
      subjects,
    );
    expect(lines.map((l) => [l.id, l.kind, l.at.toISOString()])).toEqual([
      ['rfd_1', 'refund', T(6).toISOString()],
      ['rfd_2', 'refund', T(4).toISOString()],
      ['hld_2', 'payment', T(3).toISOString()],
      ['hld_1', 'payment', T(1).toISOString()],
    ]);
    expect(lines[0]).toMatchObject({
      amountPaise: 1_000n,
      status: 'completed',
      custody: 'pa',
      refundKind: 'hold',
      holdId: 'hld_1',
      subject: MILESTONE,
    });
    expect(lines[3]).toMatchObject({ refundKind: null, subject: MILESTONE, status: 'held' });
  });

  it('shows only the customer’s own rows, and only money that moved', () => {
    const lines = statementLines(
      ME,
      {
        holds: [
          hold({ id: 'hld_1' }),
          hold({ id: 'hld_them', customerRef: THEM }),
          hold({ id: 'hld_unpaid', status: 'requested' }),
          hold({ id: 'hld_void', status: 'void' }),
        ],
        refunds: [
          refund({ id: 'rfd_them', customerRef: THEM }),
          refund({ id: 'rfd_failed', status: 'failed' }),
          refund({ id: 'rfd_rejected', status: 'rejected' }),
          // A refund of a hold that is someone else's names nothing of theirs.
          refund({ id: 'rfd_1', holdId: 'hld_them' }),
        ],
      },
      subjects,
    );
    expect(lines.map((l) => l.id)).toEqual(['rfd_1', 'hld_1']);
    expect(lines[0]).toMatchObject({ custody: null, subject: { kind: 'other', purpose: null } });
  });

  it('counts the customer’s own money, not a promotion’s contribution', () => {
    const promoted = hold({ id: 'hld_1', amountPaise: 11_800n, contributionPaise: 1_800n });
    const [line] = statementLines(ME, { holds: [promoted], refunds: [] }, subjects);
    expect(line?.amountPaise).toBe(10_000n);
    // Nothing of the customer's in it: no line.
    expect(
      statementLines(
        ME,
        { holds: [hold({ id: 'hld_2', amountPaise: 500n, contributionPaise: 500n })], refunds: [] },
        subjects,
      ),
    ).toEqual([]);
  });

  it('names a late payment’s refund by its void hold, which has no line of its own', () => {
    const lines = statementLines(
      ME,
      {
        holds: [hold({ id: 'hld_void', status: 'void', custody: 'escrow_bank' })],
        refunds: [refund({ id: 'rfd_late', kind: 'excess_payment', holdId: 'hld_void' })],
      },
      subjects,
    );
    expect(lines.map((l) => l.id)).toEqual(['rfd_late']);
    expect(lines[0]).toMatchObject({
      refundKind: 'excess_payment',
      custody: 'escrow_bank',
      subject: MILESTONE,
    });
  });

  it('names a hold whose subject was not found by its purpose alone', () => {
    const [line] = statementLines(
      ME,
      {
        holds: [hold({ id: 'hld_1', purpose: 'payment_link', purposeRef: 'INV-7' })],
        refunds: [],
      },
      subjects,
    );
    expect(line?.subject).toEqual({ kind: 'other', purpose: 'payment_link' });
  });

  it('orders lines at the same instant by their reference, so the order is stable', () => {
    const lines = statementLines(
      ME,
      { holds: [hold({ id: 'hld_a' }), hold({ id: 'hld_b' }), hold({ id: 'hld_a' })], refunds: [] },
      subjects,
    );
    expect(lines.map((l) => l.id)).toEqual(['hld_b', 'hld_a', 'hld_a']);
  });
});

describe('Payments’ customer statement over HTTP (TF-UI-11)', () => {
  const WIRE_HOLD = {
    id: 'hld_1',
    customerRef: ME,
    purpose: 'milestone',
    purposeRef: 'pms_1',
    amount: { amountPaise: '11800', currency: 'INR' },
    contribution: { amountPaise: '1800', currency: 'INR' },
    status: 'held',
    custody: 'pa',
    heldAt: T(1).toISOString(),
    createdAt: T(0).toISOString(),
  };
  const WIRE_REFUND = {
    id: 'rfd_1',
    kind: 'hold',
    holdId: 'hld_1',
    customerRef: ME,
    amount: { amountPaise: '1000', currency: 'INR' },
    status: 'requested',
    createdAt: T(2).toISOString(),
    completedAt: null,
  };
  const client = (answer: () => Promise<unknown>) => ({ GET: vi.fn(answer) }) as never;
  const logger = () => ({ warn: vi.fn() });

  it('reads the statement, amounts as paise and dates as dates', async () => {
    const ledger = paymentsCustomerLedger(
      client(async () => ({
        data: {
          customerRef: ME,
          heldPaise: '10000',
          refundingPaise: '1000',
          holds: [WIRE_HOLD],
          refunds: [WIRE_REFUND],
          truncated: true,
        },
        response: { status: 200 },
      })),
    );
    const read = await ledger.statement(ME);
    expect(read).toMatchObject({ heldPaise: 10_000n, refundingPaise: 1_000n, truncated: true });
    expect(read.holds[0]).toMatchObject({
      amountPaise: 11_800n,
      contributionPaise: 1_800n,
      heldAt: T(1),
      createdAt: T(0),
    });
    expect(read.refunds[0]).toMatchObject({ amountPaise: 1_000n, completedAt: null });
  });

  it('logs what failed and the request, never the customer, and answers 503', async () => {
    const refused = logger();
    const down = paymentsCustomerLedger(
      client(async () => ({ error: { error: { code: 'FORBIDDEN' } }, response: { status: 403 } })),
      refused as never,
    );
    await expect(down.statement(ME, 'req-1')).rejects.toMatchObject({
      code: 'PAYMENTS_UNAVAILABLE',
      status: 503,
    });
    expect(refused.warn).toHaveBeenCalledWith(
      { status: 403, requestId: 'req-1' },
      'customer statement failed',
    );
    const unreachable = logger();
    const offline = paymentsCustomerLedger(
      client(async () => {
        throw new TypeError('fetch failed');
      }),
      unreachable as never,
    );
    await expect(offline.statement(ME)).rejects.toMatchObject({ code: 'PAYMENTS_UNAVAILABLE' });
    expect(unreachable.warn).toHaveBeenCalledWith(
      { errorClass: 'TypeError' },
      'customer statement failed',
    );
    const logged = JSON.stringify([refused.warn.mock.calls, unreachable.warn.mock.calls]);
    expect(logged).not.toContain(ME);
  });
});
