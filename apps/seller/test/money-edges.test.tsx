// Money edges in Seller Hub as the server renders them (docs/design/money-edges.md §6; FG-12): an
// order's payout lists the accepted goods paid out in parts while the rest waited, each transfer
// with its UTR, and a recovery set off against the next payouts; the payouts page lists the
// month's set-offs with their total and each payout's UTR. The session and core-api are faked.
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PayoutView } from '../src/lib/payout';
import type { StatementView } from '../src/lib/statement';

const fake = vi.hoisted(() => ({
  requireSeller: vi.fn(),
  get: vi.fn(),
  sellerOrders: vi.fn(),
  hubSettings: vi.fn(),
  projectOrders: vi.fn(),
  edition: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../src/lib/config', () => ({ env: () => ({ CORE_API_URL: 'http://core' }) }));
vi.mock('../src/lib/session', () => ({
  requireSeller: fake.requireSeller,
  coreApi: () => ({ GET: fake.get }),
}));
vi.mock('../src/lib/api', () => ({
  sellerOrders: fake.sellerOrders,
  hubSettings: fake.hubSettings,
  projectOrders: fake.projectOrders,
  edition: fake.edition,
}));

const { PayoutStatus } = await import('../src/components/payout-status');
const { default: PayoutsPage } = await import('../src/app/(hub)/payouts/page');

const ORG = 'org_0123456789ABCDEFGHJKMNPQRS';
const owner = { token: 't', org: { id: ORG, name: 'Kaveri', role: 'owner' }, isOwner: true };
const inr = (amountPaise: string) => ({ amountPaise, currency: 'INR' as const });

beforeEach(() => {
  for (const fn of Object.values(fake)) fn.mockReset();
  fake.requireSeller.mockResolvedValue(owner);
  fake.sellerOrders.mockResolvedValue([]);
  fake.hubSettings.mockResolvedValue({ releaseDays: 7 });
  fake.projectOrders.mockResolvedValue([]);
  fake.edition.mockResolvedValue({ parts: { 'link.projectMaterials': true } });
});

const view = (over: Partial<PayoutView> = {}) =>
  ({
    orderId: 'mto_1',
    state: 'disputed',
    releaseAt: null,
    reasons: [],
    reasonsShown: false,
    disputedLines: [{ lineNo: 1, held: 0, short: 2, damaged: 0, rejected: 0 }],
    partReleases: [
      {
        seq: 1,
        status: 'released',
        releasedPaise: '980000',
        releasedAt: '2026-11-20T05:00:00.000Z',
        lines: [{ lineNo: 1, quantity: 98 }],
      },
    ],
    payouts: [
      {
        id: 'pay_1',
        status: 'paid',
        waiting: false,
        amountPaise: '950000',
        createdAt: '2026-11-20T05:00:00.000Z',
        sentAt: null,
        paidAt: '2026-11-21T05:00:00.000Z',
        bankRef: 'pout_1',
        utr: 'HDFC0000123456',
      },
    ],
    recoveries: [
      {
        id: 'prc_1',
        returnId: 'ret_1',
        amountPaise: '20000',
        status: 'open',
        reference: null,
        openedAt: '2026-11-22T05:00:00.000Z',
        decidedAt: null,
        setOffId: 'sof_1',
      },
    ],
    balance: null,
    supplierCredit: null,
    ...over,
  }) as PayoutView;

describe('an order’s payout (FG-12 M1 to M3)', () => {
  it('lists the part paid out while the shortage waits, the UTR and the set-off', () => {
    const html = renderToStaticMarkup(
      <PayoutStatus view={view()} lines={[{ lineNo: 1, description: 'Grey tiles' }]} />,
    );
    expect(html).toContain('Grey tiles: 2 short');
    expect(html).toContain('aria-label="Accepted goods paid out"');
    expect(html).toMatch(/Part 1: ₹9,800(\.00)? released for 98 × Grey tiles on /);
    expect(html).toContain('· bank reference pout_1 · UTR HDFC0000123456');
    expect(html).toContain('it comes off your next payouts and shows on your statement');
  });

  it('shows no parts list for an order released whole', () => {
    const html = renderToStaticMarkup(
      <PayoutStatus view={view({ partReleases: [] })} lines={[]} />,
    );
    expect(html).not.toContain('Accepted goods paid out');
  });
});

const statement = (over: Partial<StatementView> = {}): StatementView => ({
  month: '2026-11',
  releases: [],
  payouts: [
    {
      id: 'payout-1',
      holdId: 'hold-1',
      amount: inr('106560'),
      status: 'settled',
      transferRef: 'pout_1',
      utr: 'HDFC0000123456',
      createdAt: '2026-11-09T20:00:00.000Z',
      settledAt: '2026-11-10T04:30:00.000Z',
    },
  ],
  setOffs: [
    {
      setOffId: 'sof_1',
      holdId: 'hold-0',
      recoveredFromHoldId: 'hold-1',
      reason: 'Return refunded after payout',
      amount: inr('20000'),
      recoveredAt: '2026-11-09T20:00:00.000Z',
    },
  ],
  totals: {
    gross: inr('0'),
    commission: inr('0'),
    commissionGst: inr('0'),
    tds: inr('0'),
    tcs: inr('0'),
    net: inr('0'),
    platformFee: inr('0'),
    paidOut: inr('106560'),
    inTransit: inr('0'),
    failed: inr('0'),
    setOff: inr('20000'),
  },
  ...over,
});

const render = async () =>
  renderToStaticMarkup(
    (await PayoutsPage({ searchParams: Promise.resolve({ month: '2026-11' }) })) as ReactElement,
  );

describe('the payouts page (FG-12 M2, M3)', () => {
  it('lists the month’s set-offs with their total, and each payout’s UTR', async () => {
    fake.get.mockResolvedValue({ data: statement() });
    const html = await render();
    expect(html).toContain('Taken from your payouts for refunds after payment');
    expect(html).toMatch(/₹200(\.00)? on .+: Return refunded after payout/);
    expect(html).toMatch(/₹200(\.00)? in all this month/);
    expect(html).toContain('· bank reference pout_1');
    expect(html).toContain('· UTR HDFC0000123456');
  });

  it('shows no set-off panel in a month without one, nor a UTR the bank did not report', async () => {
    const s = statement();
    fake.get.mockResolvedValue({
      data: statement({
        setOffs: [],
        totals: { ...s.totals, setOff: inr('0') },
        payouts: s.payouts.map((p) => ({ ...p, utr: null })),
      }),
    });
    const html = await render();
    expect(html).not.toContain('Taken from your payouts');
    expect(html).not.toContain('UTR');
  });
});
