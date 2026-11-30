// A business's GSTR-2B reconciliation (docs/design/gstr2b-reconciliation.md; FG-29): imports of
// the portal's files for a tax period (checked against the business's GSTIN and the period, kept as
// read), the result worked out on each read from the newest import and the books as they stand
// (G4), follow-ups noted beside it (G5), the export, and the owners told once per import when the
// books hold documents the 2B lacks (G-N1). Nothing here changes an invoice or moves money.
import { createHash } from 'node:crypto';
import { Gstr2bAtRiskV1 } from '@platform/contracts';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, desc, eq } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import { booksOf } from './gstr2b-books';
import {
  assembleImport,
  Gstr2bFileError,
  parseGstr2bCsv,
  parseGstr2bJson,
  type ParsedFile,
} from './gstr2b-parse';
import {
  booksWithoutCopies,
  currentEntries,
  exportCsv,
  followUpPasses,
  isStale,
  istDay,
  latestFollowUps,
  outcomeTotals,
  periodDays,
  periodStarted,
  reconcile,
  WARNINGS_KEPT,
  type FollowUpFilter,
  type FollowUpStatus,
  type Gstr2bEntry,
  type Gstr2bOutcome,
  type Tolerance,
} from './gstr2b-rules';
import {
  GSTR2B_AMOUNT_TOLERANCE,
  GSTR2B_AMOUNT_TOLERANCE_BPS,
  GSTR2B_DATE_TOLERANCE,
  GSTR2B_ENABLED,
  GSTR2B_LOOKBACK,
  GSTR2B_MAX_ENTRIES,
  GSTR2B_NOTIFY,
} from './gstr2b-settings';
import type { OrderInvoices, TradePricing } from './ports';
import {
  commerceGstr2bEntries,
  commerceGstr2bFollowUps,
  commerceGstr2bImports,
  type Gstr2bImport,
  type StoredSectionTotals,
} from './schema-gstr2b';
import { orderStore, type Actor } from './store';

const imp = commerceGstr2bImports;
const ent = commerceGstr2bEntries;
const fol = commerceGstr2bFollowUps;
const UNIQUE = '23505';
/** Rows written in one insert: 25 columns each, well under Postgres's 65,535 parameters. */
const INSERT_BATCH = 500;
/** Imports listed, newest first. */
const LIST_LIMIT = 200;

export interface ImportFile {
  name: string;
  format: 'json' | 'csv';
  content: string;
}
export interface ImportInput {
  period: string;
  files: ImportFile[];
}
export interface ResultFilters {
  outcome?: Gstr2bOutcome | undefined;
  supplierGstin?: string | undefined;
  followUp?: FollowUpFilter | undefined;
}

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const pgCode = (error: unknown): string | undefined => {
  const e = error as { code?: unknown; cause?: { code?: unknown } };
  return typeof e?.code === 'string'
    ? e.code
    : typeof e?.cause?.code === 'string'
      ? e.cause.code
      : undefined;
};
const invalid = (reason: string, details: Record<string, unknown> = {}) =>
  new AppError('GSTR2B_INVALID', 422, `The GSTR-2B could not be imported: ${reason}.`, {
    reason,
    ...details,
  });
const notImported = () =>
  new AppError('NOT_FOUND', 404, 'No GSTR-2B was imported for this period.');

/** An import's section totals as jsonb keeps them (paise as digits). */
const storedTotals = (totals: ReturnType<typeof assembleImport>['totals']): StoredSectionTotals =>
  Object.fromEntries(
    Object.entries(totals).map(([section, t]) => [
      section,
      {
        count: t.count,
        taxablePaise: String(t.taxablePaise),
        igstPaise: String(t.igstPaise),
        cgstPaise: String(t.cgstPaise),
        sgstPaise: String(t.sgstPaise),
        cessPaise: String(t.cessPaise),
        valuePaise: String(t.valuePaise),
      },
    ]),
  );

export function createGstr2b(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  invoices: Pick<OrderInvoices, 'byIds'>;
  trade?: Pick<TradePricing, 'buyers'> | undefined;
}) {
  const { db, clock, settings } = deps;
  const { audit, publish } = orderStore(db, clock);
  const target = (orgId: string) => ({ type: 'org', id: orgId });
  const party = (orgId: string) => `party:${orgId}`;

  function toleranceOf(orgId: string): Tolerance {
    const now = clock.now();
    return {
      amountPaise: BigInt(settings.at(GSTR2B_AMOUNT_TOLERANCE, now, party(orgId))),
      amountBps: settings.at(GSTR2B_AMOUNT_TOLERANCE_BPS, now, party(orgId)),
      dateDays: settings.at(GSTR2B_DATE_TOLERANCE, now, party(orgId)),
    };
  }

  /** G-I2: the business's registration, as Network keeps it. */
  async function gstinOf(orgId: string): Promise<string> {
    const [buyer] = deps.trade ? await deps.trade.buyers([orgId]) : [];
    if (!buyer?.gstin) {
      throw new AppError(
        'GSTIN_UNKNOWN',
        422,
        'The business has no GSTIN on its profile; a GSTR-2B belongs to a registration.',
      );
    }
    return buyer.gstin;
  }

  /** G-I1, G-I5: each file read by its parser; one that cannot be read refuses the import. */
  function parseAll(files: readonly ImportFile[]): ParsedFile[] {
    if (new Set(files.map((f) => f.format)).size > 1) throw invalid('MIXED_FORMATS');
    try {
      return files.map((f) =>
        f.format === 'json'
          ? parseGstr2bJson(f.content, f.name)
          : parseGstr2bCsv(f.content, f.name),
      );
    } catch (error) {
      if (error instanceof Gstr2bFileError) {
        throw invalid(error.reason, { file: error.file.slice(0, 100) });
      }
      throw error;
    }
  }

  async function latestImport(orgId: string, period: string): Promise<Gstr2bImport | undefined> {
    const [row] = await db
      .select()
      .from(imp)
      .where(and(eq(imp.buyerOrgId, orgId), eq(imp.period, period)))
      .orderBy(desc(imp.importedAt), desc(imp.id))
      .limit(1);
    return row;
  }

  async function entriesOf(importId: string): Promise<Gstr2bEntry[]> {
    const rows = await db
      .select()
      .from(ent)
      .where(eq(ent.importId, importId))
      .orderBy(asc(ent.entryNo));
    return rows.map(({ importId: _importId, ...e }) => e);
  }

  /** G-B1 to G-M3: the newest import against the books as they stand. */
  async function result(orgId: string, period: string, filters: ResultFilters = {}) {
    const found = await latestImport(orgId, period);
    if (!found) throw notImported();
    const lookback = settings.at(GSTR2B_LOOKBACK, clock.now());
    const days = periodDays(period, lookback);
    const [entries, books, notes] = await Promise.all([
      entriesOf(found.id),
      booksOf(deps, orgId, found.gstin, { from: days.booksFrom, to: days.to }),
      db
        .select()
        .from(fol)
        .where(and(eq(fol.buyerOrgId, orgId), eq(fol.period, period)))
        .orderBy(asc(fol.decidedAt)),
    ]);
    const tolerance = toleranceOf(orgId);
    const items = reconcile({
      entries: currentEntries(entries),
      books: booksWithoutCopies(books.books),
      period: days,
      tolerance,
    });
    const latest = latestFollowUps(notes);
    const shown = items.filter(
      (item) =>
        (!filters.outcome || item.outcome === filters.outcome) &&
        (!filters.supplierGstin || item.supplierGstin === filters.supplierGstin) &&
        followUpPasses(filters.followUp, item, latest.get(item.key)),
    );
    return {
      import: found,
      tolerance,
      totals: outcomeTotals(items),
      items: shown.map((item) => {
        const followUp = latest.get(item.key) ?? null;
        return { item, followUp, stale: followUp ? isStale(followUp, item) : false };
      }),
      allCount: items.length,
      unregistered: books.unregistered,
      otherRegistration: books.otherRegistration,
      latest,
    };
  }

  /** G-N1: the owners told once per import when the books hold documents the 2B lacks. */
  async function notify(orgId: string, row: Gstr2bImport): Promise<boolean> {
    if (!settings.at(GSTR2B_NOTIFY, clock.now(), party(orgId))) return false;
    const { totals } = await result(orgId, row.period);
    const count = totals.in_books_only.count;
    if (count === 0) return false;
    await db.transaction(async (tx) => {
      await publish(tx, Gstr2bAtRiskV1, {
        orgId,
        period: row.period,
        importId: row.id as `gbi_${string}`,
        count,
      });
    });
    return true;
  }

  return {
    result,

    /** The business's imports, newest first. */
    list: (orgId: string) =>
      db
        .select()
        .from(imp)
        .where(eq(imp.buyerOrgId, orgId))
        .orderBy(desc(imp.importedAt), desc(imp.id))
        .limit(LIST_LIMIT),

    /**
     * G-I1 to G-I5: an import, with the member's Idempotency-Key (the same key answers the first
     * import; another body under it is refused). `notified` says whether the owners were told
     * (null for a replay; false when not needed, switched off, or Payments was down).
     */
    async importFiles(orgId: string, input: ImportInput, key: string, actor: Actor) {
      const now = clock.now();
      if (!settings.at(GSTR2B_ENABLED, now, party(orgId))) {
        throw new AppError('GSTR2B_OFF', 409, 'GSTR-2B reconciliation is off for this business.');
      }
      const hash = digest(input);
      const replay = async () => {
        const [row] = await db
          .select()
          .from(imp)
          .where(and(eq(imp.buyerOrgId, orgId), eq(imp.requestKey, key)));
        if (row && row.requestHash !== hash) {
          throw new AppError(
            'IDEMPOTENCY_MISMATCH',
            409,
            'This Idempotency-Key was used for another import.',
          );
        }
        return row;
      };
      const before = await replay();
      if (before) return { import: before, replayed: true, notified: null };
      if (!periodStarted(input.period, istDay(now))) throw invalid('PERIOD_INVALID');
      const gstin = await gstinOf(orgId);
      const files = parseAll(input.files);
      for (const f of files) {
        if (f.gstin !== null && f.gstin !== gstin) throw invalid('GSTIN_MISMATCH');
        if (f.period !== null && f.period !== input.period) throw invalid('PERIOD_MISMATCH');
      }
      const tolerance = toleranceOf(orgId);
      const assembled = assembleImport(files, tolerance.amountPaise);
      const max = settings.at(GSTR2B_MAX_ENTRIES, now);
      if (assembled.entries.length > max) throw invalid('TOO_MANY_ENTRIES', { max });
      if (assembled.entries.length === 0) throw invalid('NO_ENTRIES');
      const id = newId('gbi');
      const generatedOn = files.find((f) => f.generatedOn)?.generatedOn ?? null;
      let row: Gstr2bImport;
      try {
        row = await db.transaction(async (tx) => {
          const [made] = await tx
            .insert(imp)
            .values({
              id,
              buyerOrgId: orgId,
              period: input.period,
              gstin,
              format: input.files[0]!.format,
              parserVersion: files[0]!.parser,
              fileNames: input.files.map((f) => f.name.slice(0, 100)),
              generatedOn,
              entriesCount: assembled.entries.length,
              totals: storedTotals(assembled.totals),
              warnings: assembled.warnings.slice(0, WARNINGS_KEPT).map((w) => ({
                ...w,
                detail: w.detail?.slice(0, 100) ?? null,
              })),
              warningsCount: assembled.warnings.length,
              importedBy: actor.id,
              importedAt: now,
              requestKey: key,
              requestHash: hash,
            })
            .returning();
          for (let i = 0; i < assembled.entries.length; i += INSERT_BATCH) {
            await tx
              .insert(ent)
              .values(
                assembled.entries.slice(i, i + INSERT_BATCH).map((e) => ({ ...e, importId: id })),
              );
          }
          await audit(tx, actor, 'commerce.gstr2b.imported', target(orgId), {
            importId: id,
            period: input.period,
            entries: assembled.entries.length,
            warnings: assembled.warnings.length,
            parser: files[0]!.parser,
          });
          return made!;
        });
      } catch (error) {
        if (pgCode(error) === UNIQUE) {
          const again = await replay();
          if (again) return { import: again, replayed: true, notified: null };
        }
        throw error;
      }
      // After the import's own transaction: Payments being down never undoes the import.
      const notified = await notify(orgId, row).catch(() => false);
      return { import: row, replayed: false, notified };
    },

    /** G-E1: the result as CSV, the filters applied. */
    async export(orgId: string, period: string, filters: ResultFilters = {}) {
      const r = await result(orgId, period, filters);
      return {
        filename: `gstr2b-${period}-${r.import.gstin}.csv`,
        csv: exportCsv(
          r.items.map((i) => i.item),
          r.latest,
        ),
      };
    },

    /** G-F1: a note beside an item of the period's result; the item must be in it. */
    async followUp(
      orgId: string,
      period: string,
      input: { itemKey: string; status: FollowUpStatus; note?: string | null | undefined },
      key: string,
      actor: Actor,
    ) {
      const hash = digest(input);
      const replay = async () => {
        const [row] = await db
          .select()
          .from(fol)
          .where(and(eq(fol.buyerOrgId, orgId), eq(fol.requestKey, key)));
        if (row && row.requestHash !== hash) {
          throw new AppError(
            'IDEMPOTENCY_MISMATCH',
            409,
            'This Idempotency-Key was used for another follow-up.',
          );
        }
        return row;
      };
      const before = await replay();
      if (before) return before;
      const r = await result(orgId, period);
      const found = r.items.find((i) => i.item.key === input.itemKey);
      if (!found) throw new AppError('NOT_FOUND', 404, 'No such item in this period’s result.');
      const note = input.note?.trim() ? input.note.trim() : null;
      try {
        return await db.transaction(async (tx) => {
          const [row] = await tx
            .insert(fol)
            .values({
              id: newId('gbf'),
              buyerOrgId: orgId,
              period,
              itemKey: input.itemKey,
              outcome: found.item.outcome,
              status: input.status,
              note,
              decidedBy: actor.id,
              decidedAt: clock.now(),
              requestKey: key,
              requestHash: hash,
            })
            .returning();
          await audit(tx, actor, 'commerce.gstr2b.followed_up', target(orgId), {
            followUpId: row!.id,
            period,
            outcome: found.item.outcome,
            status: input.status,
          });
          return row!;
        });
      } catch (error) {
        if (pgCode(error) === UNIQUE) {
          const again = await replay();
          if (again) return again;
        }
        throw error;
      }
    },
  };
}

export type Gstr2b = ReturnType<typeof createGstr2b>;
