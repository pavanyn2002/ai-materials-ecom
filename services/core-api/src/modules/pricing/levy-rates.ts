// Levy rates per HSN or SAC (docs/design/adaptability.md §4.2; R3-15): `tax_levy_rates`, append-
// only and effective-dated like `tax_rates` (I4), and the charges a line bears at an instant: each
// levy `tax.levies.list` has in force besides GST that falls on the supply, with its rate for the code.
// With GST alone in force (as shipped) nothing is read and nothing is charged (C10).
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, desc, eq, inArray, lte } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import {
  appliesToSupply,
  GST_LEVY,
  MAX_LEVY_RATE_BPS,
  MAX_LEVY_SPECIFIC_PAISE,
  needsSpecific,
  type LevyCharge,
  type LevyDefinition,
  type Supply,
} from './levies';
import { leviesAt } from './levy-settings';
import { taxLevyRates } from './schema';

export type LevyRate = typeof taxLevyRates.$inferSelect;

export interface LevyRateInput {
  levyCode: string;
  code: string;
  rateBps: number;
  specificPaise?: bigint | undefined;
  uqc?: string | undefined;
  effectiveFrom: Date;
  /** The notification or CA advice the rate comes from: 1 to 500 characters. */
  citation: string;
}

/** A levy rate's citation's ceiling, as a setting value's. */
export const MAX_LEVY_CITATION = 500;

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

/**
 * 00:00 IST on the day after `now`'s IST day: the soonest a levy rate takes effect. One person
 * adds it (as a GST rate), so it never moves a price the same day; it can be seen, and a rate
 * added in error answered, before it does.
 */
export const nextIstDayStart = (now: Date): Date =>
  new Date((Math.floor((now.getTime() + IST_OFFSET_MS) / DAY_MS) + 1) * DAY_MS - IST_OFFSET_MS);

export interface LevyRateActor {
  userId: string;
  requestId?: string | undefined;
}

/** The codes an HSN or SAC is looked up by: itself, then its first 6, then 4 digits (§6). */
export const codeChain = (code: string): string[] =>
  [...new Set([code, code.slice(0, 6), code.slice(0, 4)])].filter((c) => c.length >= 4);

/**
 * The rate row a line gets for one levy among the rows in force (newest first): the most
 * specific code that has a row; within it, for a computation with a specific part, the newest row
 * in the line's UQC, and for an ad valorem one the newest row without a specific part (a row in a
 * UQC holds a specific amount the computation does not charge, so it is never used for its rate).
 * Undefined when no code has a row (the levy does not fall on this code); null when the code has
 * rows but none the computation can use for this line: such a line cannot be priced.
 */
export function rateFor(
  levy: Pick<LevyDefinition, 'code' | 'computation'>,
  rows: readonly LevyRate[],
  codes: readonly string[],
  uqc: string | null,
): LevyRate | null | undefined {
  const mine = rows.filter((r) => r.levyCode === levy.code);
  const code = codes.find((c) => mine.some((r) => r.code === c));
  if (code === undefined) return undefined;
  const forCode = mine.filter((r) => r.code === code);
  const row = needsSpecific(levy.computation)
    ? uqc === null
      ? undefined
      : forCode.find((r) => r.uqc === uqc && r.specificPaise !== null)
    : forCode.find((r) => r.uqc === null);
  return row ?? null;
}

/** What a levy rate is checked against: the levy as `tax.levies.list` lists it then. */
type ListedLevy = Pick<LevyDefinition, 'code' | 'computation' | 'maxRateBps' | 'maxSpecificPaise'>;

/**
 * Why a levy's rate for a code does not fit the levy's computation or the table's bounds; empty
 * when it does. A specific amount is paise per unit of a UQC (both or neither); a computation
 * with a specific part needs one, an ad valorem one has none, and a specific one no rate.
 */
function levyRateShapeProblems(
  levy: ListedLevy,
  input: Pick<LevyRateInput, 'rateBps' | 'specificPaise' | 'uqc' | 'citation'>,
): string[] {
  const citation = input.citation.trim();
  if (citation.length === 0 || citation.length > MAX_LEVY_CITATION) {
    return [
      `Cite the notification or advice the rate comes from, in 1 to ${MAX_LEVY_CITATION} characters.`,
    ];
  }
  const specific = input.specificPaise !== undefined;
  if (specific !== (input.uqc !== undefined)) {
    return ['A specific amount is per unit of a UQC: give both, or neither.'];
  }
  if (!Number.isInteger(input.rateBps) || input.rateBps < 0 || input.rateBps > MAX_LEVY_RATE_BPS) {
    return [`A levy’s rate is 0 to ${MAX_LEVY_RATE_BPS} basis points.`];
  }
  if (
    input.specificPaise !== undefined &&
    (input.specificPaise < 0n || input.specificPaise > MAX_LEVY_SPECIFIC_PAISE)
  ) {
    return [`A specific amount is 0 to ${MAX_LEVY_SPECIFIC_PAISE} paise per unit.`];
  }
  if (needsSpecific(levy.computation) && !specific) {
    return [`${levy.code} is charged per unit: give the paise per unit and its UQC.`];
  }
  if (levy.computation === 'ad_valorem' && specific) {
    return [`${levy.code} is a percentage only.`];
  }
  if (levy.computation === 'specific' && input.rateBps !== 0) {
    return [`${levy.code} is per unit only: rate 0.`];
  }
  return [];
}

/**
 * LEVY-1: why a rate is above what the levy's list allows, or null. As a GST rate is one of
 * `tax.gst.allowed_rates_bps`, a levy's rate and its amount per unit are at most the ceilings two
 * people put on the levy (`maxRateBps`, `maxSpecificPaise`); a levy listed without the ceiling for
 * a part it charges takes no rate of that part (fail closed).
 */
export function levyCeilingProblem(
  levy: ListedLevy,
  input: Pick<LevyRateInput, 'rateBps' | 'specificPaise'>,
): string | null {
  const twoPeople =
    'a higher one is a change to the levy in tax.levies.list, which two people make';
  if (levy.computation !== 'specific') {
    if (levy.maxRateBps === undefined) {
      return `${levy.code} has no highest rate (maxRateBps) in tax.levies.list: Finance and a second person set it there first.`;
    }
    if (input.rateBps > levy.maxRateBps) {
      return `${levy.code}’s rate is at most ${levy.maxRateBps} basis points; ${twoPeople}.`;
    }
  }
  if (input.specificPaise !== undefined) {
    if (levy.maxSpecificPaise === undefined) {
      return `${levy.code} has no highest amount per unit (maxSpecificPaise) in tax.levies.list: Finance and a second person set it there first.`;
    }
    if (input.specificPaise > BigInt(levy.maxSpecificPaise)) {
      return `${levy.code}’s amount per unit is at most ${levy.maxSpecificPaise} paise; ${twoPeople}.`;
    }
  }
  return null;
}

/**
 * Why a levy's rate for a code cannot be added: its shape (`levyRateShapeProblems`), then the
 * levy's ceilings (`levyCeilingProblem`); empty when it can. Used by staff's `addLevyRate` and by
 * a rule pack's `levy_rate` rows (adaptability.md §4.5), each against the levy listed then.
 */
export function levyRateProblems(
  levy: ListedLevy,
  input: Pick<LevyRateInput, 'rateBps' | 'specificPaise' | 'uqc' | 'citation'>,
): string[] {
  const shape = levyRateShapeProblems(levy, input);
  if (shape.length > 0) return shape;
  const ceiling = levyCeilingProblem(levy, input);
  return ceiling ? [ceiling] : [];
}

const isUniqueViolation = (error: unknown): boolean =>
  ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code === '23505';

export function createLevyRates(deps: { db: Db; clock: Clock; settings: SettingsReader }) {
  const { db, clock, settings } = deps;

  return {
    /** The levies in force at `at` (default now), and their `tax.levies.list` row. */
    leviesInForce: (at?: Date) => leviesAt(settings, at),

    /**
     * The levies besides GST a supply of this HSN or SAC bears at `at`, each with its rate and
     * the rows it came from: [] when none falls on it (always, while GST is the only levy);
     * undefined when one does but cannot be priced for this line (no rate for its UQC), which
     * callers treat as a missing tax rate.
     */
    async levyCharges(
      supply: Supply,
      code: string,
      uqc: string | null,
      at: Date,
    ): Promise<LevyCharge[] | undefined> {
      const { levies, rowId } = leviesAt(settings, at);
      const applicable = levies.filter((l) => l.code !== GST_LEVY && appliesToSupply(l, supply));
      if (applicable.length === 0) return [];
      const codes = codeChain(code);
      if (codes.length === 0) return [];
      const rows = await db
        .select()
        .from(taxLevyRates)
        .where(
          and(
            inArray(
              taxLevyRates.levyCode,
              applicable.map((l) => l.code),
            ),
            inArray(taxLevyRates.code, codes),
            lte(taxLevyRates.effectiveFrom, at),
          ),
        )
        .orderBy(desc(taxLevyRates.effectiveFrom));
      const charges: LevyCharge[] = [];
      for (const levy of applicable) {
        const row = rateFor(levy, rows, codes, uqc);
        if (row === undefined) continue;
        if (row === null) return undefined;
        charges.push({
          code: levy.code,
          computation: levy.computation,
          base: levy.base,
          rateBps: BigInt(row.rateBps),
          specificPaise: row.specificPaise,
          uqc: row.uqc,
          rateId: row.id,
          settingRowId: rowId,
          // R3-16: the document keeps how it printed and reported the levy then.
          label: levy.invoiceLabel,
          returnColumn: levy.returnColumn,
        });
      }
      return charges;
    },

    listLevyRates(filter: { levyCode?: string | undefined; code?: string | undefined } = {}) {
      return db
        .select()
        .from(taxLevyRates)
        .where(
          and(
            filter.levyCode ? eq(taxLevyRates.levyCode, filter.levyCode) : undefined,
            filter.code ? eq(taxLevyRates.code, filter.code) : undefined,
          ),
        )
        .orderBy(
          asc(taxLevyRates.levyCode),
          asc(taxLevyRates.code),
          desc(taxLevyRates.effectiveFrom),
        )
        .limit(500);
    },

    /**
     * A levy's rate for a code (I4), cited, from the start of the next IST day or later: one
     * person adds it, so it never takes effect the day it is added. The levy must be in
     * `tax.levies.list` from that date and not GST (GST's rates are `tax_rates`); a computation with a
     * specific part needs the paise per unit and its UQC, an ad valorem one has none, and a
     * specific one no rate; and the rate is within the ceilings two people listed on the levy
     * (`LEVY_RATE_NOT_ALLOWED`, LEVY-1).
     */
    async addLevyRate(input: LevyRateInput, actor: LevyRateActor): Promise<LevyRate> {
      const soonest = nextIstDayStart(clock.now());
      if (input.effectiveFrom.getTime() < soonest.getTime()) {
        throw new AppError(
          'EFFECTIVE_TOO_SOON',
          422,
          `A levy rate takes effect from the start of a later day, ${soonest.toISOString()} at the soonest.`,
          { soonest: soonest.toISOString() },
        );
      }
      const citation = input.citation.trim();
      if (citation.length === 0 || citation.length > MAX_LEVY_CITATION) {
        throw new AppError(
          'LEVY_RATE_INVALID',
          422,
          `Cite the notification or advice the rate comes from, in 1 to ${MAX_LEVY_CITATION} characters.`,
        );
      }
      const levy = leviesAt(settings, input.effectiveFrom).levies.find(
        (l) => l.code === input.levyCode,
      );
      if (!levy || levy.code === GST_LEVY) {
        throw new AppError(
          'LEVY_UNKNOWN',
          422,
          input.levyCode === GST_LEVY
            ? 'GST rates are set per HSN or SAC as GST rates, not as a levy.'
            : `No levy ${input.levyCode} is in force from then; Finance adds it to the levies first.`,
        );
      }
      const problem = levyRateShapeProblems(levy, input)[0];
      if (problem) throw new AppError('LEVY_RATE_INVALID', 422, problem);
      // LEVY-1: one person's rate stays within what two people listed for the levy.
      const above = levyCeilingProblem(levy, input);
      if (above) {
        throw new AppError('LEVY_RATE_NOT_ALLOWED', 422, above, {
          maxRateBps: levy.maxRateBps ?? null,
          maxSpecificPaise: levy.maxSpecificPaise ?? null,
        });
      }
      try {
        return await db.transaction(async (tx) => {
          const [row] = await tx
            .insert(taxLevyRates)
            .values({
              id: newId('tlr'),
              levyCode: input.levyCode,
              code: input.code,
              rateBps: input.rateBps,
              specificPaise: input.specificPaise ?? null,
              uqc: input.uqc ?? null,
              effectiveFrom: input.effectiveFrom,
              citation,
              createdBy: actor.userId,
              createdAt: clock.now(),
            })
            .returning();
          if (!row) throw new Error('insert returned no row');
          await writeAudit(
            tx,
            {
              actor: { type: 'user', id: actor.userId },
              action: 'pricing.levy_rate.added',
              aggregate: { type: 'pricing_config', id: `levy:${row.levyCode}:${row.code}` },
              after: {
                rateId: row.id,
                rateBps: row.rateBps,
                specificPaise: row.specificPaise?.toString() ?? null,
                uqc: row.uqc,
                effectiveFrom: row.effectiveFrom.toISOString(),
                citation: row.citation,
              },
              ...(actor.requestId ? { requestId: actor.requestId } : {}),
            },
            clock,
          );
          return row;
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AppError('CONFLICT', 409, 'A rate for that levy, code, unit and time exists.');
        }
        throw error;
      }
    },
  };
}

export type LevyRates = ReturnType<typeof createLevyRates>;
