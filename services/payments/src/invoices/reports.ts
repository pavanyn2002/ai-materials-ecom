// Tax return inputs and the accounting export (docs/design/invoices-and-tax.md §4). Periods are
// IST months and quarters. Each report says whether it agrees with the ledger's postings (I5).
import { AppError } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { sql } from 'drizzle-orm';
import { breakdownFromWire } from '../releases/breakdown';
import { LABOUR_LEVY_PAYABLE } from '../releases/labour-levies';
import { rolesOf, withholdingsOf } from '../releases/withholding';
import { byColumn, columnList, levyAmountOf, type LevyAmount, type LevyAmountJson } from './levies';

const IST_OFFSET_MS = 330 * 60_000;
/** A spreadsheet runs a cell starting with these as a formula (CSV injection). */
const FORMULA = /^[=+\-@\t\r]/;

/**
 * One export cell, as Ops' CSVs do it (apps/ops/src/lib/csv.ts): a formula is defused with a
 * leading `'`, then the cell is quoted when it holds `"`, `,`, a CR or a newline.
 */
export function csvCell(value: string): string {
  const safe = FORMULA.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** [start, end) in UTC for an IST calendar month `YYYY-MM`. */
export function istMonth(month: string): { from: Date; to: Date } {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  const year = Number(match?.[1]);
  const m = Number(match?.[2]);
  if (!match || m < 1 || m > 12)
    throw new AppError('PERIOD_INVALID', 422, 'Use a month as YYYY-MM.');
  return {
    from: new Date(Date.UTC(year, m - 1, 1) - IST_OFFSET_MS),
    to: new Date(Date.UTC(year, m, 1) - IST_OFFSET_MS),
  };
}

/** TDS quarters run April–June (1) to January–March (4) of a financial year `2026-27`. */
export function tdsQuarter(fy: string, quarter: number): { from: Date; to: Date } {
  const match = /^(\d{4})-(\d{2})$/.exec(fy);
  const start = Number(match?.[1]);
  if (!match || (start + 1) % 100 !== Number(match[2]) || ![1, 2, 3, 4].includes(quarter)) {
    throw new AppError(
      'PERIOD_INVALID',
      422,
      'Use a financial year like 2026-27 and a quarter 1–4.',
    );
  }
  const firstMonth = 3 + (quarter - 1) * 3; // April is month index 3
  return {
    from: new Date(Date.UTC(start, firstMonth, 1) - IST_OFFSET_MS),
    to: new Date(Date.UTC(start, firstMonth + 3, 1) - IST_OFFSET_MS),
  };
}

/** Sum of a release line role's postings in a period, as a positive amount (they are credits). */
async function postedCredits(db: Db, roles: string[], from: Date, to: Date): Promise<bigint> {
  const rows = await db.execute<{ total: string | null }>(sql`
    select -coalesce(sum(amount_paise), 0) as total from postings
    where line_role in (${sql.join(
      roles.map((r) => sql`${r}`),
      sql`, `,
    )})
      and effective_at >= ${from} and effective_at < ${to}`);
  return BigInt(rows.rows[0]?.total ?? '0');
}

/**
 * Releases whose journal entry falls in [from, to), with the sub-merchant each was paid as: its
 * GSTIN and PAN then, even if the party's account was replaced since (SVC-17).
 */
const releaseLines = (from: Date, to: Date) => sql`
  from release_breakdowns rb
  join journal_entries je on je.id = rb.entry_id
  join sub_merchants sm on sm.id = rb.sub_merchant_id
  where je.effective_at >= ${from} and je.effective_at < ${to}`;

/** The deductee's PAN is sealed (SVC-13); only the 194-O report opens it, for Finance. */
export interface PanOpener {
  openPan(panEnc: string): string;
}

interface Payee194o {
  partyRef: string;
  pan: string;
  grossPaise: bigint;
  tdsPaise: bigint;
  exemptReleases: number;
}

/**
 * TCS posted per supplier state in [from, to) (cities.md C6): each release's TCS lines, by the
 * state of the GSTIN its payee was paid as. TCS is posted only by releases (breakdown.ts).
 */
async function postedTcsByState(db: Db, from: Date, to: Date): Promise<Map<string, bigint>> {
  const rows = await db.execute<{ state: string; total: string }>(sql`
    select left(sm.gstin, 2) as state, (-coalesce(sum(p.amount_paise), 0))::text as total
    from postings p
    join release_breakdowns rb on rb.entry_id = p.entry_id
    join sub_merchants sm on sm.id = rb.sub_merchant_id
    where p.line_role in ('tcs_cgst', 'tcs_sgst', 'tcs_igst')
      and p.effective_at >= ${from} and p.effective_at < ${to}
      and sm.gstin is not null
    group by left(sm.gstin, 2)`);
  return new Map(rows.rows.map((r) => [r.state, BigInt(r.total)]));
}

/** One payee's part of a head in a period (adaptability.md §4.3). */
export interface HeadPayee {
  partyRef: string;
  /** The GSTIN it was paid as, when registered: a GST head's return is per GSTIN. */
  gstin: string | null;
  releases: number;
  grossPaise: bigint;
  basePaise: bigint;
  withheldPaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  igstPaise: bigint;
  exemptReleases: number;
}

/** A head's return input for a period: its payees, and whether it agrees with its postings. */
export interface HeadReport {
  head: string;
  payees: HeadPayee[];
  reportedPaise: bigint;
  postedPaise: bigint;
  reconciled: boolean;
}

/** Postings of these roles in [from, to), as positive amounts (they are credits). */
async function postedOf(db: Db, roles: string[], from: Date, to: Date): Promise<bigint> {
  return roles.length === 0 ? 0n : postedCredits(db, roles, from, to);
}

/**
 * Each head's payees in a period from the releases' breakdowns (today's two from their old
 * fields when sent before heads), keyed by head, then payee and GSTIN.
 */
function groupByHead(
  rows: readonly { party_ref: string; gstin: string | null; lines: Record<string, string> }[],
): Map<string, Map<string, HeadPayee>> {
  const heads = new Map<string, Map<string, HeadPayee>>();
  for (const row of rows) {
    const b = breakdownFromWire(row.lines);
    for (const w of withholdingsOf(b)) {
      const payees = heads.get(w.head) ?? new Map<string, HeadPayee>();
      heads.set(w.head, payees);
      const key = `${row.party_ref}|${row.gstin ?? ''}`;
      const seen = payees.get(key) ?? {
        partyRef: row.party_ref,
        gstin: row.gstin,
        releases: 0,
        grossPaise: 0n,
        basePaise: 0n,
        withheldPaise: 0n,
        cgstPaise: 0n,
        sgstPaise: 0n,
        igstPaise: 0n,
        exemptReleases: 0,
      };
      payees.set(key, {
        ...seen,
        releases: seen.releases + 1,
        grossPaise: seen.grossPaise + b.supplyPaise,
        basePaise: seen.basePaise + w.basePaise,
        withheldPaise: seen.withheldPaise + w.amountPaise,
        cgstPaise: seen.cgstPaise + (w.cgstPaise ?? 0n),
        sgstPaise: seen.sgstPaise + (w.sgstPaise ?? 0n),
        igstPaise: seen.igstPaise + (w.igstPaise ?? 0n),
        exemptReleases: seen.exemptReleases + (w.exemptReason ? 1 : 0),
      });
    }
  }
  return heads;
}

/** One levy's return input for a period (adaptability.md §4.2, R3-16). */
export interface LevyReport {
  code: string;
  label: string;
  returnColumn: string;
  /** What {Brand}'s own invoices (s.9(5) supplies) charged, and what its entries posted. */
  reportedPaise: bigint;
  postedPaise: bigint;
  reconciled: boolean;
  /** What suppliers' invoices issued on their behalf charged, net of credit notes. */
  suppliersPaise: bigint;
}

/**
 * A levy's postings on `levy_payable` in [from, to), by code, as positive amounts: the releases'
 * `levy:<code>` lines only, so paying a levy over (a manual `remittance` line) is not read as a
 * levy of its own nor taken off what was charged.
 */
async function postedLevies(db: Db, from: Date, to: Date): Promise<Map<string, bigint>> {
  const rows = await db.execute<{ role: string; total: string }>(sql`
    select line_role as role, (-coalesce(sum(amount_paise), 0))::text as total from postings
    where account_code = 'levy_payable' and line_role like 'levy:%'
      and effective_at >= ${from} and effective_at < ${to}
    group by line_role`);
  return new Map(rows.rows.map((r) => [r.role.replace(/^levy:/, ''), BigInt(r.total)]));
}

/** One payee's part of a labour levy in a period (TC-07): the payouts it fell on. */
export interface LabourLevyPayee {
  partyRef: string;
  releases: number;
  basePaise: bigint;
  amountPaise: bigint;
}

/**
 * A labour levy's remittance input for a period (TC-07, adaptability.md §4.3.1): what it came to
 * per payee, how much the vendors and the platform bore, and whether it agrees with its postings.
 * Accumulated only: remitting it to the board is Finance's, outside the platform.
 */
export interface LabourLevyReport {
  head: string;
  payees: LabourLevyPayee[];
  vendorBornePaise: bigint;
  platformBornePaise: bigint;
  reportedPaise: bigint;
  postedPaise: bigint;
  reconciled: boolean;
}

/**
 * A labour levy's postings on `labour_levy_payable` in [from, to), by code, as positive amounts:
 * the releases' `lab:<code>` lines only, so paying the board (a manual line under another role)
 * is not read as a levy of its own.
 */
async function postedLabourLevies(db: Db, from: Date, to: Date): Promise<Map<string, bigint>> {
  const rows = await db.execute<{ role: string; total: string }>(sql`
    select line_role as role, (-coalesce(sum(amount_paise), 0))::text as total from postings
    where account_code = ${LABOUR_LEVY_PAYABLE} and line_role like 'lab:%'
      and effective_at >= ${from} and effective_at < ${to}
    group by line_role`);
  return new Map(rows.rows.map((r) => [r.role.replace(/^lab:/, ''), BigInt(r.total)]));
}

/**
 * The platform's GSTIN registered in a state at an instant, or null where it has none there
 * (cities.md C5): the registration a state's GSTR-8 is filed under.
 */
export type RegistrationLookup = (at: Date, stateCode: string) => Promise<string | null>;

export function createTaxReports(db: Db, pans: PanOpener, registrations?: RegistrationLookup) {
  return {
    /**
     * GSTR-8 input: TCS per supplier GSTIN on its net taxable supplies in the month, per state
     * (cities.md C6). The platform files GSTR-8 under its registration in each state, for the
     * suppliers registered there: a supplier's state is its GSTIN's first two digits. With
     * `stateCode`, one state's return; without, the month in all with each state's totals.
     */
    async gstr8(month: string, stateCode?: string) {
      const { from, to } = istMonth(month);
      const rows = await db.execute<{
        gstin: string;
        party_ref: string;
        taxable: string;
        cgst: string;
        sgst: string;
        igst: string;
      }>(sql`
        select sm.gstin, rb.payee_ref as party_ref,
          sum(coalesce((rb.lines->>'supplyTaxablePaise')::bigint, 0))::text as taxable,
          sum(coalesce((rb.lines->>'tcsCgstPaise')::bigint, 0))::text as cgst,
          sum(coalesce((rb.lines->>'tcsSgstPaise')::bigint, 0))::text as sgst,
          sum(coalesce((rb.lines->>'tcsIgstPaise')::bigint, 0))::text as igst
        ${releaseLines(from, to)}
          and rb.lines->>'gstClassification' = 'registered'
          ${stateCode ? sql`and left(sm.gstin, 2) = ${stateCode}` : sql``}
        group by sm.gstin, rb.payee_ref
        order by sm.gstin`);
      const suppliersOf = rows.rows.map((r) => ({
        gstin: r.gstin,
        stateCode: (r.gstin ?? '').slice(0, 2),
        partyRef: r.party_ref,
        taxablePaise: BigInt(r.taxable),
        tcsCgstPaise: BigInt(r.cgst),
        tcsSgstPaise: BigInt(r.sgst),
        tcsIgstPaise: BigInt(r.igst),
      }));
      // R3-16: each supplier's levies besides GST on its released supplies, by return column.
      const leviedRows = await db.execute<{ gstin: string; party_ref: string; levies: string }>(sql`
        select sm.gstin, rb.payee_ref as party_ref, rb.lines->>'levies' as levies
        ${releaseLines(from, to)}
          and rb.lines->>'gstClassification' = 'registered'
          and rb.lines ? 'levies'
          ${stateCode ? sql`and left(sm.gstin, 2) = ${stateCode}` : sql``}`);
      const leviesOf = new Map<string, LevyAmount[]>();
      for (const r of leviedRows.rows) {
        const key = `${r.gstin}|${r.party_ref}`;
        const levies = (JSON.parse(r.levies) as LevyAmountJson[]).map(levyAmountOf);
        leviesOf.set(key, [...(leviesOf.get(key) ?? []), ...levies]);
      }
      const suppliers = suppliersOf.map((s) => {
        const levies = columnList(byColumn(leviesOf.get(`${s.gstin}|${s.partyRef}`) ?? []));
        return levies.length ? { ...s, levies } : s;
      });
      const tcsOf = (r: (typeof suppliers)[number]) =>
        r.tcsCgstPaise + r.tcsSgstPaise + r.tcsIgstPaise;
      const postedByState = await postedTcsByState(db, from, to);
      // The registration a state's return is filed under: the one in force on the month's last day.
      const lastInstant = new Date(to.getTime() - 1);
      const codes = [...new Set([...suppliers.map((r) => r.stateCode), ...postedByState.keys()])]
        .filter((code) => !stateCode || code === stateCode)
        .sort();
      const states = await Promise.all(
        codes.map(async (code) => {
          const mine = suppliers.filter((r) => r.stateCode === code);
          const reported = mine.reduce((sum, r) => sum + tcsOf(r), 0n);
          const posted = postedByState.get(code) ?? 0n;
          return {
            stateCode: code,
            platformGstin: registrations ? await registrations(lastInstant, code) : null,
            suppliers: mine.length,
            taxablePaise: mine.reduce((sum, r) => sum + r.taxablePaise, 0n),
            reportedTcsPaise: reported,
            postedTcsPaise: posted,
            reconciled: reported === posted,
          };
        }),
      );
      const reportedTcs = suppliers.reduce((s, r) => s + tcsOf(r), 0n);
      const postedTcs = stateCode
        ? (postedByState.get(stateCode) ?? 0n)
        : await postedCredits(db, ['tcs_cgst', 'tcs_sgst', 'tcs_igst'], from, to);
      return {
        month,
        stateCode: stateCode ?? null,
        suppliers,
        states,
        reportedTcsPaise: reportedTcs,
        postedTcsPaise: postedTcs,
        reconciled: reportedTcs === postedTcs,
      };
    },

    /**
     * Levies besides GST in an IST month (adaptability.md §4.2, R3-16), by code and return
     * column: what {Brand}'s own invoices charged (its s.9(5) supplies'), reconciled with its
     * `levy_payable` postings by code, and what suppliers' invoices issued on their behalf
     * charged, net of their credit notes (their own to file, as their GST is).
     */
    async levies(month: string): Promise<{
      month: string;
      levies: LevyReport[];
      reportedPaise: bigint;
      postedPaise: bigint;
      reconciled: boolean;
    }> {
      const { from, to } = istMonth(month);
      const issued = await db.execute<{
        kind: string;
        issuer_ref: string | null;
        levies: LevyAmountJson[];
      }>(sql`
        select kind, issuer_ref, levies from invoices
        where levy_paise <> 0 and issued_at >= ${from} and issued_at < ${to}`);
      const byCodeOf = new Map<string, LevyReport>();
      const add = (l: LevyAmount, field: 'reportedPaise' | 'suppliersPaise', sign: bigint) => {
        const seen = byCodeOf.get(l.code) ?? {
          code: l.code,
          label: l.label,
          returnColumn: l.returnColumn,
          reportedPaise: 0n,
          postedPaise: 0n,
          reconciled: true,
          suppliersPaise: 0n,
        };
        const amount = sign * l.amountPaise;
        byCodeOf.set(
          l.code,
          field === 'reportedPaise'
            ? { ...seen, reportedPaise: seen.reportedPaise + amount }
            : { ...seen, suppliersPaise: seen.suppliersPaise + amount },
        );
      };
      for (const row of issued.rows) {
        const sign = row.kind === 'credit_note' ? -1n : 1n;
        const field = row.issuer_ref === null ? 'reportedPaise' : 'suppliersPaise';
        for (const l of row.levies.map(levyAmountOf)) add(l, field, sign);
      }
      const posted = await postedLevies(db, from, to);
      for (const code of posted.keys()) {
        if (!byCodeOf.has(code)) {
          add(
            { code, label: code, returnColumn: code.toLowerCase(), amountPaise: 0n },
            'reportedPaise',
            1n,
          );
        }
      }
      const levies = [...byCodeOf.values()]
        .map((l) => {
          const postedPaise = posted.get(l.code) ?? 0n;
          return { ...l, postedPaise, reconciled: postedPaise === l.reportedPaise };
        })
        .sort((a, b) => a.code.localeCompare(b.code));
      const reportedPaise = levies.reduce((sum, l) => sum + l.reportedPaise, 0n);
      const postedPaise = levies.reduce((sum, l) => sum + l.postedPaise, 0n);
      return {
        month,
        levies,
        reportedPaise,
        postedPaise,
        reconciled: reportedPaise === postedPaise,
      };
    },

    /** 194-O input: per payee, the gross (excluding GST), TDS deducted and exempt releases. */
    async tds194o(fy: string, quarter: number) {
      const { from, to } = tdsQuarter(fy, quarter);
      const rows = await db.execute<{
        party_ref: string;
        pan_enc: string;
        gross: string;
        tds: string;
        exempt: string;
      }>(sql`
        select rb.payee_ref as party_ref, sm.pan_enc,
          sum(coalesce((rb.lines->>'supplyTaxablePaise')::bigint, 0))::text as gross,
          sum(coalesce((rb.lines->>'tdsPaise')::bigint, 0))::text as tds,
          count(*) filter (where rb.lines ? 'tdsExemptReason')::text as exempt
        ${releaseLines(from, to)}
        group by rb.payee_ref, sm.id, sm.pan_enc
        order by rb.payee_ref, sm.id`);
      // One line per payee and PAN: a replaced account with the same PAN adds to the same line.
      const byPan = new Map<string, Payee194o>();
      for (const r of rows.rows) {
        const pan = pans.openPan(r.pan_enc);
        const key = `${r.party_ref}|${pan}`;
        const seen = byPan.get(key);
        byPan.set(key, {
          partyRef: r.party_ref,
          pan,
          grossPaise: (seen?.grossPaise ?? 0n) + BigInt(r.gross),
          tdsPaise: (seen?.tdsPaise ?? 0n) + BigInt(r.tds),
          exemptReleases: (seen?.exemptReleases ?? 0) + Number(r.exempt),
        });
      }
      const payees = [...byPan.values()];
      const reportedTds = payees.reduce((s, r) => s + r.tdsPaise, 0n);
      const postedTds = await postedCredits(db, ['tds_194o'], from, to);
      return {
        financialYear: fy,
        quarter,
        payees,
        reportedTdsPaise: reportedTds,
        postedTdsPaise: postedTds,
        reconciled: reportedTds === postedTds,
      };
    },

    /**
     * Every withholding head's input in [from, to) (adaptability.md §4.3): per payee and GSTIN,
     * the gross, base and amount withheld, each head reconciled with its own postings. Today's
     * two heads are what 194-O and GSTR-8 report; a head added since is reported separately.
     */
    async withholdings(from: Date, to: Date, head?: string): Promise<{ heads: HeadReport[] }> {
      const rows = await db.execute<{
        party_ref: string;
        gstin: string | null;
        lines: Record<string, string>;
      }>(sql`
        select rb.payee_ref as party_ref, sm.gstin, rb.lines
        ${releaseLines(from, to)}
        order by je.effective_at, rb.id`);
      const grouped = groupByHead(rows.rows);
      const codes = [...grouped.keys()].filter((code) => !head || code === head).sort();
      if (head && !codes.includes(head)) codes.push(head);
      const heads = await Promise.all(
        codes.map(async (code): Promise<HeadReport> => {
          const payees = [...(grouped.get(code)?.values() ?? [])].sort((a, b) =>
            `${a.partyRef}|${a.gstin ?? ''}`.localeCompare(`${b.partyRef}|${b.gstin ?? ''}`),
          );
          const reported = payees.reduce((sum, p) => sum + p.withheldPaise, 0n);
          const posted = await postedOf(db, rolesOf(code), from, to);
          return {
            head: code,
            payees,
            reportedPaise: reported,
            postedPaise: posted,
            reconciled: reported === posted,
          };
        }),
      );
      return { heads };
    },

    /**
     * TC-07: each labour levy's input in [from, to) (a quarter, as the boards are paid): per payee
     * from the releases' breakdowns, each levy reconciled with its own postings. Nothing while
     * every levy is off.
     */
    async labourLevies(from: Date, to: Date): Promise<{ levies: LabourLevyReport[] }> {
      const rows = await db.execute<{ party_ref: string; lines: Record<string, string> }>(sql`
        select rb.payee_ref as party_ref, rb.lines
        ${releaseLines(from, to)}
        order by je.effective_at, rb.id`);
      const grouped = new Map<
        string,
        { payees: Map<string, LabourLevyPayee>; vendor: bigint; platform: bigint }
      >();
      for (const row of rows.rows) {
        for (const l of breakdownFromWire(row.lines).labourLevies ?? []) {
          const levy = grouped.get(l.head) ?? { payees: new Map(), vendor: 0n, platform: 0n };
          const seen = levy.payees.get(row.party_ref) ?? {
            partyRef: row.party_ref,
            releases: 0,
            basePaise: 0n,
            amountPaise: 0n,
          };
          levy.payees.set(row.party_ref, {
            ...seen,
            releases: seen.releases + 1,
            basePaise: seen.basePaise + l.basePaise,
            amountPaise: seen.amountPaise + l.amountPaise,
          });
          grouped.set(l.head, {
            ...levy,
            vendor: levy.vendor + (l.bearer === 'vendor' ? l.amountPaise : 0n),
            platform: levy.platform + (l.bearer === 'platform' ? l.amountPaise : 0n),
          });
        }
      }
      const posted = await postedLabourLevies(db, from, to);
      const codes = [...new Set([...grouped.keys(), ...posted.keys()])].sort();
      return {
        levies: codes.map((head): LabourLevyReport => {
          const levy = grouped.get(head);
          const payees = [...(levy?.payees.values() ?? [])].sort((a, b) =>
            a.partyRef.localeCompare(b.partyRef),
          );
          const reported = (levy?.vendor ?? 0n) + (levy?.platform ?? 0n);
          const postedPaise = posted.get(head) ?? 0n;
          return {
            head,
            payees,
            vendorBornePaise: levy?.vendor ?? 0n,
            platformBornePaise: levy?.platform ?? 0n,
            reportedPaise: reported,
            postedPaise,
            reconciled: reported === postedPaise,
          };
        }),
      };
    },

    /** One CSV line per posting in [from, to): debits and credits in rupees with two decimals. */
    async exportCsv(from: Date, to: Date): Promise<string> {
      if (!(from < to) || to.getTime() - from.getTime() > 366 * 86_400_000) {
        throw new AppError(
          'PERIOD_INVALID',
          422,
          'Export a period of at most a year, with from before to.',
        );
      }
      const rows = await db.execute<{
        entry_id: string;
        effective_at: Date;
        account_code: string;
        account_name: string;
        amount_paise: string;
        party_ref: string | null;
        source_type: string;
        source_id: string;
        description: string;
      }>(sql`
        select p.entry_id, je.effective_at, p.account_code, la.name as account_name,
          p.amount_paise::text, p.party_ref, je.source_type, je.source_id, je.description
        from postings p
        join journal_entries je on je.id = p.entry_id
        join ledger_accounts la on la.code = p.account_code
        where je.effective_at >= ${from} and je.effective_at < ${to}
        order by je.effective_at, p.entry_id, p.id`);
      const rupees = (paise: bigint) => {
        const whole = paise / 100n;
        const rest = paise % 100n;
        return `${whole}.${rest.toString().padStart(2, '0')}`;
      };
      const lines = [
        'entry_id,date_ist,account_code,account_name,debit,credit,party_ref,source,description',
      ];
      for (const r of rows.rows) {
        const amount = BigInt(r.amount_paise);
        const date = new Date(new Date(r.effective_at).getTime() + IST_OFFSET_MS)
          .toISOString()
          .slice(0, 10);
        lines.push(
          [
            r.entry_id,
            date,
            r.account_code,
            r.account_name,
            amount > 0n ? rupees(amount) : '',
            amount < 0n ? rupees(-amount) : '',
            r.party_ref ?? '',
            `${r.source_type}:${r.source_id}`,
            r.description,
          ]
            .map(csvCell)
            .join(','),
        );
      }
      return `${lines.join('\n')}\n`;
    },
  };
}

export type TaxReports = ReturnType<typeof createTaxReports>;
