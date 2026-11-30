// Workers' wage payouts (wage-payouts.md W2, W3; FN TP-04): the details sealed and answered masked,
// never audited; one payout a wage line however often asked; the mock's failure; another
// business's beneficiary refused; who may.
import { eq } from 'drizzle-orm';
import fc from 'fast-check';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditLog, wageBeneficiaries, wagePayouts } from '../src/db/schema';
import { maskDetails } from '../src/wage-payouts/rules';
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

const ORG = 'org_01M4T0000000000000000000A1';
const OTHER = 'org_01M4T0000000000000000000A2';
const WORKER = 'lpf_01M4T0000000000000000000W1';
const RUN = 'lwr_01M4T0000000000000000000R1';
const line = (n: number) => `lwl_01M4T00000000000000000000${n}`;

const register = (details: Record<string, string>, payerRef = ORG, who = 'svc-wages') =>
  h.client(who).POST('/v1/wage-beneficiaries', {
    body: { payerRef, workerRef: WORKER, details } as never,
  });
const pay = (
  lines: { lineRef: string; beneficiaryId: string; amountPaise: string }[],
  payerRef = ORG,
) => h.client('svc-wages').POST('/v1/wage-payouts', { body: { payerRef, runRef: RUN, lines } });

describe('a worker’s payout details (W2)', () => {
  it('are sealed, answered masked, and never in the audit', async () => {
    const res = await register({
      method: 'bank',
      accountNumber: '123456789012',
      ifsc: 'hdfc0001234',
      holderName: 'Ravi Kumar',
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    expect(res.data).toMatchObject({ method: 'bank', masked: '••••9012', ifsc: 'HDFC0001234' });
    const [row] = await h.service.db.select().from(wageBeneficiaries);
    expect(row?.detailsEnc).not.toContain('123456789012');
    const audits = JSON.stringify(await h.service.db.select().from(auditLog));
    expect(audits).not.toContain('123456789012');
    expect(audits).not.toContain('Ravi');

    const upi = await register({ method: 'upi', vpa: 'ravi.kumar@okaxis' });
    expect(upi.data?.masked).toBe('ra••••@okaxis');
    const rows = await h.service.db.select().from(wageBeneficiaries);
    expect(rows.filter((r) => r.status === 'active')).toHaveLength(1);
  });

  it('refuse a malformed account, and anyone but the service', async () => {
    expect(
      (
        await register({
          method: 'bank',
          accountNumber: '12',
          ifsc: 'HDFC0001234',
          holderName: 'Ravi',
        })
      ).response.status,
    ).toBe(400);
    expect((await register({ method: 'upi', vpa: 'not a vpa' })).response.status).toBe(400);
    expect(
      (await register({ method: 'upi', vpa: 'ravi@okaxis' }, ORG, 'finance-1')).response.status,
    ).toBe(403);
  });

  it('never show more than four characters of an account number', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^\d{9,18}$/), (accountNumber) => {
        const masked = maskDetails({
          method: 'bank',
          accountNumber,
          ifsc: 'HDFC0001234',
          holderName: 'A B',
        });
        expect(masked.replace(/\D/g, '')).toBe(accountNumber.slice(-4));
      }),
    );
  });
});

describe('paying a wage run (W3)', () => {
  it('pays each line once, however often asked, and records a failed account', async () => {
    const good = (await register({ method: 'upi', vpa: 'ravi@okaxis' })).data!.id;
    const bad = (
      await h.client('svc-wages').POST('/v1/wage-beneficiaries', {
        body: {
          payerRef: ORG,
          workerRef: 'lpf_01M4T0000000000000000000W2',
          details: {
            method: 'bank',
            accountNumber: '111122220000',
            ifsc: 'SBIN0000001',
            holderName: 'Sita',
          },
        },
      })
    ).data!.id;
    const lines = [
      { lineRef: line(1), beneficiaryId: good, amountPaise: '250000' },
      { lineRef: line(2), beneficiaryId: bad, amountPaise: '180000' },
    ];
    const first = await pay(lines);
    expect(first.response.status, JSON.stringify(first.error)).toBe(200);
    expect(first.data?.payouts.map((p) => [p.lineRef, p.status, p.failureCode])).toEqual([
      [line(1), 'paid', null],
      [line(2), 'failed', 'ACCOUNT_INVALID'],
    ]);
    const again = await pay(lines);
    expect(again.data?.payouts.map((p) => p.id)).toEqual(first.data?.payouts.map((p) => p.id));
    expect(await h.service.db.select().from(wagePayouts)).toHaveLength(2);
    // Another amount for a line paid already is refused.
    expect((await pay([{ ...lines[0]!, amountPaise: '1' }])).response.status).toBe(409);

    const read = await h.client('svc-wages').GET('/v1/wage-payouts', {
      params: { query: { payerRef: ORG, runRef: RUN } },
    });
    expect(read.data?.payouts).toHaveLength(2);
    const [row] = await h.service.db
      .select()
      .from(wagePayouts)
      .where(eq(wagePayouts.lineRef, line(1)));
    expect(row?.amountPaise).toBe(250000n);
  });

  it('refuses another business’s beneficiary before paying anything', async () => {
    const theirs = (await register({ method: 'upi', vpa: 'ravi@okaxis' }, OTHER)).data!.id;
    const res = await pay([{ lineRef: line(3), beneficiaryId: theirs, amountPaise: '1000' }]);
    expect(res.response.status).toBe(422);
    expect(await h.service.db.select().from(wagePayouts)).toHaveLength(0);
  });
});
