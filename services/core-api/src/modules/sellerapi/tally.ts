// The Tally bridge (docs/design/seller-api.md §6): a seller's ledger names, the export of a
// period's vouchers, and the stock summary import previewed and then applied once through
// Commerce's save (K5). A summary is one observation of the seller's stock (offers.md §3.1,
// TD-08a): a row older than its offer's stock when applied is recorded, not applied, and each
// apply or refused file is the seller's Tally connector's run.
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, eq, lt, sql } from 'drizzle-orm';
import { observedWhen } from '../commerce';
import { staleMessage } from './api-rules';
import type { Actor, SellerApiPorts, SetResult, TallyStatement } from './ports';
import { sellerapiTallyImports, sellerapiTallySettings, type TallyImport } from './schema';
import {
  ImportFileInvalid,
  previewRows,
  readStockSummaryCsv,
  readStockSummaryXml,
  type PreviewRow,
  type StockRow,
} from './tally-import-rules';
import { ledgersOf, releaseKey, vouchersOf, type ExportPart, type Ledgers } from './tally-vouchers';
import { tallyEnvelope } from './tally-xml';

/** A period of at most this many days (§4.3). */
export const MAX_EXPORT_DAYS = 92;
/** §7: more vouchers than this asks for a shorter period. */
export const MAX_VOUCHERS = 5_000;
/** A preview applies within this time (§3). */
export const IMPORT_TTL_MS = 3_600_000;
const RETENTION_MS = 30 * 24 * 3_600_000;
const DAY_MS = 86_400_000;

const istStart = (day: string): Date => new Date(`${day}T00:00:00+05:30`);

export interface ApplyResult {
  line: number;
  offerId: string;
  outcome: 'updated' | 'unchanged' | 'stale_ignored' | 'failed';
  code: string | null;
  message: string | null;
}

/** A row's result from its set: `stale_ignored` says which term was kept out (§3.1). */
const applied = (line: number, offerId: string, done: SetResult): ApplyResult =>
  done.stale
    ? {
        line,
        offerId,
        outcome: 'stale_ignored',
        code: done.stale.term === 'stock' ? 'STOCK_STALE' : 'PRICE_STALE',
        message: staleMessage(done.stale, done.outcome === 'updated'),
      }
    : { line, offerId, outcome: done.outcome, code: null, message: null };

/** The months (`YYYY-MM`) a period of IST days touches. */
export function monthsBetween(from: string, to: string): string[] {
  const months: string[] = [];
  let [year, month] = from.split('-').map(Number) as [number, number];
  const [lastYear, lastMonth] = to.split('-').map(Number) as [number, number];
  while (year < lastYear || (year === lastYear && month <= lastMonth)) {
    months.push(`${year}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

/**
 * The statement months an export reads: the period's, and with payouts the month before too. A
 * statement lists payouts by the month they were made, and a payout made just before the period
 * and settled in it is the period's Receipt (§6.1: payouts settled in the period).
 */
export function statementMonths(from: string, to: string, payouts: boolean): string[] {
  const months = monthsBetween(from, to);
  if (!payouts) return months;
  const [year, month] = from.split('-').map(Number) as [number, number];
  const before = month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
  return [before, ...months];
}

/** One statement from several months': each release (a hold's part releases apart) and payout once. */
export function mergeStatements(list: readonly TallyStatement[]): TallyStatement {
  const releases = new Map<string, TallyStatement['releases'][number]>();
  const payouts = new Map<string, TallyStatement['payouts'][number]>();
  for (const s of list) {
    for (const r of s.releases) releases.set(releaseKey(r), r);
    for (const p of s.payouts) payouts.set(p.id, p);
  }
  return { releases: [...releases.values()], payouts: [...payouts.values()] };
}

export function createTally(deps: { db: Db; clock: Clock; ports: SellerApiPorts }) {
  const { db, clock, ports } = deps;

  async function settingsOf(sellerOrgId: string) {
    const [row] = await db
      .select()
      .from(sellerapiTallySettings)
      .where(eq(sellerapiTallySettings.sellerOrgId, sellerOrgId));
    return {
      companyName: row?.companyName ?? null,
      ledgers: ledgersOf(row?.ledgers),
      saved: row !== undefined,
    };
  }

  async function importOf(sellerOrgId: string, id: string): Promise<TallyImport> {
    const [row] = await db
      .select()
      .from(sellerapiTallyImports)
      .where(
        and(eq(sellerapiTallyImports.id, id), eq(sellerapiTallyImports.sellerOrgId, sellerOrgId)),
      );
    if (!row) throw new AppError('NOT_FOUND', 404, 'No such import.');
    return row;
  }

  return {
    settings: settingsOf,

    async saveSettings(
      sellerOrgId: string,
      input: { companyName: string | null; ledgers: Ledgers },
      actor: Actor,
    ) {
      await db.transaction(async (tx) => {
        const values = {
          companyName: input.companyName,
          ledgers: input.ledgers,
          updatedBy: actor.id,
          updatedAt: clock.now(),
        };
        await tx
          .insert(sellerapiTallySettings)
          .values({ sellerOrgId, ...values })
          .onConflictDoUpdate({ target: sellerapiTallySettings.sellerOrgId, set: values });
        await writeAudit(
          tx,
          {
            actor: { type: actor.type, id: actor.id },
            action: 'sellerapi.tally.settings_saved',
            aggregate: { type: 'tally_settings', id: sellerOrgId },
            after: input,
            ...(actor.requestId ? { requestId: actor.requestId } : {}),
          },
          clock,
        );
      });
      return settingsOf(sellerOrgId);
    },

    /** §6.1: the period's vouchers as one Tally import file. */
    async export(
      sellerOrgId: string,
      period: { from: string; to: string; include: readonly ExportPart[] },
    ) {
      const from = istStart(period.from);
      const to = new Date(istStart(period.to).getTime() + DAY_MS);
      const days = Math.round((to.getTime() - from.getTime()) / DAY_MS);
      if (days < 1 || days > MAX_EXPORT_DAYS) {
        throw new AppError(
          'PERIOD_INVALID',
          422,
          `Choose a period of 1 to ${MAX_EXPORT_DAYS} days, the first day before the last.`,
        );
      }
      const parts = new Set(period.include);
      const limit = MAX_VOUCHERS + 1;
      const [invoices, bills, creditNotes] = await Promise.all([
        parts.has('sales') ? ports.tally.invoices(sellerOrgId, from, to, limit) : [],
        parts.has('counter') ? ports.tally.counterBills(sellerOrgId, from, to, limit) : [],
        parts.has('counter') ? ports.tally.counterCreditNotes(sellerOrgId, from, to, limit) : [],
      ]);
      const statement =
        parts.has('deductions') || parts.has('payouts')
          ? mergeStatements(
              await Promise.all(
                statementMonths(period.from, period.to, parts.has('payouts')).map((m) =>
                  ports.tally.statement(sellerOrgId, m),
                ),
              ),
            )
          : null;
      const { companyName, ledgers } = await settingsOf(sellerOrgId);
      const built = vouchersOf(
        {
          invoices,
          bills,
          creditNotes,
          statement: statement && {
            releases: parts.has('deductions') ? statement.releases : [],
            payouts: parts.has('payouts') ? statement.payouts : [],
          },
          from,
          to,
        },
        ledgers,
      );
      if (built.vouchers.length > MAX_VOUCHERS) {
        throw new AppError(
          'EXPORT_TOO_LARGE',
          422,
          `This period has more than ${MAX_VOUCHERS} vouchers; export a shorter one.`,
        );
      }
      return {
        fileName: `tally-vouchers-${period.from}-to-${period.to}.xml`,
        xml: tallyEnvelope(built.vouchers, companyName),
        counts: built.counts,
        warnings: built.warnings,
      };
    },

    /**
     * §6.4: the file read, its rows matched at the location; nothing changes yet. `observedAt`
     * is when the summary was taken in Tally (offers.md §3.1; the upload's time if not given).
     * A file that cannot be read fails the Tally connector's run.
     */
    async preview(
      sellerOrgId: string,
      input: {
        locationId: string;
        format: 'xml' | 'csv';
        content: string;
        applyPrices: boolean;
        observedAt?: Date | undefined;
      },
      actor: Actor,
    ): Promise<TallyImport> {
      const location = await ports.offers.location(sellerOrgId, input.locationId);
      if (!location) throw new AppError('NOT_FOUND', 404, 'No such location.');
      let rows: StockRow[];
      try {
        rows =
          input.format === 'xml'
            ? readStockSummaryXml(input.content)
            : readStockSummaryCsv(input.content);
      } catch (error) {
        if (error instanceof ImportFileInvalid) {
          await ports.syncs.record(db, sellerOrgId, 'tally', { code: 'FILE_INVALID' });
          throw new AppError('FILE_INVALID', 422, error.message);
        }
        throw error;
      }
      const offers = await ports.offers.atLocation(sellerOrgId, input.locationId);
      const preview = previewRows(
        rows,
        offers.map((o) => ({
          id: o.id,
          sku: o.sku,
          stockTracked: o.stockTracked,
          onHand: o.onHand,
          pricePaise: o.pricePaise,
        })),
        input.applyPrices,
      );
      const now = clock.now();
      const [row] = await db
        .insert(sellerapiTallyImports)
        .values({
          id: newId('tim'),
          sellerOrgId,
          locationId: input.locationId,
          format: input.format,
          applyPrices: input.applyPrices,
          rows: preview,
          status: 'previewed',
          observedAt: observedWhen(input.observedAt, now),
          createdBy: actor.id,
          createdAt: now,
          expiresAt: new Date(now.getTime() + IMPORT_TTL_MS),
        })
        .returning();
      return row!;
    },

    get: importOf,

    /**
     * K5: once, within the hour. The import is claimed (marked applied) first, so a second apply
     * never starts it again; each row is then its own save through Commerce, and its result is
     * written as soon as it is known. An apply cut short (a restart, a lost connection) is
     * resumed by applying again: the rows with a result are skipped, the rest are saved. Each row
     * carries the summary's observation (offers.md §3.1): one older than its offer's stock or
     * price, a sale since the preview say, is recorded and answered `stale_ignored`. A row whose
     * count matched is sent too: it confirms the count as of the summary (an offer fed by Tally
     * daily stays confirmed) and is answered `unchanged`.
     */
    async apply(sellerOrgId: string, id: string, actor: Actor): Promise<TallyImport> {
      let current = await importOf(sellerOrgId, id);
      const updates = (current.rows as PreviewRow[]).filter(
        (row) => (row.outcome === 'update' || row.outcome === 'unchanged') && row.offerId !== null,
      );
      const finished = (row: TallyImport) => {
        const done = new Set(((row.results ?? []) as ApplyResult[]).map((r) => r.line));
        return updates.every((u) => done.has(u.line));
      };
      let claimedHere = false;
      let recorded = 0;
      if (current.status === 'previewed') {
        if (current.expiresAt <= clock.now()) {
          throw new AppError(
            'IMPORT_EXPIRED',
            409,
            'This preview is over an hour old; upload the file again.',
          );
        }
        const [claimed] = await db
          .update(sellerapiTallyImports)
          .set({ status: 'applied', appliedBy: actor.id, appliedAt: clock.now(), results: [] })
          .where(
            and(eq(sellerapiTallyImports.id, id), eq(sellerapiTallyImports.status, 'previewed')),
          )
          .returning();
        // Another request claimed it a moment ago: what is left is resumed below.
        claimedHere = claimed !== undefined;
        current = claimed ?? (await importOf(sellerOrgId, id));
      } else if (finished(current)) {
        throw new AppError('INVALID_TRANSITION', 409, 'This import was already applied.');
      }
      const done = new Set(((current.results ?? []) as ApplyResult[]).map((r) => r.line));
      for (const row of updates) {
        if (done.has(row.line)) continue;
        let result: ApplyResult;
        try {
          const done = await ports.offers.set(
            sellerOrgId,
            row.offerId!,
            {
              ...(row.newOnHand !== null ? { onHand: row.newOnHand } : {}),
              ...(row.newPricePaise !== null ? { pricePaise: BigInt(row.newPricePaise) } : {}),
              observedAt: current.observedAt,
            },
            actor,
            { source: 'tally' },
          );
          result = applied(row.line, row.offerId!, done);
        } catch (error) {
          if (!(error instanceof AppError) || error.status >= 500) throw error;
          result = {
            line: row.line,
            offerId: row.offerId!,
            outcome: 'failed',
            code: error.code,
            message: error.message,
          };
        }
        // Progress per row: a resumed apply skips what is recorded here. A row another apply of
        // this import recorded meanwhile keeps that one result.
        const written = await db
          .update(sellerapiTallyImports)
          .set({
            results: sql`coalesce(${sellerapiTallyImports.results}, '[]'::jsonb) || ${JSON.stringify([result])}::jsonb`,
          })
          .where(
            and(
              eq(sellerapiTallyImports.id, id),
              sql`not (coalesce(${sellerapiTallyImports.results}, '[]'::jsonb) @> ${JSON.stringify([{ line: row.line }])}::jsonb)`,
            ),
          )
          .returning({ id: sellerapiTallyImports.id });
        recorded += written.length;
      }
      const done2 = await importOf(sellerOrgId, id);
      // Two applies at once: the one that recorded nothing answers the import and says no more.
      if (recorded === 0 && !claimedHere) return done2;
      const results = (done2.results ?? []) as ApplyResult[];
      const refused = results.find((r) => r.outcome === 'failed');
      await ports.syncs.record(db, sellerOrgId, 'tally', refused ? { code: refused.code! } : null);
      await writeAudit(
        db,
        {
          actor: { type: actor.type, id: actor.id },
          action: 'sellerapi.tally.import_applied',
          aggregate: { type: 'tally_import', id },
          after: {
            locationId: current.locationId,
            updated: results.filter((r) => r.outcome === 'updated').length,
            failed: results.filter((r) => r.outcome === 'failed').length,
          },
          ...(actor.requestId ? { requestId: actor.requestId } : {}),
        },
        clock,
      );
      return done2;
    },

    /** Imports older than 30 days go. */
    async sweep(): Promise<number> {
      const gone = await db
        .delete(sellerapiTallyImports)
        .where(lt(sellerapiTallyImports.createdAt, new Date(clock.now().getTime() - RETENTION_MS)))
        .returning({ id: sellerapiTallyImports.id });
      return gone.length;
    },
  };
}

export type Tally = ReturnType<typeof createTally>;
