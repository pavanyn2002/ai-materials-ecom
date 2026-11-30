// Bank escrow, the review's cases (docs/design/bank-escrow.md §8): the bank's webhooks checked
// before anything acts on them, a failed share retried by two people (H1), one credit sent twice
// at once, a credit parked across its deposit's expiry (M2), credits either side of midnight, a
// re-import with breaks still open (M1), the daily catch-up (M3) and the statement's checks (M4).
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { escrowCredits, escrowPlatformShares, holds, reconciliationBreaks } from '../src/db/schema';
import { runJobsOnce } from '../src/jobs';
import { trialBalance } from '../src/ledger/journal';
import {
  ESCROW_MOCK_SIGNATURE_HEADER,
  ESCROW_MOCK_TIMESTAMP_HEADER,
} from '../src/providers/escrow-bank-mock';
import { activePayee, balance, releaseHold, VENDOR, WORKED } from './fixtures';
import { CUSTOMER, startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  vi.restoreAllMocks();
  await h.reset();
});

const PROJECT = 'prj_01M4T0000000000000000PRJ02';
const DAY = 24 * 60 * 60_000;
const AMOUNT = 11_800_000n;
let milestones = 0;

async function opened(amountPaise = AMOUNT) {
  milestones += 1;
  const res = await h.client('svc-commerce').POST('/v1/payment-intents', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: {
      customerRef: CUSTOMER,
      purpose: 'milestone',
      purposeRef: `pms_review_${milestones}`,
      amountPaise: amountPaise.toString(),
      method: 'bank_escrow',
      escrow: { projectRef: PROJECT as `prj_${string}`, vendorRef: VENDOR as `org_${string}` },
    },
  });
  if (!res.data) throw new Error(`escrow intent failed: ${JSON.stringify(res.error)}`);
  return res.data;
}

const deposit = (ref: string, amountPaise: bigint) =>
  h.escrowWebhook(h.escrowBank.credit(ref, amountPaise, h.clock.now()));

async function funded(amountPaise = AMOUNT) {
  const { intent, hold } = await opened(amountPaise);
  expect((await deposit(intent.providerOrderRef, amountPaise)).outcome).toBe('processed');
  return { intent, hold };
}

async function bankPaysOut() {
  for (const [ref] of h.escrowBank.open()) {
    expect((await h.escrowWebhook(h.escrowBank.settle(ref, h.clock.now()))).outcome).toBe(
      'processed',
    );
  }
}

const importDay = (statementDate: string) =>
  h.client('finance-1').POST('/v1/escrow/statements/import', { body: { statementDate } });

const holdRow = async (id: string) =>
  (await h.service.db.select().from(holds).where(eq(holds.id, id)))[0]!;

const openKinds = async () =>
  (
    await h.service.db
      .select({ kind: reconciliationBreaks.kind })
      .from(reconciliationBreaks)
      .where(eq(reconciliationBreaks.status, 'open'))
  )
    .map((b) => b.kind)
    .sort();

describe('the bank’s webhooks are checked before anything acts on them (L1)', () => {
  it('refuses a bad signature and a timestamp outside the replay window', async () => {
    const { intent } = await opened();
    const event = h.escrowBank.credit(intent.providerOrderRef, AMOUNT, h.clock.now());
    const signed = h.escrowBank.webhook(event, { at: h.clock.now() });
    const forged = await h.app.inject({
      method: 'POST',
      url: '/v1/webhooks/escrow_mock',
      headers: { ...signed.headers, [ESCROW_MOCK_SIGNATURE_HEADER]: '00'.repeat(32) },
      payload: signed.body,
    });
    expect(forged.statusCode).toBe(401);
    const stale = h.escrowBank.webhook(event, {
      at: new Date(h.clock.now().getTime() - 6 * 60_000),
    });
    const late = await h.app.inject({
      method: 'POST',
      url: '/v1/webhooks/escrow_mock',
      headers: stale.headers,
      payload: stale.body,
    });
    expect(late.statusCode).toBe(401);
    expect(late.json()).toMatchObject({ error: { details: { reason: 'outside_replay_window' } } });
    expect(stale.headers[ESCROW_MOCK_TIMESTAMP_HEADER]).toBeDefined();
    expect(await h.service.db.select().from(escrowCredits)).toHaveLength(0);
  });

  it('refuses a credit whose amount is not a positive whole number of paise', async () => {
    const { intent } = await opened();
    const sent = await h.escrowWebhook({
      type: 'escrow.deposit.credited',
      providerDepositRef: intent.providerOrderRef,
      providerCreditRef: 'esc_bad_1',
      amountPaise: '-500',
    });
    expect(sent.status).toBe(401);
    expect(await h.service.db.select().from(escrowCredits)).toHaveLength(0);
  });

  it('ignores an escrow event the aggregator signed: only the bank speaks for the bank', async () => {
    const { intent, hold } = await opened();
    const sent = await h.webhook({
      type: 'escrow.deposit.credited',
      providerDepositRef: intent.providerOrderRef,
      providerCreditRef: 'esc_from_pa',
      amountPaise: AMOUNT.toString(),
    } as unknown as Parameters<Harness['webhook']>[0]);
    expect(sent.outcome).toBe('processed');
    expect(await holdRow(hold.id)).toMatchObject({ status: 'requested' });
    expect(await h.service.db.select().from(escrowCredits)).toHaveLength(0);
    expect(await balance(h, 'funds_at_escrow_bank')).toBe(0n);
  });
});

describe('a failed share is retried by two people (H1)', () => {
  it('raises a break, retries under a new key once a second person approves, and settles', async () => {
    await activePayee(h);
    const { hold } = await funded();
    await releaseHold(h, 'svc-projects', hold.id, WORKED);
    const [share] = await h.service.db
      .select()
      .from(escrowPlatformShares)
      .where(eq(escrowPlatformShares.holdId, hold.id));
    await h.escrowWebhook(h.escrowBank.fail(share!.providerRef!, 'beneficiary_invalid'));
    const failed = await h.client('finance-1').GET('/v1/escrow/shares', {
      params: { query: { status: 'failed' } },
    });
    expect(failed.data?.shares).toMatchObject([
      { id: share!.id, failureCode: 'beneficiary_invalid' },
    ]);
    expect(await openKinds()).toEqual(['ESCROW_SHARE_FAILED']);

    const at = { params: { path: { shareId: share!.id } } };
    const asked = await h.client('finance-1').POST('/v1/escrow/shares/{shareId}/retry', at);
    expect(asked.data).toMatchObject({ retryRequestedBy: expect.any(String) });
    const own = await h.client('finance-1').POST('/v1/escrow/shares/{shareId}/retry/approve', at);
    expect(own.error?.error.code).toBe('MAKER_CHECKER');
    const approved = await h
      .client('finance-2')
      .POST('/v1/escrow/shares/{shareId}/retry/approve', at);
    expect(approved.data).toMatchObject({ status: 'instructed', retries: 1 });
    const [retry] = h.escrowBank.open('release').filter(([, i]) => i.subject === share!.id);
    expect(retry?.[1].instructionId).toBe(`${share!.id}:retry1`);
    await bankPaysOut();
    const [settled] = await h.service.db
      .select()
      .from(escrowPlatformShares)
      .where(eq(escrowPlatformShares.id, share!.id));
    expect(settled).toMatchObject({ status: 'settled', retryRequestedBy: null });
    expect(await balance(h, 'platform_bank')).toBe(1_240_000n);
    expect(await balance(h, 'funds_at_escrow_bank')).toBe(h.escrowBank.balancePaise());
    // A late failure for the replaced instruction changes nothing.
    await h.escrowWebhook({
      type: 'escrow.release.failed',
      instructionId: share!.id,
      providerRef: share!.providerRef!,
      failureCode: 'late',
    });
    expect(
      (
        await h.service.db
          .select()
          .from(escrowPlatformShares)
          .where(eq(escrowPlatformShares.id, share!.id))
      )[0]?.status,
    ).toBe('settled');
  });

  it('lets anyone in Finance decline a retry, and refuses a retry of a share that did not fail', async () => {
    await activePayee(h);
    const { hold } = await funded();
    await releaseHold(h, 'svc-projects', hold.id, WORKED);
    const [share] = await h.service.db
      .select()
      .from(escrowPlatformShares)
      .where(eq(escrowPlatformShares.holdId, hold.id));
    const at = { params: { path: { shareId: share!.id } } };
    expect(
      (await h.client('finance-1').POST('/v1/escrow/shares/{shareId}/retry', at)).error?.error.code,
    ).toBe('SHARE_NOT_FAILED');
    await h.escrowWebhook(h.escrowBank.fail(share!.providerRef!, 'bank_rejected'));
    await h.client('finance-1').POST('/v1/escrow/shares/{shareId}/retry', at);
    const declined = await h.client('finance-2').POST('/v1/escrow/shares/{shareId}/retry/reject', {
      ...at,
      body: { note: 'The bank asked us to wait' },
    });
    expect(declined.data).toMatchObject({ status: 'failed', retryRequestedBy: null });
    expect(
      (await h.client('support').POST('/v1/escrow/shares/{shareId}/retry', at)).response.status,
    ).toBe(403);
  });
});

describe('credits (M2 and concurrency)', () => {
  it('records one credit once when its two events are processed at the same moment', async () => {
    const { intent, hold } = await opened();
    const credit = h.escrowBank.credit(intent.providerOrderRef, AMOUNT, h.clock.now());
    const results = await Promise.all([
      h.escrowWebhook(credit, { eventId: 'eve_twin_1' }),
      h.escrowWebhook(credit, { eventId: 'eve_twin_2' }),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    await runJobsOnce(h.services);
    expect(await h.service.db.select().from(escrowCredits)).toHaveLength(1);
    expect(await holdRow(hold.id)).toMatchObject({ status: 'held', amountPaise: AMOUNT });
    expect(await balance(h, 'funds_at_escrow_bank')).toBe(AMOUNT);
    expect(await trialBalance(h.service.db)).toBe(0n);
  });

  it('funds the hold with a credit made in time but parked across the deposit’s expiry', async () => {
    const { intent, hold } = await opened();
    h.escrowBank.failNext('holdFunds');
    expect((await deposit(intent.providerOrderRef, AMOUNT)).outcome).toBe('parked');
    // The window ends while the credit waits: the deposit does not lapse under it.
    h.clock.advance(73 * 3_600_000);
    await runJobsOnce(h.services);
    expect(await holdRow(hold.id)).toMatchObject({ status: 'held' });
    expect(await openKinds()).toEqual([]);
    expect(await balance(h, 'funds_at_escrow_bank')).toBe(AMOUNT);
  });

  it('keeps a switch of method from giving up a deposit whose payment is being processed', async () => {
    const { intent } = await opened();
    h.escrowBank.failNext('holdFunds');
    await deposit(intent.providerOrderRef, AMOUNT);
    const cancelled = await h.client('svc-commerce').POST('/v1/payment-intents/{intentId}/cancel', {
      params: { path: { intentId: intent.id } },
    });
    expect(cancelled.error?.error.code).toBe('PAYMENT_PROCESSING');
  });
});

describe('statements (M1, M3, M4)', () => {
  it('puts credits either side of midnight India time on their own days', async () => {
    h.clock.set(new Date('2026-10-13T18:29:59.000Z')); // 23:59:59 IST on the 13th
    await funded(1_000_000n);
    h.clock.set(new Date('2026-10-13T18:30:01.000Z')); // 00:00:01 IST on the 14th
    await funded(2_000_000n);
    h.clock.advance(2 * DAY);
    const first = await importDay('2026-10-13');
    const second = await importDay('2026-10-14');
    expect(first.data).toMatchObject({
      lineCount: 1,
      breaksFound: 0,
      closingBalance: { amountPaise: '1000000' },
      ledgerBalance: { amountPaise: '1000000' },
    });
    expect(second.data).toMatchObject({
      lineCount: 1,
      breaksFound: 0,
      openingBalance: { amountPaise: '1000000' },
      closingBalance: { amountPaise: '3000000' },
      ledgerBalance: { amountPaise: '3000000' },
      openBreaks: 0,
    });
  });

  it('keeps counting a statement’s open breaks when a re-import finds nothing new (M1)', async () => {
    await funded();
    h.escrowBank.bookOther({
      providerRef: 'chg_m1',
      accountRef: h.escrowBank.booked[0]!.accountRef,
      direction: 'debit',
      kind: 'charge',
      amountPaise: 590n,
      occurredAt: h.clock.now(),
    });
    h.clock.advance(DAY);
    const first = await importDay('2026-10-13');
    expect(first.data).toMatchObject({ breaksFound: 2, openBreaks: 2 });
    const again = await importDay('2026-10-13');
    expect(again.data).toMatchObject({ breaksFound: 0, openBreaks: 2 });
    const [listed] = (await h.client('finance-1').GET('/v1/escrow/statements')).data!.statements;
    expect(listed).toMatchObject({ openBreaks: 2 });
  });

  it('catches up every day it has not imported, and a day the bank cannot give stays for later (M3)', async () => {
    await funded();
    h.clock.advance(3 * DAY);
    h.escrowBank.failNext('fetchStatement');
    // The first day fails; the others are imported, and the job does not throw.
    expect(await h.services.escrowStatements.dailyIfDue()).toBe(2);
    expect(
      (await h.client('finance-1').GET('/v1/escrow/statements')).data?.statements.map(
        (s) => s.statementDate,
      ),
    ).toEqual(['2026-10-15', '2026-10-14']);
    expect(await h.services.escrowStatements.dailyIfDue()).toBe(1);
    expect(await h.services.escrowStatements.dailyIfDue()).toBe(0);
  });

  it('refuses a statement for another day, a malformed line, a line outside the day, or a closing that does not follow (M4)', async () => {
    await funded();
    h.clock.advance(DAY);
    const real = await h.escrowBank.fetchStatement('2026-10-13');
    const line = real.lines[0]!;
    const bad = [
      { ...real, date: '2026-10-12' },
      {
        ...real,
        lines: [{ ...line, amountPaise: 0n }],
        closingBalancePaise: real.openingBalancePaise,
      },
      { ...real, lines: [{ ...line, direction: 'sideways' }] },
      { ...real, lines: [{ ...line, occurredAt: new Date('2026-10-14T00:00:00.000Z') }] },
      { ...real, closingBalancePaise: real.closingBalancePaise + 1n },
    ];
    for (const statement of bad) {
      vi.spyOn(h.escrowBank, 'fetchStatement').mockResolvedValueOnce(
        statement as unknown as Awaited<ReturnType<typeof h.escrowBank.fetchStatement>>,
      );
      const res = await importDay('2026-10-13');
      expect(res.response.status, JSON.stringify(statement.date)).toBe(422);
      expect(res.error?.error.code).toBe('STATEMENT_INVALID');
    }
    expect((await h.client('finance-1').GET('/v1/escrow/statements')).data?.statements).toEqual([]);
  });

  it('raises a conflict for a movement reported two ways, and checks the opening against the day before', async () => {
    await funded();
    h.clock.advance(2 * DAY);
    expect((await importDay('2026-10-13')).data).toMatchObject({ breaksFound: 0, lineCount: 1 });
    const real = await h.escrowBank.fetchStatement('2026-10-13');
    const line = real.lines[0]!;
    // Re-imported with the same credit at another amount, and the same ref twice the other way.
    vi.spyOn(h.escrowBank, 'fetchStatement').mockResolvedValueOnce({
      ...real,
      lines: [{ ...line, amountPaise: line.amountPaise + 1n }],
      closingBalancePaise: real.closingBalancePaise + 1n,
    });
    const conflict = await importDay('2026-10-13');
    expect(conflict.data).toMatchObject({ lineCount: 1 });
    expect(await openKinds()).toContain('ESCROW_STATEMENT_CONFLICT');
    // The next day opens at another balance than the 13th closed.
    vi.spyOn(h.escrowBank, 'fetchStatement').mockResolvedValueOnce({
      date: '2026-10-14',
      openingBalancePaise: real.closingBalancePaise + 5n,
      closingBalancePaise: real.closingBalancePaise + 5n,
      lines: [],
    });
    await importDay('2026-10-14');
    const notes = await h.service.db
      .select({ ref: reconciliationBreaks.ledgerRef })
      .from(reconciliationBreaks)
      .where(eq(reconciliationBreaks.kind, 'ESCROW_BANK_BALANCE'));
    expect(notes.map((n) => n.ref)).toContain('escrow-opening:escrow_mock:2026-10-14');
  });
});
