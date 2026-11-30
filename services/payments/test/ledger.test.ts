import { isAppError, Money } from '@platform/kernel';
import { sql } from 'drizzle-orm';
import fc from 'fast-check';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { journalEntries, ledgerAccounts, outboxEvents, postings } from '../src/db/schema';
import { CHART, ensureChart } from '../src/ledger/chart';
import { balanceOf, postEntry, trialBalance, type EntryInput } from '../src/ledger/journal';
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

const CUSTOMER = 'usr_01M4T00000000000000000CUST'; // ledger-only tests never validate it
const VENDOR = 'org_01M4T0000000000000000VENDR';

const capture = (amount: bigint, key = 'capture-1'): EntryInput => ({
  idempotencyKey: key,
  kind: 'capture',
  source: { type: 'payment_intent', id: 'pi_1' },
  description: 'Customer payment captured',
  lines: [
    { account: 'funds_at_pa', amount: Money.ofPaise(amount), role: 'captured' },
    { account: 'customer_holds', partyRef: CUSTOMER, amount: Money.ofPaise(-amount), role: 'held' },
  ],
  createdBy: 'svc_payments',
});

const post = (input: EntryInput) => h.service.db.transaction((tx) => postEntry(tx, input, h.clock));
const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return undefined;
  } catch (error) {
    if (isAppError(error)) return error.code;
    const err = error as { code?: string; cause?: { code?: string } };
    return err.cause?.code ?? err.code;
  }
};

describe('account chart (decision D4)', () => {
  it('seeds every account once, including the tax accounts', async () => {
    await ensureChart(h.service.db);
    const codes = (await h.service.db.select().from(ledgerAccounts)).map((a) => a.code).sort();
    expect(codes).toEqual(CHART.map((a) => a.code).sort());
    expect(codes).toEqual(
      expect.arrayContaining([
        'tds_194o_payable',
        'gst_tcs_igst_payable',
        'gst_output_9_5_payable',
      ]),
    );
    const res = await h.client('finance-1').GET('/v1/ledger/accounts');
    expect(res.data?.accounts.find((a) => a.code === 'customer_holds')).toMatchObject({
      normalBalance: 'credit',
      partyKinds: ['customer'],
    });
  });
});

describe('journal entries', () => {
  it('posts a balanced entry and reports balances in each account’s normal direction', async () => {
    const entry = await post(capture(4_000_000n));
    expect(entry.id).toMatch(/^je_/);
    expect(await balanceOf(h.service.db, { account: 'funds_at_pa' })).toBe(4_000_000n);
    expect(await balanceOf(h.service.db, { account: 'customer_holds', partyRef: CUSTOMER })).toBe(
      4_000_000n,
    );

    const [event] = await h.service.db.select().from(outboxEvents);
    expect(event?.type).toBe('payments.entry.posted.v1');

    const res = await h.client('finance-1').GET('/v1/ledger/balances', {
      params: { query: { account: 'customer_holds', partyRef: CUSTOMER } },
    });
    expect(res.data).toMatchObject({
      account: 'customer_holds',
      balance: { amountPaise: '4000000', currency: 'INR' },
    });
  });

  it('refuses unbalanced and one-line entries before they reach the database', async () => {
    const unbalanced = capture(100n);
    unbalanced.lines[1] = {
      ...unbalanced.lines[1],
      amount: Money.ofPaise(-99n),
    } as EntryInput['lines'][number];
    expect(await codeOf(post(unbalanced))).toBe('ENTRY_UNBALANCED');
    expect(
      await codeOf(
        post({ ...capture(100n), lines: [capture(100n).lines[0] as EntryInput['lines'][number]] }),
      ),
    ).toBe('ENTRY_UNBALANCED');
  });

  it('is also guarded by the database: unbalanced postings fail at commit, and nothing can change later', async () => {
    const raw = h.service.db.transaction(async (tx) => {
      await tx.insert(journalEntries).values({
        id: 'je_01M4T000000000000000000RAW',
        idempotencyKey: 'raw',
        requestHash: 'x',
        kind: 'test',
        sourceType: 't',
        sourceId: 't',
        effectiveAt: h.clock.now(),
        description: 'raw',
        createdBy: 'test',
        createdAt: h.clock.now(),
      });
      await tx.insert(postings).values({
        id: 'po_01M4T000000000000000000RAW',
        entryId: 'je_01M4T000000000000000000RAW',
        accountCode: 'funds_at_pa',
        amountPaise: 5n,
        lineRole: 'x',
        effectiveAt: h.clock.now(),
        createdAt: h.clock.now(),
      });
    });
    expect(await codeOf(raw)).toBe('P0002');

    await post(capture(100n));
    expect(await codeOf(h.service.db.execute(sql`update postings set amount_paise = 1`))).toBe(
      'P0001',
    );
    expect(await codeOf(h.service.db.execute(sql`delete from journal_entries`))).toBe('P0001');
  });

  it('returns the original entry for a replay and refuses a replay with different content', async () => {
    const first = await post(capture(100n));
    const again = await post(capture(100n));
    expect(again.id).toBe(first.id);
    expect(await h.service.db.select().from(postings)).toHaveLength(2);
    expect(await codeOf(post(capture(200n)))).toBe('IDEMPOTENCY_MISMATCH');
  });

  it('enforces party rules and known accounts', async () => {
    const noParty = capture(100n);
    noParty.lines[1] = { account: 'customer_holds', amount: Money.ofPaise(-100n), role: 'held' };
    expect(await codeOf(post(noParty))).toBe('PARTY_REQUIRED');

    const partyOnCash = capture(100n);
    partyOnCash.lines[0] = {
      account: 'funds_at_pa',
      partyRef: CUSTOMER,
      amount: Money.ofPaise(100n),
      role: 'x',
    };
    expect(await codeOf(post(partyOnCash))).toBe('PARTY_NOT_ALLOWED');

    const unknown = capture(100n);
    unknown.lines[0] = { account: 'petty_cash', amount: Money.ofPaise(100n), role: 'x' };
    expect(await codeOf(post(unknown))).toBe('ACCOUNT_UNKNOWN');
  });

  it('answers balances as of a point in time', async () => {
    await post(capture(100n, 'a'));
    h.clock.advance(86_400_000);
    await post(capture(50n, 'b'));
    const before = new Date(h.clock.now().getTime() - 1);
    expect(await balanceOf(h.service.db, { account: 'funds_at_pa', asOf: before })).toBe(100n);
    expect(await balanceOf(h.service.db, { account: 'funds_at_pa' })).toBe(150n);
  });

  it('property: any set of balanced entries leaves the trial balance at zero', async () => {
    const accounts = [
      'funds_at_pa',
      'platform_bank',
      'pa_fees_expense',
      'platform_fee_revenue',
    ] as const;
    let run = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            debit: fc.constantFrom(...accounts),
            credit: fc.constantFrom(...accounts),
            amount: fc.bigInt({ min: 1n, max: 10n ** 12n }),
          }),
          { minLength: 1, maxLength: 6 },
        ),
        async (moves) => {
          run += 1;
          for (const [index, move] of moves.entries()) {
            await post({
              idempotencyKey: `prop-${run}-${index}`,
              kind: 'test',
              source: { type: 'test', id: `${run}` },
              description: 'property',
              lines: [
                { account: move.debit, amount: Money.ofPaise(move.amount), role: 'dr' },
                { account: move.credit, amount: Money.ofPaise(-move.amount), role: 'cr' },
              ],
              createdBy: 'test',
            });
          }
          return (await trialBalance(h.service.db)) === 0n;
        },
      ),
      { numRuns: 20 },
    );
  });
});

describe('manual entries (maker-checker)', () => {
  const adjustment = {
    kind: 'adjustment' as const,
    description: 'Correct a mis-posted PA fee',
    lines: [
      { account: 'pa_fees_expense', amountPaise: '1180', role: 'debit' as const },
      { account: 'funds_at_pa', amountPaise: '-1180', role: 'credit' as const },
    ],
  };

  it('posts only after a different person approves', async () => {
    const proposed = await h
      .client('finance-1')
      .POST('/v1/ledger/manual-entries', { body: adjustment });
    expect(proposed.response.status).toBe(201);
    const id = proposed.data?.id as string;

    const self = await h
      .client('finance-1')
      .POST('/v1/ledger/manual-entries/{manualEntryId}/approve', {
        params: { path: { manualEntryId: id } },
      });
    expect(self.error?.error.code).toBe('MAKER_CHECKER');
    expect(await balanceOf(h.service.db, { account: 'pa_fees_expense' })).toBe(0n);

    const approved = await h
      .client('finance-2')
      .POST('/v1/ledger/manual-entries/{manualEntryId}/approve', {
        params: { path: { manualEntryId: id } },
      });
    expect(approved.data).toMatchObject({ status: 'approved' });
    expect(approved.data?.entryId).toMatch(/^je_/);
    expect(await balanceOf(h.service.db, { account: 'pa_fees_expense' })).toBe(1180n);

    const twice = await h
      .client('finance-2')
      .POST('/v1/ledger/manual-entries/{manualEntryId}/approve', {
        params: { path: { manualEntryId: id } },
      });
    expect(twice.error?.error.code).toBe('NOT_PENDING');
  });

  it('rejects with a note and validates lines when proposed', async () => {
    const bad = await h.client('finance-1').POST('/v1/ledger/manual-entries', {
      body: { ...adjustment, lines: [adjustment.lines[0] as (typeof adjustment.lines)[number]] },
    });
    expect(bad.error?.error.code).toBe('ENTRY_UNBALANCED');

    const proposed = await h
      .client('finance-1')
      .POST('/v1/ledger/manual-entries', { body: adjustment });
    const rejected = await h
      .client('finance-2')
      .POST('/v1/ledger/manual-entries/{manualEntryId}/reject', {
        params: { path: { manualEntryId: proposed.data?.id as string } },
        body: { note: 'Wrong amount' },
      });
    expect(rejected.data).toMatchObject({ status: 'rejected', decisionNote: 'Wrong amount' });
  });

  it('refuses a reversal link on another kind, a role the flows post, and a future date', async () => {
    const original = await post(capture(1_000n));
    const propose = (body: Record<string, unknown>) =>
      h
        .client('finance-1')
        .POST('/v1/ledger/manual-entries', { body: { ...adjustment, ...body } as never });

    // An adjustment that claims to reverse an entry would block that entry's real reversal.
    const linked = await propose({ reversesEntryId: original.id });
    expect(linked.error?.error).toMatchObject({ code: 'VALIDATION_FAILED' });
    // A hand-made `tds_194o` line would count in the 194-O return as tax a release deducted.
    const taxRole = await propose({
      lines: [
        { account: 'platform_bank', amountPaise: '100', role: 'debit' },
        { account: 'tds_194o_payable', partyRef: VENDOR, amountPaise: '-100', role: 'tds_194o' },
      ],
    });
    expect(taxRole.response.status).toBe(400);
    const future = await propose({
      effectiveAt: new Date(h.clock.now().getTime() + 60_000).toISOString(),
    });
    expect(future.error?.error).toMatchObject({ code: 'VALIDATION_FAILED' });
    // Backdating stays possible: there is no closed period yet.
    const backdated = await propose({
      effectiveAt: new Date(h.clock.now().getTime() - 86_400_000).toISOString(),
    });
    expect(backdated.response.status).toBe(201);
  });

  it('reverses a posted entry exactly once', async () => {
    const original = await post(capture(4_000_000n));
    const proposed = await h.client('finance-1').POST('/v1/ledger/manual-entries', {
      body: {
        kind: 'reversal',
        description: 'Captured twice by mistake',
        reversesEntryId: original.id,
        lines: [],
      },
    });
    await h.client('finance-2').POST('/v1/ledger/manual-entries/{manualEntryId}/approve', {
      params: { path: { manualEntryId: proposed.data?.id as string } },
    });
    expect(await balanceOf(h.service.db, { account: 'funds_at_pa' })).toBe(0n);
    expect(await balanceOf(h.service.db, { account: 'customer_holds', partyRef: CUSTOMER })).toBe(
      0n,
    );

    const again = await h.client('finance-1').POST('/v1/ledger/manual-entries', {
      body: { kind: 'reversal', description: 'again', reversesEntryId: original.id, lines: [] },
    });
    expect(again.error?.error.code).toBe('ALREADY_REVERSED');
  });

  it('is for finance staff only', async () => {
    expect(
      (await h.client('support').POST('/v1/ledger/manual-entries', { body: adjustment })).response
        .status,
    ).toBe(403);
    expect(
      (await h.client('svc-projects').POST('/v1/ledger/manual-entries', { body: adjustment }))
        .response.status,
    ).toBe(403);
    expect(
      (
        await h
          .client('support')
          .GET('/v1/ledger/balances', { params: { query: { account: 'funds_at_pa' } } })
      ).response.status,
    ).toBe(403);
    expect(VENDOR).toMatch(/^org_/);
  });
});
