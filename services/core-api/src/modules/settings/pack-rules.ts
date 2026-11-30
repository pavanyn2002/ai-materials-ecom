// Yearly rule packs (docs/design/configuration.md §2, §3, §5, §10 S5; D33): a JSON file of statutory
// values, each cited, imported as a draft, compared row by row with the register, accepted or
// excluded by one person and activated by another once its golden cases pass. Parsing, the diff,
// the activation plan, the overlaid reader and the golden cases are here. A v2 file (the suite's
// envelope, adaptability.md §4.5) is read by `pack-envelope.ts` into the same rows and cases. Pure.
import { AppError, stateMachine } from '@platform/kernel';
import { z } from 'zod';
import { DATED_LEAD_MS, isFinancialYearStart } from './activation-rules';
import {
  isTableKey,
  MAX_PACK_CASES,
  MAX_PACK_ROWS,
  readSuitePack,
  type PackEnvelope,
  type PackFamily,
  type PackRowSource,
} from './pack-envelope';
import { scopeProblems, valueProblems, type SettingDefinition } from './registry';
import { resolveValue, rowInForce, type ActiveRow } from './resolve';
import type { SettingsReader } from './service';
import { sameValue } from './types';

export const PACK_STATUSES = ['draft', 'reviewed', 'active', 'rejected'] as const;
export type PackStatus = (typeof PACK_STATUSES)[number];

/** §3: imported → reviewed (every row decided) → active (a second person); reopened to decide again. */
export const PACK = stateMachine<PackStatus>('rule pack', {
  draft: ['reviewed', 'rejected'],
  reviewed: ['active', 'rejected', 'draft'],
  active: [],
  rejected: [],
});

const Instant = z.iso.datetime({ offset: true });

const PackRowFile = z
  .object({
    key: z.string().min(1).max(100),
    scope: z.string().min(1).max(200).default('default'),
    value: z.unknown().refine((v) => v !== undefined, 'a value is required'),
    validFrom: Instant,
    citation: z.string().trim().min(1).max(500),
    note: z.string().trim().max(500).optional(),
    /** The register row the pack means to replace, when its author knew it (informational). */
    supersedes: z.string().max(40).optional(),
  })
  .strict();

const PackCaseFile = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    check: z.string().regex(/^[a-z][A-Za-z0-9]{1,30}$/),
    input: z.record(z.string(), z.unknown()),
    // A case that expects nothing checks nothing.
    expect: z
      .record(z.string(), z.unknown())
      .refine((e) => Object.keys(e).length > 0, 'a case expects at least one result'),
  })
  .strict();

export const PackFile = z
  .object({
    pack: z.string().regex(/^[A-Z]{2}-[A-Z0-9-]{2,30}$/),
    version: z.number().int().min(1).max(999),
    country: z.literal('IN'),
    title: z.string().trim().max(200).optional(),
    /** E.g. who has signed the values off (Q16). */
    note: z.string().trim().max(1000).optional(),
    rows: z.array(PackRowFile).min(1).max(MAX_PACK_ROWS),
    /** §5: a pack is activated only on its golden cases, so it brings at least one. */
    cases: z.array(PackCaseFile).min(1).max(MAX_PACK_CASES),
  })
  .strict();
export type PackFile = z.infer<typeof PackFile>;
export type PackRowInput = z.infer<typeof PackRowFile>;
export type PackCase = z.infer<typeof PackCaseFile>;

/** A pack file of either format as the import works on it; `envelope` only for a v2 file. */
export type ParsedPack = Omit<PackFile, 'rows'> & {
  rows: PackRowSource[];
  envelope: PackEnvelope | null;
};

const packInvalid = (problems: string[]) =>
  new AppError('PACK_INVALID', 422, 'That rule pack cannot be imported.', { problems });

/** C1: why a pack row does not fit the registry; empty when it does. */
export function packRowProblems(
  definition: SettingDefinition | undefined,
  row: PackRowInput,
): string[] {
  if (!definition) return [`${row.key} is not a setting`];
  // Packs carry the law's numbers; commercial and brand values are the company's own (§1).
  if (definition.kind !== 'statutory') return ['a pack carries statutory settings only'];
  // C7: a published policy's number changes with its next version, through the console.
  if (definition.policy) return ['a policy-bound setting changes through the console'];
  const problems = [
    ...scopeProblems(definition, row.scope),
    ...valueProblems(definition, row.value).map((p) => `the value ${p}`),
  ];
  if (row.key.startsWith('invoice.series.') && !isFinancialYearStart(new Date(row.validFrom)))
    problems.push('an invoice series starts only on 1 April, 00:00 IST');
  return problems;
}

/** A v1 file read as the import works on it. */
function readV1(raw: unknown): ParsedPack {
  const parsed = PackFile.safeParse(raw);
  if (!parsed.success) {
    throw packInvalid(
      parsed.error.issues
        .slice(0, 50)
        .map((issue) => `${issue.path.join('.') || 'file'}: ${issue.message}`),
    );
  }
  return { ...parsed.data, envelope: null };
}

/**
 * Parses a pack file, v1 or v2 (`format: 'suite:statutory-pack/1'`, its rows read through
 * `families`), and checks every setting row against the registry (C1); 422 PACK_INVALID if not.
 * A family's `table:` rows are checked by their module at import (`packs.ts`).
 */
export function parsePack(
  text: string,
  registry: ReadonlyMap<string, SettingDefinition>,
  families: readonly PackFamily[] = [],
): ParsedPack {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw packInvalid(['the file is not JSON']);
  }
  let file: ParsedPack;
  if (raw !== null && typeof raw === 'object' && 'format' in raw) {
    const read = readSuitePack(raw, families);
    if (!read.pack) throw packInvalid(read.problems.slice(0, 100));
    file = read.pack;
  } else {
    file = readV1(raw);
  }
  const seen = new Set<string>();
  const problems = file.rows.flatMap((row, i) => {
    const id = `${row.key} ${row.scope} ${new Date(row.validFrom).toISOString()}`;
    // Only a v2 family makes a `table:` row (its module checks it next); a v1 file's row of such
    // a key is not a setting, as before, so it never skips the family's and the registry's checks.
    const own =
      file.envelope && isTableKey(row.key) ? [] : packRowProblems(registry.get(row.key), row);
    if (seen.has(id)) own.push('appears twice in the pack');
    seen.add(id);
    const where = row.rowKey ? `rows ${row.rowKey}` : `rows.${i}`;
    return own.map((p) => `${where} (${row.key}): ${p}`);
  });
  if (problems.length > 0) throw packInvalid(problems.slice(0, 100));
  return file;
}

/**
 * How a row meets the register (§4): `new` (no value of this key and scope yet), `changed` or
 * `unchanged` against the value in force at its start, `present` (that very row is on the
 * register already) or `conflict` (a row of this key and scope starts at or after it: staff's,
 * added since the last pack).
 */
export const ROW_CHANGES = ['new', 'changed', 'unchanged', 'present', 'conflict'] as const;
export type RowChange = (typeof ROW_CHANGES)[number];
export const ROW_DECISIONS = ['accept', 'exclude'] as const;
export type RowDecision = (typeof ROW_DECISIONS)[number];

export interface RegisterRef {
  rowId: string;
  value: unknown;
  validFrom: string;
}

/** A pack row as the manifest keeps it: the file's row, its diff, and the reviewer's decision. */
export interface PackRow {
  /** The register row's id once activated; assigned at import, so decisions name it. */
  id: string;
  key: string;
  scope: string;
  value: unknown;
  validFrom: string;
  citation: string;
  note: string | null;
  supersedes: string | null;
  change: RowChange;
  current: RegisterRef | null;
  conflicts: RegisterRef[];
  decision: RowDecision | null;
  decidedBy: string | null;
  decidedAt: string | null;
  /** Set at activation: the start it took on the register, or why it was not added. */
  outcome?:
    { kind: 'added'; validFrom: string; clamped: boolean } | { kind: 'skipped'; reason: string };
  /** A v2 row's family, row key and confidence (§4.5); absent on a v1 pack's rows. */
  family?: string | null | undefined;
  rowKey?: string | null | undefined;
  confidence?: 'verified' | 'likely' | null | undefined;
}

export interface PackManifest {
  rows: PackRow[];
  cases: PackCase[];
  /** A v2 pack's envelope: its year, law, sources and sign-off (§4.5); absent for v1. */
  envelope?: PackEnvelope | undefined;
}

const refOf = (row: ActiveRow): RegisterRef => ({
  rowId: row.id,
  value: row.value,
  validFrom: row.validFrom.toISOString(),
});

/** One row's change against the active rows of its key (any scope; only its own scope counts). */
export function changeOf(
  row: Pick<PackRow, 'scope' | 'value' | 'validFrom'>,
  keyRows: readonly ActiveRow[],
): { change: RowChange; current: RegisterRef | null; conflicts: RegisterRef[] } {
  const start = new Date(row.validFrom).getTime();
  const own = keyRows.filter((r) => r.scope === row.scope);
  const present = own.find((r) => r.validFrom.getTime() === start && sameValue(r.value, row.value));
  const conflicts = own
    .filter((r) => r !== present && r.validFrom.getTime() >= start)
    .sort((a, b) => a.validFrom.getTime() - b.validFrom.getTime())
    .map(refOf);
  const before = rowInForce(
    own.filter((r) => r.validFrom.getTime() < start || r === present),
    new Date(start),
    [row.scope],
  );
  const current = before ? refOf(before) : null;
  if (present) return { change: 'present', current, conflicts };
  if (conflicts.length > 0) return { change: 'conflict', current, conflicts };
  if (!current) return { change: 'new', current, conflicts };
  return {
    change: sameValue(current.value, row.value) ? 'unchanged' : 'changed',
    current,
    conflicts,
  };
}

/** Why a row may not be accepted; null when it may. */
export function acceptBlocked(
  row: Pick<PackRow, 'change' | 'conflicts' | 'validFrom'>,
): string | null {
  if (row.change === 'present') return 'This value is already on the register from that date.';
  const start = new Date(row.validFrom).getTime();
  if (row.conflicts.some((c) => new Date(c.validFrom).getTime() === start))
    return 'Another value of this setting starts at that moment; exclude this row.';
  return null;
}

/** §4: the manifest of a freshly imported pack. A row already on the register is excluded. */
export function diffPack(
  pack: Pick<ParsedPack, 'rows' | 'cases'> & { envelope?: PackEnvelope | null },
  ids: readonly string[],
  rowsOf: (key: string) => readonly ActiveRow[],
  importedAt: Date,
): PackManifest {
  return {
    rows: pack.rows.map((row, i) => {
      const file = {
        scope: row.scope,
        value: row.value,
        validFrom: new Date(row.validFrom).toISOString(),
      };
      const diff = changeOf(file, rowsOf(row.key));
      const auto = diff.change === 'present';
      return {
        id: ids[i]!,
        key: row.key,
        ...file,
        citation: row.citation,
        note: row.note ?? null,
        supersedes: row.supersedes ?? null,
        ...diff,
        decision: auto ? 'exclude' : null,
        decidedBy: auto ? 'system' : null,
        decidedAt: auto ? importedAt.toISOString() : null,
        ...(row.family
          ? { family: row.family, rowKey: row.rowKey ?? null, confidence: row.confidence ?? null }
          : {}),
      };
    }),
    cases: pack.cases,
    ...(pack.envelope ? { envelope: pack.envelope } : {}),
  };
}

export interface RowCounts {
  new: number;
  changed: number;
  unchanged: number;
  present: number;
  conflict: number;
  accepted: number;
  excluded: number;
  undecided: number;
}

export function countRows(rows: readonly PackRow[]): RowCounts {
  const counts: RowCounts = {
    new: 0,
    changed: 0,
    unchanged: 0,
    present: 0,
    conflict: 0,
    accepted: 0,
    excluded: 0,
    undecided: 0,
  };
  for (const row of rows) {
    counts[row.change] += 1;
    if (row.decision === 'accept') counts.accepted += 1;
    else if (row.decision === 'exclude') counts.excluded += 1;
    else counts.undecided += 1;
  }
  return counts;
}

export interface PlannedRow {
  row: PackRow;
  /** The start it takes on the register. */
  validFrom: Date;
  /** True when its date had passed: it starts from activation instead (C4). */
  clamped: boolean;
}

export interface ActivationPlan {
  add: PlannedRow[];
  skip: { row: PackRow; reason: string }[];
  /** Rows that must start on their date and cannot, so the pack cannot be activated (PACK_STALE). */
  stale: PackRow[];
}

/**
 * C4 for packs: an accepted row starts on its own date when that is at least five minutes away.
 * A date already passed never rewrites history: of a key and scope's passed rows, the latest
 * starts five minutes after activation (the law has applied since its date; the register catches
 * up) and the earlier ones are superseded. A passed row is skipped when its value is already in
 * force, or when the register's row in force then started after the pack's date: staff corrected
 * the value since, and the older pack row must not undo that. A row that must start on 1 April
 * (an invoice series) cannot move: it is `stale`.
 */
export function planActivation(
  rows: readonly PackRow[],
  rowsOf: (key: string) => readonly ActiveRow[],
  now: Date,
): ActivationPlan {
  const earliest = new Date(now.getTime() + DATED_LEAD_MS);
  const accepted = rows.filter((r) => r.decision === 'accept');
  const fixedDate = (r: PackRow) => r.key.startsWith('invoice.series.');
  const stale = accepted.filter((r) => fixedDate(r) && new Date(r.validFrom) < earliest);
  const add: PlannedRow[] = [];
  const skip: { row: PackRow; reason: string }[] = [];
  const groups = new Map<string, PackRow[]>();
  for (const row of accepted.filter((r) => !stale.includes(r))) {
    const id = `${row.key}\u0000${row.scope}`;
    groups.set(id, [...(groups.get(id) ?? []), row]);
  }
  for (const group of groups.values()) {
    const sorted = [...group].sort(
      (a, b) => new Date(a.validFrom).getTime() - new Date(b.validFrom).getTime(),
    );
    const passed = sorted.filter((r) => new Date(r.validFrom) < earliest);
    const latest = passed.at(-1);
    for (const row of passed) {
      if (row !== latest) {
        skip.push({ row, reason: `superseded by the pack's later row from ${latest!.validFrom}` });
        continue;
      }
      const inForce = rowInForce(
        rowsOf(row.key).filter((r) => r.scope === row.scope),
        earliest,
        [row.scope],
      );
      if (inForce && inForce.validFrom > new Date(row.validFrom)) {
        skip.push({
          row,
          reason: `superseded by a later register row from ${inForce.validFrom.toISOString()}`,
        });
        continue;
      }
      if (inForce && sameValue(inForce.value, row.value)) {
        skip.push({ row, reason: 'already the value in force' });
        continue;
      }
      add.push({ row, validFrom: earliest, clamped: true });
    }
    for (const row of sorted.filter((r) => new Date(r.validFrom) >= earliest))
      add.push({ row, validFrom: new Date(row.validFrom), clamped: false });
  }
  return { add, skip, stale };
}

/** The rows a plan adds, at the starts they will take: what the golden cases run on (§5). */
export const plannedAsActive = (add: readonly PlannedRow[]): ActiveRow[] =>
  add.map(({ row, validFrom }) => ({
    id: row.id,
    key: row.key,
    scope: row.scope,
    value: row.value,
    validFrom,
  }));

/** The keys a plan adds that no golden case reads: activation refuses them (PACK_UNCHECKED). */
export const uncheckedKeys = (add: readonly PlannedRow[], cases: readonly CaseResult[]) => {
  const read = new Set(cases.flatMap((c) => c.reads));
  return [...new Set(add.map((a) => a.row.key))].filter((key) => !read.has(key)).sort();
};

/** A reader over the register with extra rows laid over it: what the engines see in a case. */
export function overlayReader(
  registry: ReadonlyMap<string, SettingDefinition>,
  rowsOf: (key: string) => readonly ActiveRow[],
  extra: readonly ActiveRow[],
): SettingsReader {
  const resolve = (key: string, at: Date | undefined, scope: string | undefined) => {
    const definition = registry.get(key);
    if (!definition) throw new AppError('SETTING_INVALID', 422, `${key} is not a setting.`);
    if (!at) throw new Error('A golden case reads at its own instant.');
    const rows = [...rowsOf(key), ...extra.filter((r) => r.key === key)];
    return resolveValue(definition, rows, at, scope);
  };
  return {
    at: (setting, at, scope) => resolve(setting.key, at, scope).value as never,
    ref: (setting, at, scope) => {
      const { value, row } = resolve(setting.key, at, scope);
      return { key: setting.key, rowId: row?.id ?? null, value };
    },
  };
}

/** A key's register rows with a case's overlay laid over them: how a case reads `table:` rows. */
export type RowsReader = (key: string) => readonly ActiveRow[];

/** The register's rows of a key and the planned rows laid over them. */
export const overlayRows =
  (rowsOf: (key: string) => readonly ActiveRow[], extra: readonly ActiveRow[]): RowsReader =>
  (key) => [...rowsOf(key), ...extra.filter((r) => r.key === key)];

/**
 * A golden case's check: what it computed, or undefined when this runner does not know it. `rows`
 * serves the `table:` rows (a GST or levy rate per HSN, §4.5) with the pack's laid over them.
 */
export type CaseRunner = (
  reader: SettingsReader,
  check: string,
  input: Record<string, unknown>,
  rows?: RowsReader,
) => Record<string, unknown> | undefined;

export interface CaseResult {
  name: string;
  check: string;
  pass: boolean;
  actual: Record<string, unknown> | null;
  problems: string[];
  /** The settings the case read: every key a pack adds must be read by one (PACK_UNCHECKED). */
  reads: string[];
}

/** A reader that notes which keys are read through it, settings and `table:` rows alike. */
function tracked(
  reader: SettingsReader,
  rowsOf: RowsReader,
): { reader: SettingsReader; rows: RowsReader; reads: Set<string> } {
  const reads = new Set<string>();
  return {
    reads,
    rows: (key) => {
      reads.add(key);
      return rowsOf(key);
    },
    reader: {
      at: (setting, at, scope) => {
        reads.add(setting.key);
        return reader.at(setting, at, scope);
      },
      ref: (setting, at, scope) => {
        reads.add(setting.key);
        return reader.ref(setting, at, scope);
      },
    },
  };
}

/**
 * A case's instant: a date is noon IST that day (clear of midnight starts); a datetime as given.
 * Throws on anything else.
 */
export function caseInstant(value: unknown): Date {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value))
    return new Date(`${value}T12:00:00+05:30`);
  if (typeof value === 'string' && Instant.safeParse(value).success) return new Date(value);
  throw new Error('input.at must be a date (YYYY-MM-DD) or a datetime with its offset');
}

/** The built-in check: a setting's value at an instant, e.g. the TDS section's label (§5). */
export const valueCase =
  (registry: ReadonlyMap<string, SettingDefinition>): CaseRunner =>
  (reader, check, input) => {
    if (check !== 'value') return undefined;
    const key = typeof input.key === 'string' ? input.key : '';
    const definition = registry.get(key);
    if (!definition) throw new Error(`input.key ${key || '(none)'} is not a setting`);
    const scope = typeof input.scope === 'string' ? input.scope : undefined;
    return { value: reader.at(definition, caseInstant(input.at), scope) };
  };

/** Runs every case on `reader`; a case fails on a mismatch, an unknown check or a thrown error. */
export function runCases(
  cases: readonly PackCase[],
  reader: SettingsReader,
  runners: readonly CaseRunner[],
  rows: RowsReader = () => [],
): CaseResult[] {
  return cases.map((c, i) => {
    const name = c.name ?? `${c.check} #${i + 1}`;
    const seen = tracked(reader, rows);
    const failed = (problem: string): CaseResult => ({
      name,
      check: c.check,
      pass: false,
      actual: null,
      problems: [problem],
      reads: [...seen.reads].sort(),
    });
    let actual: Record<string, unknown> | undefined;
    try {
      for (const run of runners) {
        actual = run(seen.reader, c.check, c.input, seen.rows);
        if (actual) break;
      }
    } catch (error) {
      return failed(
        error instanceof AppError ? `${error.code}: ${error.message}` : (error as Error).message,
      );
    }
    if (!actual) return failed('unknown check');
    const problems = Object.entries(c.expect).flatMap(([field, expected]) =>
      sameValue(actual![field], expected)
        ? []
        : [
            `${field}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual![field] ?? null)}`,
          ],
    );
    return {
      name,
      check: c.check,
      pass: problems.length === 0,
      actual,
      problems,
      reads: [...seen.reads].sort(),
    };
  });
}

/** IST month and year of an instant (a year runs 1 April to 31 March). */
const istYearMonth = (at: Date) => {
  const ist = new Date(at.getTime() + 330 * 60_000);
  return { year: ist.getUTCFullYear(), month: ist.getUTCMonth() + 1, day: ist.getUTCDate() };
};

/**
 * §10 S5's reminder: in March, the statutory keys tagged `yearly` with no row starting on the
 * coming 1 April (00:00 IST). Null outside March or when every key has its row.
 */
export function yearlyDue(
  definitions: Iterable<SettingDefinition>,
  rowsOf: (key: string) => readonly ActiveRow[],
  now: Date,
): { financialYear: string; startsAt: Date; week: number; keys: string[] } | null {
  const { year, month, day } = istYearMonth(now);
  if (month !== 3) return null;
  const startsAt = new Date(`${year}-04-01T00:00:00+05:30`);
  const keys = [...definitions]
    .filter((d) => d.kind === 'statutory' && d.tags?.includes('yearly'))
    .filter(
      (d) =>
        !rowsOf(d.key).some(
          (r) => r.scope === 'default' && r.validFrom.getTime() === startsAt.getTime(),
        ),
    )
    .map((d) => d.key)
    .sort();
  if (keys.length === 0) return null;
  return {
    financialYear: `${year}-${String((year + 1) % 100).padStart(2, '0')}`,
    startsAt,
    // One reminder a week of March: days 1-7, 8-14, 15-21, 22-28, 29-31.
    week: Math.floor((day - 1) / 7) + 1,
    keys,
  };
}
