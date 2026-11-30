// A payee's monthly statement (docs/design/pro-app.md §4): the releases to it in an IST month
// with the breakdown each was released with, the payouts made in that month, and their totals.
// Read only; every figure comes from the breakdowns and payouts as stored.
import { AppError } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, eq, gte, lt, ne } from 'drizzle-orm';
import {
  holds,
  payouts,
  releaseBreakdowns,
  setOffRecoveries,
  setOffs,
  type PayoutStatus,
} from '../db/schema';
import { byCode, type LevyAmount } from '../invoices/levies';
import { breakdownFromWire } from './breakdown';
import { withholdingsOf, type Withholding } from './withholding';

const IST_OFFSET_MS = 330 * 60_000;
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** The UTC instants an IST month starts and ends at. */
export function istMonthRange(month: string): { from: Date; until: Date } {
  const match = MONTH.exec(month);
  if (!match) throw new AppError('MONTH_INVALID', 422, 'A month is YYYY-MM.');
  const year = Number(match[1]);
  const index = Number(match[2]) - 1;
  return {
    from: new Date(Date.UTC(year, index, 1) - IST_OFFSET_MS),
    until: new Date(Date.UTC(year, index + 1, 1) - IST_OFFSET_MS),
  };
}

export interface StatementRelease {
  holdId: string;
  purpose: string;
  purposeRef: string;
  releasedAt: Date;
  /** A part release's number on its hold (money-edges.md M1); null for the release of the rest. */
  part: number | null;
  /** What the payee supplied: the gross it is paid on. */
  grossPaise: bigint;
  commissionPaise: bigint;
  commissionGstPaise: bigint;
  tdsPaise: bigint;
  /** Why no TDS was deducted, when none was (194-O's ₹5 lakh threshold). */
  tdsExemptReason: string | null;
  tcsPaise: bigint;
  /** TCS as collected: CGST and SGST halves within a state, IGST across states (s.52). */
  tcsCgstPaise: bigint;
  tcsSgstPaise: bigint;
  tcsIgstPaise: bigint;
  /** The supply excluding GST: the base TCS and TDS are worked out on. */
  supplyTaxablePaise: bigint;
  /** The platform's fee released from the same hold (a seller order's freight), never the payee's. */
  platformFeePaise: bigint;
  platformFeeGstPaise: bigint;
  platformFeeDescription: string | null;
  /**
   * Each withholding head's amount (adaptability.md §4.3): TDS and TCS above are ECOM_TDS and
   * GST_TCS; a head added since is here only, as is a labour levy the payee bears (TC-07).
   */
  withholdings: Withholding[];
  /**
   * The supply's levies besides GST by code (adaptability.md §4.2, R3-16): a registered payee's
   * are in its gross; a s.9(5) supply's are {Brand}'s. [] without one.
   */
  levies: LevyAmount[];
  /** What the payee is owed: gross less commission, its GST and every head withheld. */
  netPaise: bigint;
}

export interface StatementPayout {
  id: string;
  holdId: string;
  amountPaise: bigint;
  status: PayoutStatus;
  transferRef: string | null;
  /** The bank's reference (UTR) of the credit, where the aggregator gave one (M3). */
  utr: string | null;
  createdAt: Date;
  settledAt: Date | null;
}

/** What a release's payout gave up to a refund the payee owed back (money-edges.md M2). */
export interface StatementSetOff {
  setOffId: string;
  /** The hold whose buyer was refunded after the payout. */
  holdId: string;
  /** The hold whose release paid it back. */
  recoveredFromHoldId: string;
  reason: string;
  amountPaise: bigint;
  recoveredAt: Date;
}

export function createStatements(db: Db) {
  return {
    async statement(partyRef: string, month: string) {
      const { from, until } = istMonthRange(month);
      const [released, paid, setOffRows] = await Promise.all([
        db
          .select({
            holdId: releaseBreakdowns.holdId,
            part: releaseBreakdowns.part,
            lines: releaseBreakdowns.lines,
            createdAt: releaseBreakdowns.createdAt,
            purpose: holds.purpose,
            purposeRef: holds.purposeRef,
          })
          .from(releaseBreakdowns)
          .innerJoin(holds, eq(holds.id, releaseBreakdowns.holdId))
          .where(
            and(
              eq(releaseBreakdowns.payeeRef, partyRef),
              // supplier-credit.md SC1: an order on the supplier's credit paid it nothing here.
              ne(holds.custody, 'supplier_credit'),
              gte(releaseBreakdowns.createdAt, from),
              lt(releaseBreakdowns.createdAt, until),
            ),
          )
          .orderBy(asc(releaseBreakdowns.createdAt)),
        db
          .select()
          .from(payouts)
          .where(
            and(
              eq(payouts.payeeRef, partyRef),
              gte(payouts.createdAt, from),
              lt(payouts.createdAt, until),
            ),
          )
          .orderBy(asc(payouts.createdAt)),
        db
          .select({ recovery: setOffRecoveries, setOff: setOffs })
          .from(setOffRecoveries)
          .innerJoin(setOffs, eq(setOffs.id, setOffRecoveries.setOffId))
          .where(
            and(
              eq(setOffRecoveries.payeeRef, partyRef),
              gte(setOffRecoveries.createdAt, from),
              lt(setOffRecoveries.createdAt, until),
            ),
          )
          .orderBy(asc(setOffRecoveries.createdAt)),
      ]);
      const releases: StatementRelease[] = released.map((r) => {
        const b = breakdownFromWire(r.lines);
        const tcs = b.tcsCgstPaise + b.tcsSgstPaise + b.tcsIgstPaise;
        // TC-07: a labour levy the vendor bears comes off its money as a head of its own; one the
        // platform bears is not the payee's and is not on its statement.
        const withholdings: Withholding[] = [
          ...withholdingsOf(b),
          ...(b.labourLevies ?? [])
            .filter((l) => l.bearer === 'vendor')
            .map((l) => ({
              head: l.head,
              basePaise: l.basePaise,
              rateBps: l.rateBps,
              amountPaise: l.amountPaise,
            })),
        ];
        // Today's two are the old fields; any other head comes off the payee's money too.
        const withheld = withholdings.reduce((sum, w) => sum + w.amountPaise, 0n);
        return {
          holdId: r.holdId,
          purpose: r.purpose,
          purposeRef: r.purposeRef,
          releasedAt: r.createdAt,
          part: r.part,
          grossPaise: b.supplyPaise,
          commissionPaise: b.commissionPaise,
          commissionGstPaise: b.commissionGstPaise,
          tdsPaise: b.tdsPaise,
          tdsExemptReason: b.tdsExemptReason ?? null,
          tcsPaise: tcs,
          tcsCgstPaise: b.tcsCgstPaise,
          tcsSgstPaise: b.tcsSgstPaise,
          tcsIgstPaise: b.tcsIgstPaise,
          supplyTaxablePaise: b.supplyTaxablePaise,
          platformFeePaise: b.platformFeePaise,
          platformFeeGstPaise: b.platformFeeGstPaise,
          platformFeeDescription: b.platformFeeDescription ?? null,
          withholdings,
          levies: b.levies ?? [],
          netPaise: b.supplyPaise - withheld - b.commissionPaise - b.commissionGstPaise,
        };
      });
      const payoutRows: StatementPayout[] = paid.map((p) => ({
        id: p.id,
        holdId: p.holdId,
        amountPaise: p.amountPaise,
        status: p.status,
        transferRef: p.providerTransferRef,
        utr: p.utr,
        createdAt: p.createdAt,
        settledAt: p.settledAt,
      }));
      const setOffLines: StatementSetOff[] = setOffRows.map(({ recovery, setOff }) => ({
        setOffId: setOff.id,
        holdId: setOff.holdId,
        recoveredFromHoldId: recovery.holdId,
        reason: setOff.reason,
        amountPaise: recovery.amountPaise,
        recoveredAt: recovery.createdAt,
      }));
      const sum = <T>(rows: readonly T[], pick: (row: T) => bigint) =>
        rows.reduce((total, row) => total + pick(row), 0n);
      // The month's amount by head, in the order the heads first appear.
      const byHead = new Map<string, bigint>();
      for (const w of releases.flatMap((r) => r.withholdings)) {
        byHead.set(w.head, (byHead.get(w.head) ?? 0n) + w.amountPaise);
      }
      return {
        partyRef,
        month,
        releases,
        payouts: payoutRows,
        setOffs: setOffLines,
        totals: {
          grossPaise: sum(releases, (r) => r.grossPaise),
          commissionPaise: sum(releases, (r) => r.commissionPaise),
          commissionGstPaise: sum(releases, (r) => r.commissionGstPaise),
          tdsPaise: sum(releases, (r) => r.tdsPaise),
          tcsPaise: sum(releases, (r) => r.tcsPaise),
          platformFeePaise: sum(releases, (r) => r.platformFeePaise + r.platformFeeGstPaise),
          withholdings: [...byHead].map(([head, amountPaise]) => ({ head, amountPaise })),
          /** The month's levies by code (R3-16); [] without one. */
          levies: byCode(releases.flatMap((r) => r.levies)),
          netPaise: sum(releases, (r) => r.netPaise),
          /** M2: what the month's payouts gave up to refunds owed back. */
          setOffPaise: sum(setOffLines, (s) => s.amountPaise),
          paidOutPaise: sum(
            payoutRows.filter((p) => p.status === 'settled'),
            (p) => p.amountPaise,
          ),
          inTransitPaise: sum(
            payoutRows.filter((p) => p.status === 'pending' || p.status === 'instructed'),
            (p) => p.amountPaise,
          ),
          failedPaise: sum(
            payoutRows.filter((p) => p.status === 'failed'),
            (p) => p.amountPaise,
          ),
        },
      };
    },
  };
}

export type Statements = ReturnType<typeof createStatements>;
