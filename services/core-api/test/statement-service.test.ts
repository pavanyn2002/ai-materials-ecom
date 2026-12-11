// The customer's statement from the ledger to the wire, without a database (TF-UI-11): the service
// asks the owners only for what the customer's own holds name, and not at all when there is
// nothing to name; `GET /v1/me/statement` is each signed-in person's own and nobody else's; and
// where Payments is not configured, or fails with no logger to tell, the answer is the same 503.
import type { AuthzOptions, Principal } from '@platform/authz';
import { createApp, type ZodApp } from '@platform/http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createCustomerStatement,
  paymentsCustomerLedger,
  registerStatementRoutes,
  subjectKey,
  unavailableCustomerLedger,
  type CustomerLedger,
  type CustomerLedgerGateway,
  type HoldRef,
  type LedgerHold,
  type StatementSubject,
} from '../src/modules/statement';

const ME = 'usr_01M4T00000000000000000ME01';
const THEM = 'usr_01M4T00000000000000000TH01';
const T = (hours: number) => new Date(Date.UTC(2026, 9, 20, hours));

const hold = (over: Partial<LedgerHold> & Pick<LedgerHold, 'id'>): LedgerHold => ({
  customerRef: ME,
  purpose: 'order',
  purposeRef: 'ord_1',
  amountPaise: 10_000n,
  contributionPaise: 0n,
  status: 'held',
  custody: 'pa',
  heldAt: T(1),
  createdAt: T(0),
  ...over,
});

const ORDER: StatementSubject = {
  kind: 'order',
  orderId: 'ord_1',
  checkoutId: 'chk_1',
  projectId: null,
  serviceCode: null,
};

const ledgerOf = (ledger: Partial<CustomerLedger>): CustomerLedgerGateway => ({
  statement: vi.fn(async () => ({
    heldPaise: 0n,
    refundingPaise: 0n,
    holds: [],
    refunds: [],
    truncated: false,
    ...ledger,
  })),
});

describe('the statement service', () => {
  it('asks the owners once for what the customer’s own holds name, and labels each line', async () => {
    const ledger = ledgerOf({
      heldPaise: 19_000n,
      refundingPaise: 1_000n,
      truncated: true,
      holds: [
        hold({ id: 'hld_1' }),
        hold({ id: 'hld_2', amountPaise: 9_000n, heldAt: T(2) }),
        hold({ id: 'hld_3', customerRef: THEM, purposeRef: 'ord_theirs' }),
        hold({ id: 'hld_4', purpose: 'payment_link', purposeRef: 'lnk_1', heldAt: T(3) }),
      ],
      refunds: [
        {
          id: 'rfd_1',
          kind: 'hold',
          holdId: 'hld_1',
          customerRef: ME,
          amountPaise: 1_000n,
          status: 'requested',
          createdAt: T(4),
          completedAt: null,
        },
      ],
    });
    const subjects = vi.fn(async (_customerId: string, _refs: readonly HoldRef[]) =>
      Promise.resolve(new Map([[subjectKey('order', 'ord_1'), ORDER]])),
    );

    const statement = await createCustomerStatement({ ledger, subjects }).of(ME, 'req-1');

    expect(ledger.statement).toHaveBeenCalledWith(ME, 'req-1');
    expect(subjects).toHaveBeenCalledTimes(1);
    expect(subjects).toHaveBeenCalledWith(ME, [{ purpose: 'order', purposeRef: 'ord_1' }]);
    expect(statement).toMatchObject({
      heldPaise: 19_000n,
      refundingPaise: 1_000n,
      truncated: true,
    });
    expect(statement.lines.map((l) => [l.id, l.kind, l.subject.kind])).toEqual([
      ['rfd_1', 'refund', 'order'],
      ['hld_4', 'payment', 'other'],
      ['hld_2', 'payment', 'order'],
      ['hld_1', 'payment', 'order'],
    ]);
  });

  it('asks nobody when the customer has no hold to name', async () => {
    const subjects = vi.fn(async () => new Map<string, StatementSubject>());
    const links = ledgerOf({
      holds: [hold({ id: 'hld_1', purpose: 'payment_link', purposeRef: 'lnk_1' })],
    });

    const statement = await createCustomerStatement({ ledger: links, subjects }).of(ME);

    expect(subjects).not.toHaveBeenCalled();
    expect(statement.lines).toEqual([
      expect.objectContaining({
        id: 'hld_1',
        subject: { kind: 'other', purpose: 'payment_link' },
      }),
    ]);
    expect(await createCustomerStatement({ ledger: ledgerOf({}), subjects }).of(ME)).toEqual({
      truncated: false,
      heldPaise: 0n,
      refundingPaise: 0n,
      lines: [],
    });
  });
});

describe('the ledger where Payments cannot answer', () => {
  it('is a 503 where Payments is not configured', async () => {
    await expect(unavailableCustomerLedger().statement(ME)).rejects.toMatchObject({
      code: 'PAYMENTS_UNAVAILABLE',
      status: 503,
    });
  });

  it('is the same 503 with no logger, whatever was thrown', async () => {
    const refusing = paymentsCustomerLedger({
      GET: async () => ({ response: { status: 500 } }),
    } as never);
    const throwing = paymentsCustomerLedger(
      {
        GET: async () => {
          throw 'socket closed';
        },
      } as never,
      false,
    );
    await expect(refusing.statement(ME, 'req-1')).rejects.toMatchObject({ status: 503 });
    await expect(throwing.statement(ME)).rejects.toMatchObject({ code: 'PAYMENTS_UNAVAILABLE' });
  });

  it('logs a thrown value that is not an error by its type', async () => {
    const logger = { warn: vi.fn() };
    const throwing = paymentsCustomerLedger(
      {
        GET: async () => {
          throw 'socket closed';
        },
      } as never,
      logger as never,
    );
    await expect(throwing.statement(ME, 'req-2')).rejects.toMatchObject({ status: 503 });
    expect(logger.warn).toHaveBeenCalledWith(
      { errorClass: 'string', requestId: 'req-2' },
      'customer statement failed',
    );
  });
});

describe('GET /v1/me/statement', () => {
  const customer: Principal = {
    kind: 'user',
    userId: ME,
    sessionId: 'ses_1',
    memberships: [],
    permissions: [],
  };
  const staff: Principal = {
    kind: 'staff',
    userId: 'usr_staff',
    sessionId: 'ses_2',
    roles: ['finance'],
    permissions: [],
  };
  const auth: AuthzOptions = {
    authenticate: async (token) =>
      token === 'customer-token' ? customer : token === 'staff-token' ? staff : null,
  };
  const ledger = ledgerOf({
    heldPaise: 10_000n,
    refundingPaise: 0n,
    holds: [hold({ id: 'hld_1', amountPaise: 11_000n, contributionPaise: 1_000n })],
  });
  const subjects = vi.fn(async () => new Map([[subjectKey('order', 'ord_1'), ORDER]]));
  let app: ZodApp;

  beforeAll(async () => {
    app = await createApp({ service: 'core-api', title: 'Statement', logger: false, auth }, (api) =>
      registerStatementRoutes(api, createCustomerStatement({ ledger, subjects })),
    );
    await app.ready();
  });
  afterAll(() => app.close());

  const get = (token?: string) =>
    app.inject({
      method: 'GET',
      url: '/v1/me/statement',
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });

  it('gives the signed-in customer their own statement, money as paise on the wire', async () => {
    const res = await get('customer-token');

    expect(res.statusCode).toBe(200);
    expect(ledger.statement).toHaveBeenLastCalledWith(ME, expect.any(String));
    expect(res.json()).toEqual({
      held: { amountPaise: '10000', currency: 'INR' },
      refunding: { amountPaise: '0', currency: 'INR' },
      truncated: false,
      lines: [
        {
          id: 'hld_1',
          kind: 'payment',
          at: T(1).toISOString(),
          amount: { amountPaise: '10000', currency: 'INR' },
          status: 'held',
          custody: 'pa',
          refundKind: null,
          holdId: 'hld_1',
          subject: ORDER,
        },
      ],
    });
  });

  it('is for signed-in customers only: nobody without a session, and never staff', async () => {
    const calls = vi.mocked(ledger.statement).mock.calls.length;
    expect((await get()).statusCode).toBe(401);
    expect((await get('staff-token')).statusCode).toBe(403);
    expect(vi.mocked(ledger.statement).mock.calls.length).toBe(calls);
  });
});
