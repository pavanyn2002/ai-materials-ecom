// Bank escrow for large projects (docs/design/bank-escrow.md EB1–EB5, R2-66): a project's account
// at the escrow bank, each milestone's deposit, the bank's hold before the books hold, releases
// that pay the vendor and {Brand}'s share out of escrow, refunds back from the bank, and the
// statement import reconciling to zero breaks. The property at the end runs the same milestone
// lifecycles on both paths, the aggregator's hold and bank escrow.
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import fc from 'fast-check';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  escrowDeposits,
  escrowPlatformShares,
  holds,
  payouts,
  reconciliationBreaks,
  refunds,
} from '../src/db/schema';
import { createEscrowStatements } from '../src/escrow/statements';
import { runJobsOnce } from '../src/jobs';
import { trialBalance } from '../src/ledger/journal';
import { activePayee, balance, eventTypes, releaseHold, VENDOR, WORKED } from './fixtures';
import { CUSTOMER, startHarness, type Harness } from './harness';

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

const PROJECT = 'prj_01M4T0000000000000000PRJ01';
const OTHER_VENDOR = 'org_01M4T0000000000000000VEND9';
const DAY = 24 * 60 * 60_000;
let milestones = 0;

async function openEscrow(
  amountPaise = WORKED_TOTAL,
  options: { projectRef?: string; vendorRef?: string } = {},
) {
  milestones += 1;
  return h.client('svc-commerce').POST('/v1/payment-intents', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: {
      customerRef: CUSTOMER,
      purpose: 'milestone',
      purposeRef: `pms_escrow_${milestones}`,
      amountPaise: amountPaise.toString(),
      method: 'bank_escrow',
      escrow: {
        projectRef: (options.projectRef ?? PROJECT) as `prj_${string}`,
        vendorRef: (options.vendorRef ?? VENDOR) as `org_${string}`,
      },
    },
  });
}

async function opened(amountPaise = WORKED_TOTAL) {
  const res = await openEscrow(amountPaise);
  if (!res.data) throw new Error(`escrow intent failed: ${JSON.stringify(res.error)}`);
  return res.data;
}

const WORKED_TOTAL = 11_800_000n;

/** The customer's money reaches the deposit, and the bank tells Payments. */
const deposit = (providerDepositRef: string, amountPaise: bigint) =>
  h.escrowWebhook(h.escrowBank.credit(providerDepositRef, amountPaise, h.clock.now()));

/** The bank pays out everything it was instructed to (releases and refunds), and says so. */
async function bankPaysOut() {
  for (const [ref] of h.escrowBank.open()) {
    const sent = await h.escrowWebhook(h.escrowBank.settle(ref, h.clock.now()));
    expect(sent.outcome).toBe('processed');
  }
}

async function funded(amountPaise = WORKED_TOTAL) {
  const { intent, hold } = await opened(amountPaise);
  const sent = await deposit(intent.providerOrderRef, amountPaise);
  expect(sent.outcome).toBe('processed');
  return { intent, hold };
}

const holdRow = async (id: string) =>
  (await h.service.db.select().from(holds).where(eq(holds.id, id)))[0]!;

describe('a project account and a deposit per milestone (EB1, EB2)', () => {
  it('opens the project account once, and each milestone its own deposit', async () => {
    const first = await opened();
    expect(first.intent.methodRequested).toBe('bank_escrow');
    expect(first.intent.checkout).toMatchObject({
      kind: 'bank_escrow',
      bankName: 'Mock Escrow Bank',
      ifsc: 'MESC0000001',
      reference: expect.stringMatching(/^ESC\d{10}$/),
      amountPaise: WORKED_TOTAL.toString(),
    });
    expect(first.hold).toMatchObject({ status: 'requested', custody: 'escrow_bank' });
    // A deposit stays open as long as a bank transfer's account: 72 hours.
    expect(Date.parse(first.intent.expiresAt) - h.clock.now().getTime()).toBe(72 * 3_600_000);
    const second = await opened(5_000_000n);
    expect(second.intent.providerOrderRef).not.toBe(first.intent.providerOrderRef);
    expect(h.escrowBank.accounts.size).toBe(1);
    const accounts = await h.client('finance-1').GET('/v1/escrow/accounts');
    expect(accounts.data).toMatchObject({
      configured: true,
      accounts: [{ projectRef: PROJECT, vendorRef: VENDOR, deposited: { amountPaise: '0' } }],
    });
  });

  it('refuses another vendor on the project, a purpose other than a milestone, and no project', async () => {
    await opened();
    expect((await openEscrow(1_000n, { vendorRef: OTHER_VENDOR })).error?.error.code).toBe(
      'ESCROW_ACCOUNT_MISMATCH',
    );
    const noProject = await h.client('svc-commerce').POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        customerRef: CUSTOMER,
        purpose: 'order',
        purposeRef: 'ord_escrow',
        amountPaise: '1000',
        method: 'bank_escrow',
      },
    });
    expect(noProject.error?.error.code).toBe('ESCROW_INVALID');
  });

  it('answers 503 when the bank cannot open the deposit, creating nothing', async () => {
    h.escrowBank.failNext('openDeposit');
    const res = await openEscrow();
    expect(res.response.status).toBe(503);
    expect(await h.service.db.select().from(holds)).toHaveLength(0);
  });
});

describe('the credit funds the hold once the bank holds it (EB2, EB3)', () => {
  it('posts F1 on funds_at_escrow_bank and holds the milestone, once', async () => {
    const { intent, hold } = await opened();
    const credit = h.escrowBank.credit(intent.providerOrderRef, WORKED_TOTAL, h.clock.now());
    expect((await h.escrowWebhook(credit, { eventId: 'eve_1' })).outcome).toBe('processed');
    expect((await h.escrowWebhook(credit, { eventId: 'eve_1' })).outcome).toBe('duplicate');
    // The same credit again under another event id changes nothing either.
    expect((await h.escrowWebhook(credit, { eventId: 'eve_2' })).outcome).toBe('processed');
    expect(await holdRow(hold.id)).toMatchObject({ status: 'held', amountPaise: WORKED_TOTAL });
    expect(await balance(h, 'funds_at_escrow_bank')).toBe(WORKED_TOTAL);
    expect(await balance(h, 'funds_at_pa')).toBe(0n);
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(WORKED_TOTAL);
    expect(h.escrowBank.liens.get(hold.id)?.amountPaise).toBe(WORKED_TOTAL);
    const [row] = await h.service.db
      .select()
      .from(escrowDeposits)
      .where(eq(escrowDeposits.intentId, intent.id));
    expect(row).toMatchObject({ status: 'held', providerHoldRef: expect.any(String) });
    expect(await eventTypes(h)).toEqual(
      expect.arrayContaining(['payments.payment.captured.v1', 'payments.hold.held.v1']),
    );
  });

  it('parks the credit while the bank cannot hold it, and holds it on the retry', async () => {
    const { intent, hold } = await opened();
    h.escrowBank.failNext('holdFunds');
    expect((await deposit(intent.providerOrderRef, WORKED_TOTAL)).outcome).toBe('parked');
    expect(await holdRow(hold.id)).toMatchObject({ status: 'requested' });
    expect(await balance(h, 'funds_at_escrow_bank')).toBe(0n);
    await runJobsOnce(h.services);
    expect(await holdRow(hold.id)).toMatchObject({ status: 'held' });
    expect(await balance(h, 'funds_at_escrow_bank')).toBe(WORKED_TOTAL);
  });

  it('sends a short credit back whole, the excess of a larger one, and a late one with a break', async () => {
    const { intent, hold } = await opened();
    await deposit(intent.providerOrderRef, 1_000_000n);
    expect(await holdRow(hold.id)).toMatchObject({ status: 'requested' });
    await deposit(intent.providerOrderRef, WORKED_TOTAL + 500n);
    expect(await holdRow(hold.id)).toMatchObject({ status: 'held', amountPaise: WORKED_TOTAL });
    await deposit(intent.providerOrderRef, 700n);
    const back = await h.service.db.select().from(refunds).where(eq(refunds.holdId, hold.id));
    expect(back.map((r) => [r.reason, r.amountPaise, r.status]).sort()).toEqual(
      [
        ['bank_escrow_excess', 500n, 'instructed'],
        ['bank_escrow_short', 1_000_000n, 'instructed'],
        ['duplicate_payment', 700n, 'instructed'],
      ].sort(),
    );
    // Every one goes back from the bank, never from the aggregator.
    expect(h.escrowBank.open('refund')).toHaveLength(3);
    const [late] = await h.service.db
      .select()
      .from(reconciliationBreaks)
      .where(eq(reconciliationBreaks.kind, 'DUPLICATE_PAYMENT'));
    expect(late?.note).toContain('Escrow bank');
    await bankPaysOut();
    expect(await balance(h, 'funds_at_escrow_bank')).toBe(WORKED_TOTAL);
    expect(await balance(h, 'funds_at_escrow_bank')).toBe(h.escrowBank.balancePaise());
    expect(await balance(h, 'refunds_payable', CUSTOMER)).toBe(0n);
  });

  it('expires an unpaid deposit with its intent and closes it at the bank', async () => {
    const { intent, hold } = await opened();
    h.clock.advance(73 * 3_600_000);
    await runJobsOnce(h.services);
    expect(await holdRow(hold.id)).toMatchObject({ status: 'void' });
    const [row] = await h.service.db
      .select()
      .from(escrowDeposits)
      .where(eq(escrowDeposits.intentId, intent.id));
    expect(row).toMatchObject({ status: 'expired', closedAt: expect.any(Date) });
    expect(h.escrowBank.deposits.get(intent.providerOrderRef)?.closed).toBe(true);
  });
});

describe('releases and refunds out of escrow (EB4)', () => {
  it('pays the worked example’s vendor and our share out of escrow, leaving nothing there', async () => {
    await activePayee(h);
    const { hold } = await funded();
    const res = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    expect(res.data?.payouts[0]).toMatchObject({
      status: 'instructed',
      amount: { amountPaise: '10560000' },
    });
    // The aggregator moved nothing.
    expect(h.provider.transfers.size).toBe(0);
    const [share] = await h.service.db
      .select()
      .from(escrowPlatformShares)
      .where(eq(escrowPlatformShares.holdId, hold.id));
    expect(share).toMatchObject({ status: 'instructed', amountPaise: 1_240_000n });
    const [payout] = await h.service.db.select().from(payouts).where(eq(payouts.holdId, hold.id));
    expect(payout?.provider).toBe('escrow_mock');
    await bankPaysOut();
    expect(await holdRow(hold.id)).toMatchObject({ status: 'released' });
    expect(await balance(h, 'funds_at_escrow_bank')).toBe(0n);
    expect(await balance(h, 'vendor_payable', VENDOR)).toBe(0n);
    expect(await balance(h, 'platform_bank')).toBe(1_240_000n);
    expect(await balance(h, 'tds_194o_payable', VENDOR)).toBe(10_000n);
    expect(h.escrowBank.balancePaise()).toBe(0n);
    const shares = await h.client('finance-1').GET('/v1/escrow/shares', {
      params: { query: { status: 'settled' } },
    });
    expect(shares.data?.shares).toHaveLength(1);
  });

  it('retries a payout the bank failed, under a new key, once a second person approves', async () => {
    await activePayee(h);
    const { hold } = await funded();
    await releaseHold(h, 'svc-projects', hold.id, WORKED);
    const [payout] = await h.service.db.select().from(payouts).where(eq(payouts.holdId, hold.id));
    await h.escrowWebhook(h.escrowBank.fail(payout!.providerTransferRef!, 'beneficiary_closed'));
    expect(
      (await h.service.db.select().from(payouts).where(eq(payouts.id, payout!.id)))[0],
    ).toMatchObject({ status: 'failed', failureCode: 'beneficiary_closed' });
    const at = { params: { path: { payoutId: payout!.id } } };
    await h.client('finance-1').POST('/v1/payouts/{payoutId}/retry', at);
    const retried = await h.client('finance-2').POST('/v1/payouts/{payoutId}/retry/approve', at);
    expect(retried.data).toMatchObject({ status: 'instructed' });
    await bankPaysOut();
    expect(await holdRow(hold.id)).toMatchObject({ status: 'released' });
    expect(await balance(h, 'funds_at_escrow_bank')).toBe(h.escrowBank.balancePaise());
  });

  it('refunds a held milestone from the bank, and refuses a platform-funded refund', async () => {
    const { hold } = await funded();
    const res = await h.client('svc-commerce').POST('/v1/holds/{holdId}/refund', {
      params: { path: { holdId: hold.id }, header: { 'idempotency-key': randomUUID() } },
      body: { amountPaise: WORKED_TOTAL.toString(), reason: 'Project cancelled' },
    });
    expect(res.data).toMatchObject({ status: 'instructed' });
    expect(h.escrowBank.open('refund')).toHaveLength(1);
    await bankPaysOut();
    expect(await holdRow(hold.id)).toMatchObject({ status: 'refunded' });
    expect(await balance(h, 'funds_at_escrow_bank')).toBe(0n);
    const platform = await h.client('svc-commerce').POST('/v1/holds/{holdId}/platform-refund', {
      params: { path: { holdId: hold.id }, header: { 'idempotency-key': randomUUID() } },
      body: { amountPaise: '100', reason: 'Sample fee' },
    });
    expect(platform.error?.error.code).toBe('CUSTODY_UNSUPPORTED');
  });

  it('keeps escrow payouts and refunds out of the aggregator’s reconciliation', async () => {
    await activePayee(h);
    const { hold } = await funded();
    await releaseHold(h, 'svc-projects', hold.id, WORKED);
    await bankPaysOut();
    h.clock.advance(4 * DAY);
    const run = await h.client('finance-1').POST('/v1/reconciliation/run', {
      body: { runDate: '2026-10-15' },
    });
    expect(run.data, JSON.stringify(run.error)).toMatchObject({ breaksFound: 0 });
  });
});

describe('the bank statement reconciles to the books (EB5)', () => {
  /** A day at the bank: deposits, a release, a partial refund, all paid out. */
  async function busyDay() {
    await activePayee(h);
    const { hold } = await funded();
    await releaseHold(h, 'svc-projects', hold.id, WORKED);
    const second = await funded(5_000_000n);
    await h.client('svc-commerce').POST('/v1/holds/{holdId}/refund', {
      params: { path: { holdId: second.hold.id }, header: { 'idempotency-key': randomUUID() } },
      body: { amountPaise: '2000000', reason: 'Scope reduced' },
    });
    await bankPaysOut();
  }

  it('imports a day’s statement with zero breaks: every line matched, the balance agreed', async () => {
    await busyDay();
    expect(
      (
        await h.client('finance-1').POST('/v1/escrow/statements/import', {
          body: { statementDate: '2026-10-13' },
        })
      ).error?.error.code,
    ).toBe('DAY_NOT_OVER');
    h.clock.advance(DAY);
    const res = await h.client('finance-1').POST('/v1/escrow/statements/import', {
      body: { statementDate: '2026-10-13' },
    });
    expect(res.data, JSON.stringify(res.error)).toMatchObject({
      statementDate: '2026-10-13',
      lineCount: 5,
      breaksFound: 0,
      closingBalance: { amountPaise: '3000000' },
      ledgerBalance: { amountPaise: '3000000' },
    });
    const detail = await h.client('finance-1').GET('/v1/escrow/statements/{statementId}', {
      params: { path: { statementId: res.data!.id } },
    });
    expect(detail.data?.breaks).toEqual([]);
    expect(detail.data?.lines.map((l) => l.matchedRecordType).sort()).toEqual([
      'credit',
      'credit',
      'payout',
      'platform_share',
      'refund',
    ]);
    expect(
      await h.service.db
        .select()
        .from(reconciliationBreaks)
        .where(eq(reconciliationBreaks.status, 'open')),
    ).toEqual([]);
    // Importing the day again adds nothing and finds nothing new.
    const again = await h.client('finance-1').POST('/v1/escrow/statements/import', {
      body: { statementDate: '2026-10-13' },
    });
    expect(again.data).toMatchObject({ id: res.data!.id, breaksFound: 0 });
    expect(await trialBalance(h.service.db)).toBe(0n);
  });

  it('breaks on a line the books lack, an amount that differs, a missing record and the balance', async () => {
    await busyDay();
    // A bank charge the books know nothing of, and a credit whose amount the bank booked wrong.
    h.escrowBank.bookOther({
      providerRef: 'chg_1',
      accountRef: h.escrowBank.booked[0]!.accountRef,
      direction: 'debit',
      kind: 'charge',
      amountPaise: 1_180n,
      occurredAt: h.clock.now(),
    });
    const credit = h.escrowBank.booked.find((l) => l.kind === 'deposit')!;
    h.escrowBank.booked.splice(h.escrowBank.booked.indexOf(credit), 1, {
      ...credit,
      amountPaise: credit.amountPaise - 100n,
    });
    // A refund the bank never shows.
    const refund = h.escrowBank.booked.find((l) => l.kind === 'refund')!;
    h.escrowBank.booked.splice(h.escrowBank.booked.indexOf(refund), 1);
    h.clock.advance(3 * DAY);
    const first = await h.client('finance-1').POST('/v1/escrow/statements/import', {
      body: { statementDate: '2026-10-13' },
    });
    expect(first.data?.breaksFound).toBe(3);
    const later = await h.client('finance-1').POST('/v1/escrow/statements/import', {
      body: { statementDate: '2026-10-15' },
    });
    const kinds = async () =>
      (
        await h.service.db
          .select({ kind: reconciliationBreaks.kind })
          .from(reconciliationBreaks)
          .where(eq(reconciliationBreaks.status, 'open'))
      )
        .map((b) => b.kind)
        .sort();
    expect(await kinds()).toEqual([
      'AMOUNT_DIFFERS',
      'ESCROW_BANK_BALANCE',
      'ESCROW_BANK_BALANCE',
      'MISSING_IN_LEDGER',
      'MISSING_IN_REPORT',
    ]);
    expect(later.data?.breaksFound).toBe(2);
    // The next daily run announces them to Finance.
    const run = await h.client('finance-1').POST('/v1/reconciliation/run', {
      body: { runDate: '2026-10-15' },
    });
    expect(run.data?.breaksFound).toBeGreaterThanOrEqual(5);
  });

  it('is refused without an escrow bank, and imported by the daily job from the first account', async () => {
    const none = createEscrowStatements({ db: h.service.db, clock: h.clock, provider: undefined });
    await expect(
      none.importStatement('2026-10-12', { ref: 'x', type: 'system', permissions: [] }),
    ).rejects.toMatchObject({ code: 'ESCROW_BANK_NOT_CONFIGURED' });
    expect(await none.dailyIfDue()).toBe(0);
    // No project account yet: no programme, nothing to import.
    await runJobsOnce(h.services);
    expect((await h.client('finance-1').GET('/v1/escrow/statements')).data?.statements).toEqual([]);
    await funded();
    h.clock.advance(DAY);
    await runJobsOnce(h.services);
    const listed = await h.client('finance-1').GET('/v1/escrow/statements');
    expect(listed.data?.statements.map((s) => [s.statementDate, s.openBreaks])).toEqual([
      ['2026-10-13', 0],
    ]);
    expect((await h.client('support').GET('/v1/escrow/statements')).response.status).toBe(403);
  });
});

describe('the same milestone property on both paths (R2-66 Verify)', () => {
  type Path = 'aggregator' | 'bank escrow';
  let captures = 0;

  async function fundOn(path: Path, amountPaise: bigint) {
    if (path === 'bank escrow') return funded(amountPaise);
    const res = await h.client('svc-commerce').POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        customerRef: CUSTOMER,
        purpose: 'milestone',
        purposeRef: `pms_pa_${(captures += 1)}`,
        amountPaise: amountPaise.toString(),
      },
    });
    await h.webhook({
      type: 'payment.captured',
      providerOrderRef: res.data!.intent.providerOrderRef,
      providerPaymentRef: `pay_prop_${captures}`,
      amountPaise: amountPaise.toString(),
    });
    return res.data!;
  }

  /** Whatever the custodian was asked to pay, paid, and said so. */
  async function custodianPays(path: Path) {
    if (path === 'bank escrow') return bankPaysOut();
    for (const r of await h.service.db
      .select()
      .from(refunds)
      .where(eq(refunds.status, 'instructed'))) {
      await h.webhook({
        type: 'refund.processed',
        refundId: r.id,
        providerRefundRef: r.providerRefundRef!,
      });
    }
    for (const p of await h.service.db
      .select()
      .from(payouts)
      .where(and(eq(payouts.status, 'instructed')))) {
      await h.webhook({
        type: 'transfer.settled',
        payoutId: p.id,
        providerTransferRef: p.providerTransferRef!,
      });
    }
  }

  /** A registered vendor's breakdown of `x` paise, its commission at `bps`. */
  const breakdown = (x: bigint, bps: bigint) => {
    const commission = (x * bps) / 10_000n;
    return {
      payeeRef: VENDOR,
      payeeKind: 'vendor' as const,
      gstClassification: 'registered' as const,
      supplyPaise: x.toString(),
      supplyTaxablePaise: ((x * 100n) / 118n).toString(),
      tdsPaise: (x / 1_000n).toString(),
      tcsIgstPaise: (x / 200n).toString(),
      commissionPaise: commission.toString(),
      commissionGstPaise: ((commission * 18n) / 100n).toString(),
    };
  };

  it.each(['aggregator', 'bank escrow'] as const)(
    '%s: every lifecycle balances, holds settle exactly, and the custodian holds what the books say',
    async (path) => {
      const lifecycle = fc.record({
        amount: fc.bigInt({ min: 1_000_000n, max: 50_000_000n }),
        refundBps: fc.constantFrom(0n, 2_500n, 10_000n),
        commissionBps: fc.bigInt({ min: 0n, max: 2_000n }),
      });
      await fc.assert(
        fc.asyncProperty(fc.array(lifecycle, { minLength: 1, maxLength: 3 }), async (runs) => {
          await h.reset();
          await activePayee(h);
          let released = 0n;
          for (const run of runs) {
            const { hold } = await fundOn(path, run.amount);
            const refund = (run.amount * run.refundBps) / 10_000n;
            if (refund > 0n) {
              const res = await h.client('svc-commerce').POST('/v1/holds/{holdId}/refund', {
                params: { path: { holdId: hold.id }, header: { 'idempotency-key': randomUUID() } },
                body: { amountPaise: refund.toString(), reason: 'Scope reduced' },
              });
              expect(res.error).toBeUndefined();
              await custodianPays(path);
            }
            const rest = run.amount - refund;
            if (rest > 0n) {
              const res = await releaseHold(
                h,
                'svc-projects',
                hold.id,
                breakdown(rest, run.commissionBps),
              );
              expect(res.error, JSON.stringify(res.error)).toBeUndefined();
              released += rest;
            }
            await custodianPays(path);
            // I5: a hold ends released or refunded, its refunds and release adding up to it.
            const row = await holdRow(hold.id);
            expect(row.status).toBe(rest > 0n ? 'released' : 'refunded');
            expect(row.refundedPaise).toBe(refund);
          }
          // I1, I7, and nothing owed or held is left behind.
          expect(await trialBalance(h.service.db)).toBe(0n);
          expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(0n);
          expect(await balance(h, 'vendor_payable', VENDOR)).toBe(0n);
          expect(await balance(h, 'refunds_payable', CUSTOMER)).toBe(0n);
          const shares =
            released -
            runs.reduce((sum, run) => {
              const rest = run.amount - (run.amount * run.refundBps) / 10_000n;
              if (rest === 0n) return sum;
              const b = breakdown(rest, run.commissionBps);
              return (
                sum +
                rest -
                BigInt(b.tdsPaise) -
                BigInt(b.tcsIgstPaise) -
                BigInt(b.commissionPaise) -
                BigInt(b.commissionGstPaise)
              );
            }, 0n);
          if (path === 'bank escrow') {
            // Everything left the bank: the vendor's part, our share and the refunds.
            expect(await balance(h, 'funds_at_escrow_bank')).toBe(0n);
            expect(h.escrowBank.balancePaise()).toBe(0n);
            expect(await balance(h, 'platform_bank')).toBe(shares);
            expect(await balance(h, 'funds_at_pa')).toBe(0n);
          } else {
            // Our share stays at the aggregator until it settles to our bank (F5).
            expect(await balance(h, 'funds_at_pa')).toBe(shares);
            expect(await balance(h, 'funds_at_escrow_bank')).toBe(0n);
          }
        }),
        { numRuns: 8 },
      );
    },
    // Eight lifecycles of up to three milestones each, against Postgres: slow on a shared gate VM.
    180_000,
  );
});
