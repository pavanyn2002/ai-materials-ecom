// Pricing's tables as a rule pack writes them (docs/design/adaptability.md §4.5, closing R2-76's
// "no per-HSN rows"): a v2 pack's `gst_rate` and `levy_rate` rows are diffed against `tax_rates`
// and `tax_levy_rates`, checked as staff's rates are (a GST rate the register allows from its
// date, `assertGstRateAllowed`; a levy rate that fits the levy listed then, `levyRateProblems`),
// and written at activation in the pack's transaction, append-only and audited with the pack. Two
// people decide a pack, so its rows take C4's lead (five minutes) rather than staff's next day.
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { inArray } from 'drizzle-orm';
import type { ActiveRow, PackTables, SettingsReader } from '../settings';
import { GST_LEVY, type LevyDefinition } from './levies';
import { levyRateProblems } from './levy-rates';
import { leviesAt } from './levy-settings';
import {
  GST_RATE_KEY,
  gstRateScope,
  LEVY_RATE_KEY,
  levyRateScope,
  tableScope,
} from './pack-families';
import { taxLevyRates, taxRates } from './schema';
import { assertGstRateAllowed } from './settings';

/** A `table:` row's value as the families write it and the diff compares it. */
interface RateValue {
  rateBps: number;
  specificPaise?: number | null;
}

const messageOf = (error: unknown) =>
  error instanceof AppError ? error.message : (error as Error).message;

export function createPackTables(deps: { clock: Clock }): PackTables {
  const { clock } = deps;
  return {
    async rows(q: Db | Tx, codes: readonly string[]): Promise<ActiveRow[]> {
      const gst = await q
        .select()
        .from(taxRates)
        .where(inArray(taxRates.code, [...codes]));
      const levies = await q
        .select()
        .from(taxLevyRates)
        .where(inArray(taxLevyRates.code, [...codes]));
      return [
        ...gst.map((r) => ({
          id: `tax_rate:${r.code}:${r.effectiveFrom.toISOString()}`,
          key: GST_RATE_KEY,
          scope: gstRateScope(r.code),
          value: { rateBps: r.rateBps },
          validFrom: r.effectiveFrom,
        })),
        ...levies.map((r) => ({
          id: r.id,
          key: LEVY_RATE_KEY,
          scope: levyRateScope(r.levyCode, r.code, r.uqc),
          value: {
            rateBps: r.rateBps,
            specificPaise: r.specificPaise === null ? null : Number(r.specificPaise),
          },
          validFrom: r.effectiveFrom,
        })),
      ];
    },

    problems(row, reader: SettingsReader): string[] {
      const value = row.value as RateValue;
      // The families shape these rows; the port checks again what its tables would take.
      if (!/^\d{4,8}$/.test(tableScope(row.scope).code))
        return ['the code is an HSN or SAC of 4 to 8 digits'];
      if (typeof row.value !== 'object' || row.value === null || !Number.isInteger(value.rateBps))
        return ['the rate is a whole number of basis points'];
      if (
        value.specificPaise !== null &&
        value.specificPaise !== undefined &&
        !(Number.isSafeInteger(value.specificPaise) && value.specificPaise >= 0)
      )
        return ['a specific amount is whole paise per unit'];
      if (row.key === GST_RATE_KEY) {
        try {
          assertGstRateAllowed(reader, value.rateBps, row.validFrom);
          return [];
        } catch (error) {
          return [messageOf(error)];
        }
      }
      if (row.key !== LEVY_RATE_KEY) return [`${row.key} is not one of Pricing's tables`];
      const { levy: code, uqc } = tableScope(row.scope);
      let levies: readonly LevyDefinition[];
      try {
        levies = leviesAt(reader, row.validFrom).levies;
      } catch (error) {
        return [messageOf(error)];
      }
      const listed = levies.find((l) => l.code === code);
      if (!listed || listed.code === GST_LEVY) {
        return [
          `no levy ${code} is in tax.levies.list from then: a levy row of the pack, or Finance, adds it first`,
        ];
      }
      return levyRateProblems(listed, {
        rateBps: value.rateBps,
        specificPaise:
          value.specificPaise === null || value.specificPaise === undefined
            ? undefined
            : BigInt(value.specificPaise),
        uqc: uqc ?? undefined,
        citation: row.citation,
      });
    },

    async insert(tx, row, by, now): Promise<void> {
      const value = row.value as RateValue;
      const { levy, code, uqc } = tableScope(row.scope);
      const audit = (action: string, aggregate: string, after: Record<string, unknown>) =>
        writeAudit(
          tx,
          {
            actor: { type: 'staff', id: by.activatedBy },
            action,
            aggregate: { type: 'pricing_config', id: aggregate },
            after: { ...after, citation: row.citation, packId: by.packId, pack: by.pack },
            ...(by.requestId ? { requestId: by.requestId } : {}),
          },
          clock,
        );
      if (row.key === GST_RATE_KEY) {
        await tx.insert(taxRates).values({
          code,
          rateBps: value.rateBps,
          effectiveFrom: row.validFrom,
          createdBy: by.createdBy,
          createdAt: now,
        });
        await audit('pricing.tax_rate.added', `tax:${code}`, {
          rateBps: value.rateBps,
          effectiveFrom: row.validFrom.toISOString(),
        });
        return;
      }
      const specific =
        value.specificPaise === null || value.specificPaise === undefined
          ? null
          : BigInt(value.specificPaise);
      const [added] = await tx
        .insert(taxLevyRates)
        .values({
          id: newId('tlr'),
          levyCode: levy!,
          code,
          rateBps: value.rateBps,
          specificPaise: specific,
          uqc,
          effectiveFrom: row.validFrom,
          citation: row.citation,
          createdBy: by.createdBy,
          createdAt: now,
        })
        .returning();
      await audit('pricing.levy_rate.added', `levy:${levy}:${code}`, {
        rateId: added!.id,
        rateBps: value.rateBps,
        specificPaise: specific?.toString() ?? null,
        uqc,
        effectiveFrom: row.validFrom.toISOString(),
      });
    },
  };
}
