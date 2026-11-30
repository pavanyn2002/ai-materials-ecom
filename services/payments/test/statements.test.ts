// A payee's statement and its links (docs/design/pro-app.md §4): the month's releases carry the
// breakdown they were released with and sum to the totals, payouts follow, months are IST, and
// the link list is the payee's own.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { istMonthRange } from '../src/releases/statement';
import { activePayee, fundedHold, releaseHold, VENDOR, VENDOR_9_5, WORKED } from './fixtures';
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

const statement = (month: string, token = 'svc-core-api', partyRef = VENDOR) =>
  h.client(token).GET('/v1/parties/{partyRef}/statement', {
    params: { path: { partyRef }, query: { month } },
  });

const released = async () => {
  const { hold } = await fundedHold(h, 11_800_000n);
  const res = await releaseHold(h, 'svc-projects', hold.id, WORKED);
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return hold.id;
};

describe("a payee's statement", () => {
  it('lists the month’s releases with their deductions and the payouts, adding up', async () => {
    await activePayee(h);
    const holdId = await released();
    const october = await statement('2026-10');
    expect(october.response.status, JSON.stringify(october.error)).toBe(200);
    const s = october.data!;
    expect(s.releases).toHaveLength(1);
    // The worked example (payments-ledger.md §5): ₹1,18,000 gross, ₹1,05,600 to the vendor.
    expect(s.releases[0]).toMatchObject({
      holdId,
      purpose: 'order',
      gross: { amountPaise: '11800000' },
      commission: { amountPaise: '1000000' },
      commissionGst: { amountPaise: '180000' },
      tds: { amountPaise: '10000' },
      tcs: { amountPaise: '50000' },
      net: { amountPaise: '10560000' },
    });
    expect(s.payouts).toHaveLength(1);
    expect(s.payouts[0]).toMatchObject({ holdId, amount: { amountPaise: '10560000' } });
    const t = s.totals;
    expect(t.net.amountPaise).toBe('10560000');
    expect(
      BigInt(t.gross.amountPaise) -
        BigInt(t.commission.amountPaise) -
        BigInt(t.commissionGst.amountPaise) -
        BigInt(t.tds.amountPaise) -
        BigInt(t.tcs.amountPaise),
    ).toBe(BigInt(t.net.amountPaise));
    expect(
      BigInt(t.paidOut.amountPaise) +
        BigInt(t.inTransit.amountPaise) +
        BigInt(t.failed.amountPaise),
    ).toBe(10_560_000n);

    // The payee's invoices: the commission invoiced to it (supplies in its name when registered).
    const invoices = await h.client('svc-core-api').GET('/v1/invoices', {
      params: { query: { payeeRef: VENDOR } },
    });
    expect(invoices.data?.invoices.map((i) => [i.kind, i.holdId])).toEqual([
      ['commission', holdId],
    ]);
    const others = await h.client('svc-core-api').GET('/v1/invoices', {
      params: { query: { payeeRef: VENDOR_9_5 } },
    });
    expect(others.data?.invoices).toEqual([]);

    // Another month, another payee: nothing.
    expect((await statement('2026-11')).data?.releases).toEqual([]);
    expect((await statement('2026-10', 'svc-core-api', VENDOR_9_5)).data?.releases).toEqual([]);
  });

  it('reads months in India time and refuses callers without the permission', () => {
    expect(istMonthRange('2026-10')).toEqual({
      from: new Date('2026-09-30T18:30:00.000Z'),
      until: new Date('2026-10-31T18:30:00.000Z'),
    });
    expect(istMonthRange('2026-12').until).toEqual(new Date('2026-12-31T18:30:00.000Z'));
    expect(() => istMonthRange('2026-13')).toThrow('YYYY-MM');
  });

  it('is for finance and services with payments:payee:read', async () => {
    expect((await statement('2026-10', 'support')).response.status).toBe(403);
    expect((await statement('2026-10', 'finance-1')).response.status).toBe(200);
  });
});

describe("a payee's payment links", () => {
  it('lists its own links, newest first', async () => {
    await activePayee(h);
    await activePayee(h, VENDOR_9_5, 'unregistered');
    const create = (payeeRef: string, purposeRef: string) =>
      h.client('svc-core-api').POST('/v1/payment-links', {
        body: { payeeRef, amountPaise: '500000', purposeRef, description: 'Off-platform job' },
      });
    expect((await create(VENDOR, 'job-1')).response.status).toBe(201);
    h.clock.advance(60_000);
    expect((await create(VENDOR, 'job-2')).response.status).toBe(201);
    expect((await create(VENDOR_9_5, 'job-3')).response.status).toBe(201);
    const list = await h.client('svc-core-api').GET('/v1/payment-links', {
      params: { query: { payeeRef: VENDOR } },
    });
    expect(list.data?.links.map((l) => l.purposeRef)).toEqual(['job-2', 'job-1']);
    const refused = await h.client('support').GET('/v1/payment-links', {
      params: { query: { payeeRef: VENDOR } },
    });
    expect(refused.response.status).toBe(403);
  });
});
