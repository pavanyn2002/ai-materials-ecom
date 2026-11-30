// Withholding heads at Payments (docs/design/adaptability.md §4.3, §13; R3-17), against Postgres:
// a head the register adds withholds from its date, posts under its own role and is reported as a
// head of its own while 194-O and GSTR-8 stay as they were; an unknown head is held for Finance
// and never posts; the totals by head are backfilled from the stored breakdowns exactly as the
// releases add them, and today's two equal the old year totals.
import { readFileSync } from 'node:fs';
import { newId } from '@platform/kernel';
import { and, asc, eq, like, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  holds,
  partyFyTotals,
  postings,
  reconciliationBreaks,
  releaseBreakdowns,
  withholdingTotals,
} from '../src/db/schema';
import { trialBalance } from '../src/ledger/journal';
import { recomputeWithholdingTotals } from '../src/releases/withholding-totals';
import {
  activePayee,
  balance,
  eventTypes,
  fundedHold,
  releaseHold,
  VENDOR,
  VENDOR_9_5,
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

/** Today's two heads of the worked example, as core-api now sends them. */
const TODAY = [
  { head: 'ECOM_TDS', basePaise: '10000000', rateBps: '10', amountPaise: '10000' },
  {
    head: 'GST_TCS',
    basePaise: '10000000',
    rateBps: '50',
    amountPaise: '50000',
    cgstPaise: '0',
    sgstPaise: '0',
    igstPaise: '50000',
  },
];
/** A state's TDS on platform payouts, 1% of the taxable value. */
const STATE = { head: 'STATE_TDS', basePaise: '10000000', rateBps: '100', amountPaise: '100000' };
const withHeads = (withholdings: object[]) =>
  ({ ...WORKED, withholdings }) as unknown as ReleaseBody;

/** The register adds STATE_TDS from `from` (a rule pack's rows), posted to the heads' account. */
function stateHeadFrom(from: Date, accounts: string[] = ['withholding_payable']) {
  const scope = 'head:STATE_TDS';
  h.settings.rows.push(
    { key: 'tax.withholding.heads', value: ['ECOM_TDS', 'GST_TCS', 'STATE_TDS'], from },
    { key: 'tax.withholding.computation', value: 'rate_on_gross_with_pan', from, scope },
    { key: 'tax.withholding.exemption', value: 'none', from, scope },
    { key: 'tax.withholding.applies_to', value: ['goods', 'services'], from, scope },
    { key: 'tax.withholding.ledger_accounts', value: accounts, from, scope },
  );
}

/**
 * A minute no other test reads (the settings reader caches values per minute and scope, across
 * tests, and every test starts at the same instant): a test that puts a row in force before now,
 * or takes a key away, starts on a minute of its own, after START (2026-10-13 06:00Z) and before
 * any minute another test sets, so the register's answer is the one it set up, not a cached one.
 */
function freshMinute(n: number) {
  h.clock.set(new Date(Date.UTC(2026, 9, 13, 8, n)));
}

const holdRow = async (id: string) =>
  (await h.service.db.select().from(holds).where(eq(holds.id, id)))[0];
const heldBreaks = (holdId: string) =>
  h.service.db
    .select()
    .from(reconciliationBreaks)
    .where(
      and(
        eq(reconciliationBreaks.holdId, holdId),
        eq(reconciliationBreaks.kind, 'WITHHOLDING_HEAD_UNKNOWN'),
      ),
    );
const totals = () =>
  h.service.db
    .select({
      payeeRef: withholdingTotals.payeeRef,
      financialYear: withholdingTotals.financialYear,
      head: withholdingTotals.head,
      grossPaise: withholdingTotals.grossPaise,
      basePaise: withholdingTotals.basePaise,
      withheldPaise: withholdingTotals.withheldPaise,
    })
    .from(withholdingTotals)
    .orderBy(asc(withholdingTotals.payeeRef), asc(withholdingTotals.head));

describe('a new head in force from its date', () => {
  it('withholds from its date, posts under its own role and reports separately', async () => {
    await activePayee(h);
    const inForce = new Date('2026-10-20T00:00:00+05:30');
    stateHeadFrom(inForce);

    // Before its date it is not a head: a release naming it is held; today's two release.
    const early = await fundedHold(h, 11_800_000n);
    const held = await releaseHold(h, 'svc-projects', early.hold.id, withHeads([...TODAY, STATE]));
    expect(held.error?.error.code).toBe('WITHHOLDING_HEAD_UNKNOWN');
    expect(await heldBreaks(early.hold.id)).toHaveLength(1);
    const before = await releaseHold(h, 'svc-projects', early.hold.id, withHeads(TODAY));
    expect(before.response.status, JSON.stringify(before.error)).toBe(200);

    // From its date it applies: leaving it out is refused, so nothing is under-withheld.
    h.clock.set(new Date('2026-10-25T06:00:00.000Z'));
    const late = await fundedHold(h, 11_800_000n);
    const missing = await releaseHold(h, 'svc-projects', late.hold.id, withHeads(TODAY));
    expect(missing.error?.error.code).toBe('WITHHOLDING_HEAD_MISSING');
    const res = await releaseHold(h, 'svc-projects', late.hold.id, withHeads([...TODAY, STATE]));
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    expect(res.data?.payouts[0]?.amount.amountPaise).toBe('10460000');

    // Its own account and role; today's accounts carry only today's heads.
    expect(await balance(h, 'withholding_payable', VENDOR)).toBe(100_000n);
    expect(await balance(h, 'tds_194o_payable', VENDOR)).toBe(20_000n);
    expect(await balance(h, 'gst_tcs_igst_payable', VENDOR)).toBe(100_000n);
    const roles = await h.service.db
      .select({ role: postings.lineRole, amount: postings.amountPaise })
      .from(postings)
      .where(like(postings.lineRole, 'wh:%'));
    expect(roles).toEqual([{ role: 'wh:STATE_TDS', amount: -100_000n }]);

    // The year by head; today's two equal the old totals.
    const [old] = await h.service.db.select().from(partyFyTotals);
    expect(old).toMatchObject({ grossPaise: 23_600_000n, tdsPaise: 20_000n, tcsPaise: 100_000n });
    expect(await totals()).toEqual([
      {
        payeeRef: VENDOR,
        financialYear: '2026-27',
        head: 'ECOM_TDS',
        grossPaise: 23_600_000n,
        basePaise: 20_000_000n,
        withheldPaise: 20_000n,
      },
      {
        payeeRef: VENDOR,
        financialYear: '2026-27',
        head: 'GST_TCS',
        grossPaise: 23_600_000n,
        basePaise: 20_000_000n,
        withheldPaise: 100_000n,
      },
      {
        payeeRef: VENDOR,
        financialYear: '2026-27',
        head: 'STATE_TDS',
        grossPaise: 11_800_000n,
        basePaise: 10_000_000n,
        withheldPaise: 100_000n,
      },
    ]);
    const summary = await h.client('svc-projects').GET('/v1/parties/{partyRef}/tax-summary', {
      params: { path: { partyRef: VENDOR } },
    });
    expect(summary.data).toMatchObject({
      tds: { amountPaise: '20000' },
      tcs: { amountPaise: '100000' },
    });
    expect(
      (summary.data as { withholdings?: { head: string }[] }).withholdings?.map((w) => w.head),
    ).toEqual(['ECOM_TDS', 'GST_TCS', 'STATE_TDS']);

    // The returns: each head on its own, reconciled; 194-O and GSTR-8 as they were.
    const finance = h.client('finance-1');
    const byHead = await (
      finance as unknown as {
        GET: (
          path: string,
          init: object,
        ) => Promise<{
          data?: {
            heads: {
              head: string;
              reported: { amountPaise: string };
              reconciled: boolean;
              payees: { partyRef: string; withheld: { amountPaise: string } }[];
            }[];
          };
        }>;
      }
    ).GET('/v1/tax/withholdings', { params: { query: { month: '2026-10' } } });
    expect(byHead.data?.heads.map((r) => [r.head, r.reported.amountPaise, r.reconciled])).toEqual([
      ['ECOM_TDS', '20000', true],
      ['GST_TCS', '100000', true],
      ['STATE_TDS', '100000', true],
    ]);
    expect(byHead.data?.heads[2]?.payees).toMatchObject([
      { partyRef: VENDOR, withheld: { amountPaise: '100000' } },
    ]);
    const tds = await finance.GET('/v1/tax/tds-194o', {
      params: { query: { fy: '2026-27', quarter: 3 } },
    });
    expect(tds.data).toMatchObject({ reportedTds: { amountPaise: '20000' }, reconciled: true });
    const gstr8 = await finance.GET('/v1/tax/gstr8', { params: { query: { month: '2026-10' } } });
    expect(gstr8.data).toMatchObject({ reportedTcs: { amountPaise: '100000' }, reconciled: true });

    // The payee's statement: each release's heads, and the new head off its net.
    const statement = await h.client('svc-core-api').GET('/v1/parties/{partyRef}/statement', {
      params: { path: { partyRef: VENDOR }, query: { month: '2026-10' } },
    });
    const releases = statement.data?.releases ?? [];
    expect(releases.map((r) => r.net.amountPaise)).toEqual(['10560000', '10460000']);
    const heads = (r: unknown) =>
      (r as { withholdings: { head: string; amount: { amountPaise: string } }[] }).withholdings.map(
        (w) => [w.head, w.amount.amountPaise],
      );
    expect(heads(releases[1])).toEqual([
      ['ECOM_TDS', '10000'],
      ['GST_TCS', '50000'],
      ['STATE_TDS', '100000'],
    ]);
    expect(heads(statement.data?.totals)).toEqual([
      ['ECOM_TDS', '20000'],
      ['GST_TCS', '100000'],
      ['STATE_TDS', '100000'],
    ]);
  });
});

describe('a head Payments cannot post (§13)', () => {
  it('is held for Finance once, and nothing of the release posts', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    const ghost = { ...STATE, head: 'GHOST_TDS' };
    for (let i = 0; i < 2; i += 1) {
      const res = await releaseHold(h, 'svc-projects', hold.id, withHeads([...TODAY, ghost]));
      expect(res.error?.error.code).toBe('WITHHOLDING_HEAD_UNKNOWN');
    }
    const breaks = await heldBreaks(hold.id);
    expect(breaks).toHaveLength(1);
    expect(breaks[0]).toMatchObject({ status: 'open', amountPaise: 100_000n });
    expect(breaks[0]?.note).toMatch(/GHOST_TDS/);
    expect(await holdRow(hold.id)).toMatchObject({ status: 'held' });
    expect(
      await h.service.db
        .select()
        .from(releaseBreakdowns)
        .where(eq(releaseBreakdowns.holdId, hold.id)),
    ).toEqual([]);
    expect(
      await h.service.db.select().from(postings).where(like(postings.lineRole, 'wh:%')),
    ).toEqual([]);

    // Nor is it scheduled for an automatic release.
    const scheduled = await h.client('svc-projects').PATCH('/v1/holds/{holdId}/auto-release', {
      params: { path: { holdId: hold.id } },
      body: {
        autoReleaseAt: new Date(h.clock.now().getTime() + 86_400_000).toISOString(),
        breakdown: withHeads([...TODAY, ghost]) as unknown as typeof WORKED,
      },
    });
    expect(scheduled.error?.error.code).toBe('WITHHOLDING_HEAD_UNKNOWN');
  });

  it('is held when the register names an account no head may post to', async () => {
    freshMinute(1);
    await activePayee(h);
    stateHeadFrom(new Date('2026-10-01T00:00:00+05:30'), ['commission_revenue']);
    const { hold } = await fundedHold(h, 11_800_000n);
    const res = await releaseHold(h, 'svc-projects', hold.id, withHeads([...TODAY, STATE]));
    expect(res.error?.error.code).toBe('WITHHOLDING_HEAD_UNKNOWN');
    expect((await heldBreaks(hold.id))[0]?.note).toMatch(/ledger accounts/);
    expect(await balance(h, 'commission_revenue', VENDOR)).toBe(0n);
  });
});

describe('the totals by head (0029)', () => {
  it('are backfilled from the stored breakdowns exactly as the releases add them', async () => {
    await activePayee(h);
    await activePayee(h, VENDOR_9_5, 'unregistered');
    stateHeadFrom(new Date('2026-10-20T00:00:00+05:30'));
    // A release sent before heads (before STATE_TDS: after it, one would be refused as
    // missing it), one with heads, and an unregistered payee's, to which STATE_TDS does not apply.
    const first = await fundedHold(h, 11_800_000n);
    expect((await releaseHold(h, 'svc-projects', first.hold.id, WORKED)).response.status).toBe(200);
    h.clock.set(new Date('2026-10-25T06:00:00.000Z'));
    const refused = await fundedHold(h, 11_800_000n);
    expect((await releaseHold(h, 'svc-projects', refused.hold.id, WORKED)).error?.error.code).toBe(
      'WITHHOLDING_HEAD_MISSING',
    );
    const second = await fundedHold(h, 11_800_000n);
    const withState = await releaseHold(
      h,
      'svc-projects',
      second.hold.id,
      withHeads([...TODAY, STATE]),
    );
    expect(withState.response.status, JSON.stringify(withState.error)).toBe(200);
    const third = await fundedHold(h, 1_180_000n);
    const unregistered = await releaseHold(h, 'svc-projects', third.hold.id, {
      payeeRef: VENDOR_9_5,
      payeeKind: 'vendor',
      gstClassification: 'unregistered',
      supplyPaise: '1000000',
      gst95Paise: '180000',
      commissionPaise: '100000',
      commissionGstPaise: '18000',
      tdsPaise: '1000',
    });
    expect(unregistered.response.status, JSON.stringify(unregistered.error)).toBe(200);

    const live = await totals();
    expect(live.map((t) => [t.payeeRef, t.head])).toEqual([
      [VENDOR, 'ECOM_TDS'],
      [VENDOR, 'GST_TCS'],
      [VENDOR, 'STATE_TDS'],
      [VENDOR_9_5, 'ECOM_TDS'],
    ]);
    // Today's two are the old year totals, payee by payee.
    for (const old of await h.service.db.select().from(partyFyTotals)) {
      const of = (head: string) => live.find((t) => t.payeeRef === old.partyRef && t.head === head);
      expect(of('ECOM_TDS')).toMatchObject({
        grossPaise: old.grossPaise,
        withheldPaise: old.tdsPaise,
      });
      expect(of('GST_TCS')?.withheldPaise ?? 0n).toBe(old.tcsPaise);
    }

    // The migration's backfill, run on these breakdowns, gives the same rows.
    const migration = readFileSync(
      new URL('../migrations/0029_withholding_heads.sql', import.meta.url),
      'utf8',
    );
    const backfill = migration
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .find((s) => s.startsWith('INSERT INTO "withholding_totals"'));
    expect(backfill).toBeDefined();
    await h.service.db.execute(sql`truncate withholding_totals`);
    await h.service.db.execute(sql.raw(backfill!));
    expect(await totals()).toEqual(live);
  });
});

// --- R3-17 review ----------------------------------------------------------------------------

const DAY = 86_400_000;
const schedule = (holdId: string, at: Date, breakdown: ReleaseBody = WORKED) =>
  h.client('svc-projects').PATCH('/v1/holds/{holdId}/auto-release', {
    params: { path: { holdId } },
    body: { autoReleaseAt: at.toISOString(), breakdown },
  });
/** Finance's run of the IST day the clock is in, the next morning. */
async function runToday() {
  const runDate = new Date(h.clock.now().getTime() + 330 * 60_000).toISOString().slice(0, 10);
  h.clock.set(new Date(Date.parse(`${runDate}T07:00:00+05:30`) + DAY));
  return h.client('finance-1').POST('/v1/reconciliation/run', { body: { runDate } });
}
const breaksOfKind = (kind: 'WITHHOLDING_HEAD_UNKNOWN' | 'WITHHOLDING_TOTALS_DIFFER') =>
  h.service.db.select().from(reconciliationBreaks).where(eq(reconciliationBreaks.kind, kind));

describe('Payments deployed before core-api has the heads', () => {
  it('releases and auto-releases a breakdown sent before heads while the key is unknown', async () => {
    freshMinute(2);
    await activePayee(h);
    h.settings.unknownKeys.push('tax.withholding.heads');
    const now = await fundedHold(h, 11_800_000n);
    const res = await releaseHold(h, 'svc-projects', now.hold.id, WORKED);
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    expect(res.data?.payouts[0]?.amount.amountPaise).toBe('10560000');
    expect(await balance(h, 'tds_194o_payable', VENDOR)).toBe(10_000n);
    expect(await balance(h, 'gst_tcs_igst_payable', VENDOR)).toBe(50_000n);

    // The auto-release job does not park it either.
    const later = await fundedHold(h, 11_800_000n);
    expect((await schedule(later.hold.id, h.clock.now())).response.status).toBe(200);
    expect(await h.services.releases.releaseDue()).toBe(1);
    expect(await holdRow(later.hold.id)).toMatchObject({
      status: 'releasing',
      autoReleaseError: null,
    });

    // A breakdown sent with heads needs the list: it fails closed.
    const sent = await fundedHold(h, 11_800_000n);
    const withList = await releaseHold(h, 'svc-projects', sent.hold.id, withHeads(TODAY));
    expect(withList.response.status).toBe(503);
    expect(withList.error?.error.code).toBe('SETTINGS_UNAVAILABLE');
  });

  it('releases a breakdown sent before heads while the key has no row yet (before its seed)', async () => {
    freshMinute(3);
    await activePayee(h);
    h.settings.missingKeys.push('tax.withholding.heads');
    const { hold } = await fundedHold(h, 11_800_000n);
    const res = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    expect(await balance(h, 'tds_194o_payable', VENDOR)).toBe(10_000n);
    const sent = await fundedHold(h, 11_800_000n);
    const withList = await releaseHold(h, 'svc-projects', sent.hold.id, withHeads(TODAY));
    expect(withList.error?.error.code).toBe('SETTING_MISSING');
  });
});

describe('a held head’s break', () => {
  const ghost = { ...STATE, head: 'GHOST_TDS' };

  it('is opened once however many releases race to open it', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    const all = await Promise.all(
      Array.from({ length: 5 }, () =>
        releaseHold(h, 'svc-projects', hold.id, withHeads([...TODAY, ghost])),
      ),
    );
    expect(all.map((r) => r.error?.error.code)).toEqual(
      Array.from({ length: 5 }, () => 'WITHHOLDING_HEAD_UNKNOWN'),
    );
    expect(await heldBreaks(hold.id)).toHaveLength(1);
  });

  it('is not opened for a hold that does not exist or is not held', async () => {
    await activePayee(h);
    const missing = await releaseHold(
      h,
      'svc-projects',
      newId('hold'),
      withHeads([...TODAY, ghost]),
    );
    expect(missing.error?.error.code).toBe('NOT_FOUND');
    const { hold } = await fundedHold(h, 11_800_000n);
    expect((await releaseHold(h, 'svc-projects', hold.id, WORKED)).response.status).toBe(200);
    const late = await schedule(
      hold.id,
      new Date(h.clock.now().getTime() + DAY),
      withHeads([...TODAY, ghost]),
    );
    expect(late.error?.error.code).toBe('WITHHOLDING_HEAD_UNKNOWN');
    expect(await breaksOfKind('WITHHOLDING_HEAD_UNKNOWN')).toEqual([]);
  });

  it('is announced by the next daily run, as every break opened outside a run', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    await releaseHold(h, 'svc-projects', hold.id, withHeads([...TODAY, ghost]));
    const run = await runToday();
    expect(run.response.status, JSON.stringify(run.error)).toBe(200);
    expect((await heldBreaks(hold.id))[0]).toMatchObject({ status: 'open', runId: run.data?.id });
    expect(await eventTypes(h)).toContain('payments.reconciliation.break_found.v1');
  });

  it('is closed when the hold is later released', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    await releaseHold(h, 'svc-projects', hold.id, withHeads([...TODAY, ghost]));
    expect((await heldBreaks(hold.id))[0]?.status).toBe('open');
    const res = await releaseHold(h, 'svc-projects', hold.id, withHeads(TODAY));
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    const [closed] = await heldBreaks(hold.id);
    expect(closed).toMatchObject({ status: 'explained', resolvedBy: expect.any(String) });
    expect(closed?.resolvedAt).not.toBeNull();
    expect(closed?.note).toMatch(/GHOST_TDS[\s\S]*Closed: the hold was released/);
  });
});

describe('an auto-release rescheduled with a head not read', () => {
  it('waits for the next run instead of parking the hold', async () => {
    // Minutes 4 and 6: it moves two minutes on.
    freshMinute(4);
    await activePayee(h);
    await activePayee(h, VENDOR_9_5, 'unregistered');
    stateHeadFrom(new Date('2026-10-01T00:00:00+05:30'));
    // STATE_TDS applies to the registered vendor's release only; this stored wire names it.
    const other = await fundedHold(h, 11_800_000n);
    const later = new Date(h.clock.now().getTime() + 7 * DAY);
    const scheduled = await schedule(other.hold.id, later, withHeads([...TODAY, STATE]));
    expect(scheduled.response.status, JSON.stringify(scheduled.error)).toBe(200);
    const stateWire = (await holdRow(other.hold.id))?.scheduledBreakdown;

    const { hold } = await fundedHold(h, 11_800_000n);
    const unregistered = {
      payeeRef: VENDOR_9_5,
      payeeKind: 'vendor',
      gstClassification: 'unregistered',
      supplyPaise: '10000000',
      gst95Paise: '1800000',
      commissionPaise: '1000000',
      commissionGstPaise: '180000',
      tdsPaise: '10000',
    } as unknown as ReleaseBody;
    expect((await schedule(hold.id, h.clock.now(), unregistered)).response.status).toBe(200);

    // Projects reschedules (to the STATE_TDS breakdown) while the job reads the register.
    h.clock.advance(2 * 60_000);
    h.settings.onCall = async () => {
      await h.service.pool.query('update holds set scheduled_breakdown = $1 where id = $2', [
        JSON.stringify(stateWire),
        hold.id,
      ]);
    };
    expect(await h.services.releases.releaseDue()).toBe(0);
    expect(await holdRow(hold.id)).toMatchObject({ status: 'held', autoReleaseError: null });

    h.settings.onCall = undefined;
    expect(await h.services.releases.releaseDue()).toBe(1);
    expect((await holdRow(hold.id))?.status).toBe('releasing');
    expect(await balance(h, 'withholding_payable', VENDOR)).toBe(100_000n);
  });
});

describe('the totals by head, re-derived', () => {
  it('are written again from the stored breakdowns, as often as asked', async () => {
    await activePayee(h);
    for (const body of [WORKED, withHeads(TODAY)]) {
      const { hold } = await fundedHold(h, 11_800_000n);
      expect((await releaseHold(h, 'svc-projects', hold.id, body)).response.status).toBe(200);
    }
    const live = await totals();
    // A release an older instance posted adds to party_fy_totals only.
    await h.service.db.execute(sql`delete from withholding_totals where head = 'ECOM_TDS'`);
    expect(await recomputeWithholdingTotals(h.service.db, '2026-27')).toBe(2);
    expect(await totals()).toEqual(live);
    expect(await recomputeWithholdingTotals(h.service.db, '2026-27')).toBe(2);
    expect(await totals()).toEqual(live);
    // Another year's rows are left as they are.
    expect(await recomputeWithholdingTotals(h.service.db, '2025-26')).toBe(0);
    expect(await totals()).toEqual(live);
  });

  it('are recomputed by the daily run, which opens a break when the year totals differ', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    expect((await releaseHold(h, 'svc-projects', hold.id, WORKED)).response.status).toBe(200);
    const live = await totals();

    // An older instance's release: ECOM_TDS behind. The run recomputes the year, no break.
    await h.service.db.execute(
      sql`update withholding_totals set withheld_paise = 0 where head = 'ECOM_TDS'`,
    );
    expect((await runToday()).response.status).toBe(200);
    expect(await totals()).toEqual(live);
    expect(await breaksOfKind('WITHHOLDING_TOTALS_DIFFER')).toEqual([]);

    // The year totals themselves off: recomputing cannot settle it, so Finance has it, once.
    await h.service.db.execute(sql`update party_fy_totals set tds_paise = tds_paise + 5`);
    expect((await runToday()).response.status).toBe(200);
    expect((await runToday()).response.status).toBe(200);
    expect(await totals()).toEqual(live);
    const found = await breaksOfKind('WITHHOLDING_TOTALS_DIFFER');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ status: 'open', amountPaise: 5n });
    expect(found[0]?.note).toMatch(/TDS 10005, ECOM_TDS 10000/);
  });
});
