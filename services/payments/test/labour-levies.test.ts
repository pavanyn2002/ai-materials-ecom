// Labour levies at Payments (plan TC-07; adaptability.md §4.3.1), against Postgres: while
// every levy is off a release posts exactly what it did; switched on, a levy is carried wherever it
// falls (refused when left out or priced without its scope), posts to `labour_levy_payable` under
// its own role, comes off the vendor's payout when the vendor bears it or is the platform's own
// expense when the platform does, replays without posting twice, and adds up per quarter for the
// board; a levy borne by the customer is held for Finance and never posts.
import { and, asc, eq, like } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { holds, postings, reconciliationBreaks } from '../src/db/schema';
import { trialBalance } from '../src/ledger/journal';
import {
  activePayee,
  balance,
  fundedHold,
  releaseHold,
  VENDOR,
  WORKED,
  type ReleaseBody,
} from './fixtures';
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
afterEach(async () => {
  expect(await trialBalance(h.service.db)).toBe(0n);
});

/** A minute of its own per test: the settings reader caches per minute and scope. */
const minute = (n: number) => h.clock.set(new Date(Date.UTC(2026, 9, 14, 9, n)));

/** A levy switched on from `from` with these values, as its dated two-person rows would. */
function levyOn(code: string, values: Record<string, unknown>, from = new Date(0)) {
  const scope = `head:${code}`;
  const all: Record<string, unknown> = {
    'tax.labour_levy.enabled': true,
    'tax.labour_levy.rate_bps': 100,
    'tax.labour_levy.base': 'taxable_value',
    'tax.labour_levy.service_codes': [],
    'tax.labour_levy.states': [],
    'tax.labour_levy.individuals_only': false,
    ...values,
  };
  for (const [key, value] of Object.entries(all)) h.settings.rows.push({ key, value, from, scope });
}

/** A hold for a project's milestone (or another purpose): funded, then marked as Projects' one. */
async function heldFor(purpose: 'milestone' | 'quick_job' | 'order' = 'milestone') {
  const { hold } = await fundedHold(h, 11_800_000n);
  await h.service.db.update(holds).set({ purpose }).where(eq(holds.id, hold.id));
  return hold.id;
}

const body = (extra: object) => ({ ...WORKED, ...extra }) as unknown as ReleaseBody;
/** BOCW cess at 1% of the worked example's taxable ₹1,00,000, deducted from the vendor. */
const BOCW = {
  head: 'BOCW_CESS',
  basePaise: '10000000',
  rateBps: '100',
  amountPaise: '100000',
  bearer: 'vendor',
};
const CONSTRUCTION = { serviceCode: 'residential_construction', payeeIndividual: false };

/** Every labour levy posting there is, by account. */
const levyPostings = () =>
  h.service.db
    .select({ account: postings.accountCode, role: postings.lineRole, paise: postings.amountPaise })
    .from(postings)
    .where(like(postings.lineRole, 'lab:%'))
    .orderBy(asc(postings.accountCode));

describe('every levy off (as shipped)', () => {
  it('posts a release exactly as before: no levy line, the same payout', async () => {
    minute(1);
    await activePayee(h);
    const holdId = await heldFor();
    const res = await releaseHold(h, 'svc-projects', holdId, body({}));
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    expect(res.data?.payouts[0]?.amount.amountPaise).toBe('10560000');
    expect(await levyPostings()).toEqual([]);
    expect(await balance(h, 'labour_levy_payable', VENDOR)).toBe(0n);
    expect(await balance(h, 'labour_levy_expense', VENDOR)).toBe(0n);
  });

  it('refuses a levy that is not on', async () => {
    minute(2);
    await activePayee(h);
    const holdId = await heldFor();
    const res = await releaseHold(
      h,
      'svc-projects',
      holdId,
      body({ labourLevies: [BOCW], labourLevyScope: CONSTRUCTION }),
    );
    expect(res.error?.error.code).toBe('LABOUR_LEVY_NOT_IN_FORCE');
  });
});

describe('a levy the vendor bears, on', () => {
  it('is required where it falls, deducted from the payout and posted once', async () => {
    minute(3);
    levyOn('BOCW_CESS', {
      'tax.labour_levy.bearer': 'vendor',
      'tax.labour_levy.payout_kinds': ['milestone'],
      'tax.labour_levy.service_codes': ['residential_construction'],
    });
    await activePayee(h);
    const holdId = await heldFor();

    // Priced before it was on (no scope): price it again.
    const stale = await releaseHold(h, 'svc-projects', holdId, body({}));
    expect(stale.error?.error.code).toBe('LABOUR_LEVY_SCOPE_MISSING');
    // Priced with its scope but without the levy: refused, nothing under-collected.
    const missing = await releaseHold(
      h,
      'svc-projects',
      holdId,
      body({ labourLevyScope: CONSTRUCTION }),
    );
    expect(missing.error?.error.code).toBe('LABOUR_LEVY_MISSING');
    // A wrong amount or bearer is refused.
    const wrong = await releaseHold(
      h,
      'svc-projects',
      holdId,
      body({ labourLevies: [{ ...BOCW, amountPaise: '99999' }], labourLevyScope: CONSTRUCTION }),
    );
    expect(wrong.error?.error.code).toBe('BREAKDOWN_INVALID_LINE');
    const borne = await releaseHold(
      h,
      'svc-projects',
      holdId,
      body({ labourLevies: [{ ...BOCW, bearer: 'platform' }], labourLevyScope: CONSTRUCTION }),
    );
    expect(borne.error?.error.code).toBe('BREAKDOWN_INVALID_LINE');

    const sent = body({ labourLevies: [BOCW], labourLevyScope: CONSTRUCTION });
    const res = await releaseHold(h, 'svc-projects', holdId, sent);
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    // ₹1,05,600 less 1% of the taxable value.
    expect(res.data?.payouts[0]?.amount.amountPaise).toBe('10460000');
    expect(await balance(h, 'labour_levy_payable', VENDOR)).toBe(100_000n);
    expect(await balance(h, 'labour_levy_expense', VENDOR)).toBe(0n);

    // The same release again replays: nothing posted twice.
    const again = await releaseHold(h, 'svc-projects', holdId, sent);
    expect(again.response.status).toBe(200);
    expect(again.data?.payouts.map((p) => p.id)).toEqual(res.data?.payouts.map((p) => p.id));
    expect(await balance(h, 'labour_levy_payable', VENDOR)).toBe(100_000n);
    expect(await levyPostings()).toEqual([
      { account: 'labour_levy_payable', role: 'lab:BOCW_CESS', paise: -100_000n },
    ]);

    // The vendor's statement shows it as a deduction of its own, and its net after it.
    const statement = await h.client('svc-core-api').GET('/v1/parties/{partyRef}/statement', {
      params: { path: { partyRef: VENDOR }, query: { month: '2026-10' } },
    });
    expect(statement.data?.releases[0], JSON.stringify(statement.error)).toMatchObject({
      withholdings: expect.arrayContaining([
        expect.objectContaining({
          head: 'BOCW_CESS',
          amount: expect.objectContaining({ amountPaise: '100000' }),
        }),
      ]),
      net: expect.objectContaining({ amountPaise: '10460000' }),
    });
  });

  it('does not fall on a service it is not scoped to, and must then be left out', async () => {
    minute(4);
    levyOn('BOCW_CESS', {
      'tax.labour_levy.bearer': 'vendor',
      'tax.labour_levy.payout_kinds': ['milestone'],
      'tax.labour_levy.service_codes': ['residential_construction'],
    });
    await activePayee(h);
    const holdId = await heldFor();
    const interiors = { serviceCode: 'residential_interiors', payeeIndividual: false };
    const extra = await releaseHold(
      h,
      'svc-projects',
      holdId,
      body({ labourLevies: [BOCW], labourLevyScope: interiors }),
    );
    expect(extra.error?.error.code).toBe('BREAKDOWN_INVALID_LINE');
    const res = await releaseHold(h, 'svc-projects', holdId, body({ labourLevyScope: interiors }));
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    expect(res.data?.payouts[0]?.amount.amountPaise).toBe('10560000');
    expect(await balance(h, 'labour_levy_payable', VENDOR)).toBe(0n);
  });

  it('leaves a payout kind it does not cover untouched (a seller order)', async () => {
    minute(5);
    levyOn('BOCW_CESS', {
      'tax.labour_levy.bearer': 'vendor',
      'tax.labour_levy.payout_kinds': ['milestone'],
    });
    await activePayee(h);
    const holdId = await heldFor('order');
    const res = await releaseHold(h, 'svc-projects', holdId, body({}));
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    expect(await balance(h, 'labour_levy_payable', VENDOR)).toBe(0n);
  });
});

describe('a levy the platform bears, on', () => {
  it('leaves the payout as it was and books the platform’s expense, in its state only', async () => {
    minute(6);
    levyOn('KA_GIG_WELFARE', {
      'tax.labour_levy.bearer': 'platform',
      'tax.labour_levy.payout_kinds': ['quick_job'],
      'tax.labour_levy.states': ['29'],
      'tax.labour_levy.individuals_only': true,
    });
    await activePayee(h);
    const gig = { serviceCode: 'home_maintenance', payeeIndividual: true };
    const fee = {
      head: 'KA_GIG_WELFARE',
      basePaise: '10000000',
      rateBps: '100',
      amountPaise: '100000',
      bearer: 'platform',
    };

    // Work in Tamil Nadu: not Karnataka's levy.
    const tn = await heldFor('quick_job');
    const outside = await releaseHold(
      h,
      'svc-projects',
      tn,
      body({ customerStateCode: '33', labourLevyScope: gig }),
    );
    expect(outside.response.status, JSON.stringify(outside.error)).toBe(200);

    const ka = await heldFor('quick_job');
    const res = await releaseHold(
      h,
      'svc-projects',
      ka,
      body({ customerStateCode: '29', labourLevies: [fee], labourLevyScope: gig }),
    );
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    expect(res.data?.payouts[0]?.amount.amountPaise).toBe('10560000');
    expect(await balance(h, 'labour_levy_payable', VENDOR)).toBe(100_000n);
    expect(await balance(h, 'labour_levy_expense', VENDOR)).toBe(100_000n);

    // The quarter's input for the board: per payee, reconciled with the postings.
    const report = await h.client('finance-1').GET('/v1/tax/labour-levies', {
      params: { query: { fy: '2026-27', quarter: 3 } },
    } as never);
    const levies = (report.data as { levies: unknown[] } | undefined)?.levies;
    expect(levies).toEqual([
      expect.objectContaining({
        head: 'KA_GIG_WELFARE',
        payees: [
          expect.objectContaining({
            partyRef: VENDOR,
            releases: 1,
            amount: expect.objectContaining({ amountPaise: '100000' }),
          }),
        ],
        vendorBorne: expect.objectContaining({ amountPaise: '0' }),
        platformBorne: expect.objectContaining({ amountPaise: '100000' }),
        reconciled: true,
      }),
    ]);
  });
});

describe('a levy Payments cannot place', () => {
  it('is held for Finance when borne by the customer, and posts nothing', async () => {
    minute(7);
    levyOn('BOCW_CESS', {
      'tax.labour_levy.bearer': 'customer',
      'tax.labour_levy.payout_kinds': ['milestone'],
    });
    await activePayee(h);
    const holdId = await heldFor();
    const res = await releaseHold(h, 'svc-projects', holdId, body({}));
    expect(res.error?.error.code).toBe('WITHHOLDING_HEAD_UNKNOWN');
    const breaks = await h.service.db
      .select()
      .from(reconciliationBreaks)
      .where(
        and(
          eq(reconciliationBreaks.holdId, holdId),
          eq(reconciliationBreaks.kind, 'WITHHOLDING_HEAD_UNKNOWN'),
        ),
      );
    expect(breaks).toHaveLength(1);
    expect(await balance(h, 'labour_levy_payable', VENDOR)).toBe(0n);
  });
});
