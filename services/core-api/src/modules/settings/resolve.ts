// The value in force (docs/design/configuration.md §5, C2, C6): among a key's active rows, the most
// specific scope first, then the latest `valid_from` at or before the instant; else the shipped
// default, except for statutory keys, which never fall back silently. Pure.
import { AppError } from '@platform/kernel';
import type { SettingDefinition } from './registry';

/** An active row as the cache holds it. */
export interface ActiveRow {
  id: string;
  key: string;
  scope: string;
  value: unknown;
  validFrom: Date;
}

/** The scopes to try, most specific first: the one asked for, then `default`. */
export const scopeChain = (scope = 'default'): string[] =>
  scope === 'default' ? ['default'] : [scope, 'default'];

/** C2: the row in force at `at`, trying each scope of the chain in turn. */
export function rowInForce<R extends ActiveRow>(
  rows: readonly R[],
  at: Date,
  chain: readonly string[],
): R | undefined {
  for (const scope of chain) {
    let best: R | undefined;
    for (const row of rows) {
      if (row.scope !== scope || row.validFrom > at) continue;
      if (!best || row.validFrom > best.validFrom) best = row;
    }
    if (best) return best;
  }
  return undefined;
}

/** The earliest row of exactly this scope that starts after `at`: the console's "next change". */
export const nextScheduled = <R extends ActiveRow>(
  rows: readonly R[],
  at: Date,
  scope: string,
): R | undefined =>
  rows
    .filter((r) => r.scope === scope && r.validFrom > at)
    .sort((a, b) => a.validFrom.getTime() - b.validFrom.getTime())[0];

/**
 * The next change to the value read at `at` in `scope`: the earliest later start of a row of the
 * scope chain, and the value in force from then. Other services switch to it at that instant.
 */
export function nextChange<R extends ActiveRow>(
  definition: SettingDefinition,
  rows: readonly R[],
  at: Date,
  scope?: string,
): { validFrom: Date; value: unknown } | undefined {
  const chain = scopeChain(scope);
  const starts = rows
    .filter((r) => chain.includes(r.scope) && r.validFrom > at)
    .map((r) => r.validFrom.getTime());
  if (starts.length === 0) return undefined;
  const validFrom = new Date(Math.min(...starts));
  return { validFrom, value: resolveValue(definition, rows, validFrom, scope).value };
}

/** C2, C6: the value at `at` and the row it came from (null: the shipped default). */
export function resolveValue<R extends ActiveRow>(
  definition: SettingDefinition,
  rows: readonly R[],
  at: Date,
  scope?: string,
): { value: unknown; row: R | null } {
  const row = rowInForce(rows, at, scopeChain(scope));
  if (row) return { value: row.value, row };
  if (definition.kind === 'statutory') {
    throw new AppError('SETTING_MISSING', 422, `No value of ${definition.key} covers that date.`, {
      key: definition.key,
    });
  }
  return { value: definition.default, row: null };
}
