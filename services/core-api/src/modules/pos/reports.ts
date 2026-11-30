// The POS's reports (docs/design/seller-pos.md §4.2, §4.3): what the day-end and the GST rows
// read for one seller, handed to the pure aggregations in report-rules.ts.
import { AppError } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, eq, gte, inArray, lt, or } from 'drizzle-orm';
import type { PosBills } from './bills';
import { dayEnd, gstReport } from './report-rules';
import { istStart } from './rules';
import {
  posBills,
  posDevices,
  posNumberBlocks,
  posReturns,
  type PosBill,
  type PosBlock,
} from './schema';

const DAY_MS = 86_400_000;
/** A month of one seller's counter bills read at once; past it the report is refused. */
const MONTH_BILLS = 20_000;

const nextMonthStart = (month: string): Date => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return istStart(`${next}-01`);
};

export function createPosReports(deps: { db: Db; bills: PosBills }) {
  const { db, bills } = deps;

  /** Returns made in [from, to), with their bills; optionally of one shop's bills. */
  async function returnsBetween(sellerOrgId: string, from: Date, to: Date, locationId?: string) {
    const rets = await db
      .select()
      .from(posReturns)
      .where(
        and(
          eq(posReturns.sellerOrgId, sellerOrgId),
          gte(posReturns.createdAt, from),
          lt(posReturns.createdAt, to),
        ),
      );
    if (rets.length === 0) return [];
    const of = await db
      .select()
      .from(posBills)
      .where(inArray(posBills.id, [...new Set(rets.map((r) => r.billId))]));
    const byId = new Map(of.map((b) => [b.id, b]));
    return rets
      .map((ret) => ({ ret, bill: byId.get(ret.billId)! }))
      .filter(({ bill }) => !locationId || bill.locationId === locationId);
  }

  async function seqsOf(
    blockIds: readonly string[],
  ): Promise<Map<string, { seq: number; billedAt: Date }[]>> {
    const out = new Map<string, { seq: number; billedAt: Date }[]>();
    if (blockIds.length === 0) return out;
    const rows = await db
      .select({ blockId: posBills.blockId, seq: posBills.seq, billedAt: posBills.billedAt })
      .from(posBills)
      .where(inArray(posBills.blockId, [...blockIds]));
    for (const r of rows) out.set(r.blockId, [...(out.get(r.blockId) ?? []), r]);
    return out;
  }

  return {
    /** §4.2: a day (IST) at the seller's counters, or at one shop. */
    async dayEnd(sellerOrgId: string, date: string, locationId?: string) {
      const from = istStart(date);
      const to = new Date(from.getTime() + DAY_MS);
      const inShop = (b: PosBill) => !locationId || b.locationId === locationId;
      const day = (
        await db
          .select()
          .from(posBills)
          .where(
            and(
              eq(posBills.sellerOrgId, sellerOrgId),
              gte(posBills.billedAt, from),
              lt(posBills.billedAt, to),
            ),
          )
      ).filter(inShop);
      const settled = (
        await db
          .select()
          .from(posBills)
          .where(
            and(
              eq(posBills.sellerOrgId, sellerOrgId),
              gte(posBills.creditSettledAt, from),
              lt(posBills.creditSettledAt, to),
            ),
          )
      ).filter(inShop);
      const devices = await db
        .select()
        .from(posDevices)
        .where(
          and(
            eq(posDevices.sellerOrgId, sellerOrgId),
            ...(locationId ? [eq(posDevices.locationId, locationId)] : []),
          ),
        );
      const open: PosBlock[] = devices.length
        ? await db
            .select()
            .from(posNumberBlocks)
            .where(
              and(
                inArray(
                  posNumberBlocks.deviceId,
                  devices.map((d) => d.id),
                ),
                eq(posNumberBlocks.status, 'open'),
              ),
            )
        : [];
      const seqs = await seqsOf(open.map((b) => b.id));
      return dayEnd({
        date,
        bills: day,
        returns: await returnsBetween(sellerOrgId, from, to, locationId),
        settled,
        blocks: open.map((block) => ({
          block,
          seqs: (seqs.get(block.id) ?? []).map((s) => s.seq),
        })),
      });
    },

    /** §4.3: the month's GSTR-1 rows of the seller's counter sales. */
    async gst(sellerOrgId: string, month: string) {
      const from = istStart(`${month}-01`);
      const to = nextMonthStart(month);
      const monthBills = await db
        .select()
        .from(posBills)
        .where(
          and(
            eq(posBills.sellerOrgId, sellerOrgId),
            gte(posBills.billedAt, from),
            lt(posBills.billedAt, to),
          ),
        )
        .limit(MONTH_BILLS + 1);
      if (monthBills.length > MONTH_BILLS) {
        throw new AppError(
          'REPORT_TOO_LARGE',
          422,
          'This month has too many counter bills to show here.',
        );
      }
      const blockIds = new Set(monthBills.map((b) => b.blockId));
      const blocks = await db
        .select()
        .from(posNumberBlocks)
        .where(
          and(
            eq(posNumberBlocks.sellerOrgId, sellerOrgId),
            or(
              blockIds.size ? inArray(posNumberBlocks.id, [...blockIds]) : undefined,
              and(gte(posNumberBlocks.closedAt, from), lt(posNumberBlocks.closedAt, to)),
            ),
          ),
        );
      const seqs = await seqsOf(blocks.map((b) => b.id));
      return gstReport({
        month,
        bills: monthBills,
        returns: await returnsBetween(sellerOrgId, from, to),
        blocks: blocks.map((block) => {
          const all = seqs.get(block.id) ?? [];
          return {
            block,
            allSeqs: all.map((s) => s.seq),
            monthSeqs: all.filter((s) => s.billedAt >= from && s.billedAt < to).map((s) => s.seq),
          };
        }),
      });
    },

    /** A bill with its credit notes. */
    async bill(sellerOrgId: string, billId: string) {
      const bill = await bills.get(sellerOrgId, billId);
      return { bill, returns: await bills.returnsOf([bill.id]) };
    },
  };
}

export type PosReports = ReturnType<typeof createPosReports>;
