// A payee's year by withholding head (`withholding_totals`, adaptability.md §4.3) is derived from
// the stored breakdowns: `withholding_totals_of(year)` (migration 0030) computes a year's rows,
// which the backfill inserted and a recompute writes again. Releases add to it as they post; one
// an older instance posted (between 0030 and the cutover) adds to `party_fy_totals` only, which
// the daily run sees as today's two heads disagreeing with the year totals, and recomputes.
import type { Db, Tx } from '@platform/outbox';
import { sql } from 'drizzle-orm';

/** A payee's year whose ECOM_TDS or GST_TCS withheld is not its `tds_paise` or `tcs_paise`. */
export interface TotalsDrift {
  partyRef: string;
  financialYear: string;
  tdsPaise: bigint;
  tcsPaise: bigint;
  ecomTdsPaise: bigint;
  gstTcsPaise: bigint;
}

/**
 * Today's two heads against the year totals, every payee and year, both ways (a year on either
 * side alone counts as zero on the other). One statement, so a release committing meanwhile is
 * seen on both sides or neither.
 */
export async function withholdingTotalsDrift(db: Db | Tx): Promise<TotalsDrift[]> {
  const rows = await db.execute<{
    party_ref: string;
    financial_year: string;
    tds: string;
    tcs: string;
    ecom_tds: string;
    gst_tcs: string;
  }>(sql`
    with heads as (
      select payee_ref, financial_year,
        coalesce(sum(withheld_paise) filter (where head = 'ECOM_TDS'), 0) as ecom_tds,
        coalesce(sum(withheld_paise) filter (where head = 'GST_TCS'), 0) as gst_tcs
      from withholding_totals
      where head in ('ECOM_TDS', 'GST_TCS')
      group by payee_ref, financial_year
    )
    select coalesce(p.party_ref, h.payee_ref) as party_ref,
      coalesce(p.financial_year, h.financial_year) as financial_year,
      coalesce(p.tds_paise, 0)::text as tds,
      coalesce(p.tcs_paise, 0)::text as tcs,
      coalesce(h.ecom_tds, 0)::text as ecom_tds,
      coalesce(h.gst_tcs, 0)::text as gst_tcs
    from party_fy_totals p
    full join heads h on h.payee_ref = p.party_ref and h.financial_year = p.financial_year
    where coalesce(p.tds_paise, 0) <> coalesce(h.ecom_tds, 0)
      or coalesce(p.tcs_paise, 0) <> coalesce(h.gst_tcs, 0)
    order by 2, 1`);
  return rows.rows.map((r) => ({
    partyRef: r.party_ref,
    financialYear: r.financial_year,
    tdsPaise: BigInt(r.tds),
    tcsPaise: BigInt(r.tcs),
    ecomTdsPaise: BigInt(r.ecom_tds),
    gstTcsPaise: BigInt(r.gst_tcs),
  }));
}

/**
 * Writes a financial year's totals by head again from the stored breakdowns; returns the rows
 * written. The table is locked against releases for the moment it takes (they wait, then add to
 * the rows written), so a release is counted once whether it commits before or after.
 */
export async function recomputeWithholdingTotals(db: Db, financialYear: string): Promise<number> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`lock table withholding_totals in share row exclusive mode`);
    await tx.execute(sql`delete from withholding_totals where financial_year = ${financialYear}`);
    const written = await tx.execute(
      sql`insert into withholding_totals select * from withholding_totals_of(${financialYear})`,
    );
    return written.rowCount ?? 0;
  });
}

/** Recomputes each year where today's two heads disagree with the year totals; returns those years. */
export async function repairWithholdingTotals(db: Db): Promise<string[]> {
  const years = [...new Set((await withholdingTotalsDrift(db)).map((d) => d.financialYear))];
  for (const year of years) await recomputeWithholdingTotals(db, year);
  return years;
}
