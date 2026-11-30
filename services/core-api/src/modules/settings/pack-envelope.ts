// Rule packs v2 (docs/design/adaptability.md §4.5, SCR-0039 point 4): the suite's envelope,
// `suite:statutory-pack/1`, read beside the v1 file (`pack-rules.ts`). A v2 file has a manifest
// (the year, the law, the sources and the sign-off), rows of named families, each dated in India
// dates and cited against a listed source, and golden cases by kind. Each row stands for one or
// more register rows: a family (declared by the module that owns its settings or tables, e.g.
// Pricing's `gst_rate`) turns it into setting rows, or into `table:` rows written into that
// module's tables at activation. From there a v2 pack is a pack: diffed, decided, reviewed and
// activated by a second person exactly as v1. Pure.
import { z } from 'zod';
import type { PackCase, PackRowInput } from './pack-rules';

export const MAX_PACK_ROWS = 500;
export const MAX_PACK_CASES = 200;
/** The file as uploaded: a year's pack is a few hundred rows at most. */
export const MAX_PACK_BYTES = 512 * 1024;

export const SUITE_PACK_FORMAT = 'suite:statutory-pack/1';
export const DATE_CONVENTION = 'valid_to exclusive; Asia/Kolkata';
/** A register row a family writes into its module's table (not a setting) at activation. */
export const TABLE_KEY_PREFIX = 'table:';
export const isTableKey = (key: string): boolean => key.startsWith(TABLE_KEY_PREFIX);

const realDay = (day: string) => {
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day;
};
const Day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'a date is YYYY-MM-DD')
  .refine(realDay, 'not a calendar date');
const Text = z.string().trim().min(1).max(500);
const SourceId = z.string().regex(/^[A-Z0-9][A-Z0-9-]{0,15}$/);
const RowKey = z.string().regex(/^[0-9A-Z][0-9A-Z-]{0,31}$/);
/** Something a row or case needs of the release that applies it (SCR-0039); none is known yet. */
const Capability = z.string().regex(/^[A-Z][A-Z0-9_]{1,62}$/);

const Citation = z
  .object({
    act: Text.nullable(),
    section: Text.nullable(),
    notification: Text.nullable(),
    date: Day.nullable(),
    sourceId: SourceId,
  })
  .strict()
  .refine((c) => c.act !== null || c.notification !== null, {
    message: 'a citation names its Act or its notification',
  });

const Source = z
  .object({
    id: SourceId,
    title: Text,
    url: z
      .string()
      .max(2000)
      .regex(/^https:\/\/[!-~]+$/)
      .nullable(),
    kind: z.enum(['PRIMARY', 'SECONDARY']),
  })
  .strict();

const SignOff = z
  .object({
    status: z.enum(['PENDING_SPECIALIST', 'SIGNED_OFF']),
    reviewer: Text.nullable(),
    date: Day.nullable(),
    reference: Text.nullable(),
  })
  .strict()
  .refine(
    (s) =>
      s.status !== 'SIGNED_OFF' || (s.reviewer !== null && s.date !== null && s.reference !== null),
    { message: 'a sign-off names its reviewer, date and reference' },
  );

const Manifest = z
  .object({
    packId: z.string().regex(/^[A-Z]{2}-[A-Z0-9-]{2,30}$/),
    packVersion: z.string().regex(/^v[1-9][0-9]{0,2}$/),
    country: z.literal('IN'),
    /** The financial year the pack is for; `to` is exclusive. */
    fiscalYear: z.object({ from: Day, to: Day }).strict(),
    lawBasis: z.array(Text).min(1).max(20),
    dateConvention: z.literal(DATE_CONVENTION),
    basedOn: z
      .string()
      .regex(/^[A-Z]{2}-[A-Z0-9-]{2,30}\/v[1-9][0-9]{0,2}$/)
      .nullable(),
    sources: z.array(Source).min(1).max(50),
    signOff: SignOff,
    preparedBy: Text,
    title: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

const Row = z
  .object({
    rowKey: RowKey,
    family: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
    key: z.string().min(1).max(64),
    dimensions: z.record(z.string(), z.string().min(1).max(40)).default({}),
    value: z.record(z.string(), z.unknown()),
    validFrom: Day,
    validTo: Day.nullable(),
    citation: Citation,
    confidence: z.enum(['verified', 'likely']),
    supersedes: z.array(z.string().min(1).max(100)).max(20).default([]),
    requires: z.array(Capability).max(20).default([]),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();

const GoldenCase = z
  .object({
    caseId: RowKey,
    kind: z.string().regex(/^[a-z][A-Za-z0-9]{1,30}$/),
    /** The case's instant: noon IST that day, as a v1 case's `at`. */
    taxDate: Day,
    inputs: z.record(z.string(), z.unknown()),
    expect: z
      .record(z.string(), z.unknown())
      .refine((e) => Object.keys(e).length > 0, 'a case expects at least one result'),
    requires: z.array(Capability).max(20).default([]),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();

export const SuitePackFile = z
  .object({
    format: z.literal(SUITE_PACK_FORMAT),
    manifest: Manifest,
    rows: z.array(Row).min(1).max(MAX_PACK_ROWS),
    /** Facts used only to check rows: kept in the file (and its SHA-256), not applied. */
    references: z.array(z.record(z.string(), z.unknown())).max(200).default([]),
    /** §5: a pack is activated only on its golden cases, so it brings at least one. */
    goldenCases: z.array(GoldenCase).min(1).max(MAX_PACK_CASES),
  })
  .strict();
export type SuitePackFile = z.infer<typeof SuitePackFile>;
export type SuitePackRow = z.infer<typeof Row>;
export type PackCitation = z.infer<typeof Citation>;
export type PackSource = z.infer<typeof Source>;
export type PackSignOff = z.infer<typeof SignOff>;

/** What a v2 pack's manifest keeps of its envelope beside its rows and cases. */
export interface PackEnvelope {
  format: typeof SUITE_PACK_FORMAT;
  fiscalYear: { from: string; to: string };
  lawBasis: string[];
  basedOn: string | null;
  sources: PackSource[];
  signOff: PackSignOff;
  preparedBy: string;
  /** How many reference facts the file brought (they are not applied). */
  references: number;
}

/** A register row one file row stands for: a setting's key and scope, or a `table:` row. */
export interface FamilyRow {
  key: string;
  scope: string;
  value: unknown;
}

/**
 * A row family (§4.5): how one file row of the family becomes register rows, declared by the
 * module that owns them. `problems` are the row's own (its key, dimensions and value's shape);
 * each setting row is then checked against the registry as any pack row is (C1), and each
 * `table:` row by the owning module against the settings in force at its date.
 */
export interface PackFamily {
  family: string;
  expand(row: Pick<SuitePackRow, 'key' | 'dimensions' | 'value'>): {
    rows: FamilyRow[];
    problems: string[];
  };
}

/** A pack row with where it came from in a v2 file (absent for a v1 row). */
export type PackRowSource = PackRowInput & {
  family?: string | undefined;
  rowKey?: string | undefined;
  confidence?: 'verified' | 'likely' | undefined;
};

/** A v2 file read into the pack the rest of the import works on. */
export interface SuitePack {
  pack: string;
  version: number;
  country: 'IN';
  title?: string | undefined;
  note: string;
  rows: PackRowSource[];
  cases: PackCase[];
  envelope: PackEnvelope;
}

/** 00:00 IST of an India date: when a dated row starts (`dateConvention`). */
export const istStart = (day: string) => `${day}T00:00:00+05:30`;

/** A row's citation as the register keeps it: one line, the source named, at most 500 characters. */
export function citationText(c: PackCitation, sources: readonly PackSource[]): string {
  const where = [c.act, c.section].filter((p): p is string => p !== null).join(' ');
  const notification =
    c.notification !== null
      ? c.date !== null
        ? `${c.notification} (${c.date})`
        : c.notification
      : c.date !== null
        ? `dated ${c.date}`
        : null;
  const source = sources.find((s) => s.id === c.sourceId);
  return [where || null, notification, source ? `source ${source.id}: ${source.title}` : null]
    .filter((p): p is string => p !== null)
    .join('; ')
    .slice(0, 500);
}

/** The pack's note: who has signed its values off, or that it awaits the CA (Q16). */
export function signOffNote(signOff: PackSignOff, preparedBy: string): string {
  const text =
    signOff.status === 'SIGNED_OFF'
      ? `Signed off by ${signOff.reviewer} on ${signOff.date} (${signOff.reference}). Prepared by ${preparedBy}.`
      : `Awaiting the CA's sign-off: every value and citation is to be confirmed before a second person activates the pack. Prepared by ${preparedBy}.`;
  return text.slice(0, 1000);
}

const caseName = (caseId: string, notes: string | null | undefined) =>
  (notes ? `${caseId}: ${notes}` : caseId).slice(0, 120);

/**
 * The rows of one key and dimensions follow each other: a `validTo` is the next row's start, and
 * that row sets every register row this one does (a head's field it leaves out stays in force).
 */
function validToProblems(
  rows: readonly SuitePackRow[],
  targets: ReadonlyMap<string, ReadonlySet<string>>,
): string[] {
  const groups = new Map<string, SuitePackRow[]>();
  for (const row of rows) {
    const dims = Object.entries(row.dimensions)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('|');
    const id = `${row.family}\u0000${row.key}\u0000${dims}`;
    groups.set(id, [...(groups.get(id) ?? []), row]);
  }
  const problems: string[] = [];
  for (const group of groups.values()) {
    const sorted = [...group].sort((a, b) => a.validFrom.localeCompare(b.validFrom));
    sorted.forEach((row, i) => {
      if (row.validTo === null) return;
      const next = sorted[i + 1];
      if (row.validTo <= row.validFrom) {
        problems.push(`${row.rowKey}: validTo must be after validFrom`);
      } else if (!next || next.validFrom !== row.validTo) {
        // The register holds a value until the next one starts: a row ends only where the pack
        // (or a later pack) starts its successor.
        problems.push(
          `${row.rowKey}: validTo ${row.validTo} needs the pack's next row of this key from that date`,
        );
      } else {
        const successor = targets.get(next.rowKey);
        const open = [...(targets.get(row.rowKey) ?? [])].filter((t) => !successor?.has(t));
        if (open.length > 0)
          problems.push(
            `${row.rowKey}: validTo ${row.validTo} ends ${open.join(', ')}, which the next row does not set`,
          );
      }
    });
  }
  return problems;
}

/**
 * Reads a v2 file: its envelope's own rules (sources cited, row keys unique, dates within the
 * year, nothing this release lacks), then each row through its family. Problems name the file's
 * row keys and case ids; the registry's checks of the setting rows come after (`parsePack`).
 */
export function readSuitePack(
  raw: unknown,
  families: readonly PackFamily[],
): { pack: SuitePack | null; problems: string[] } {
  const parsed = SuitePackFile.safeParse(raw);
  if (!parsed.success) {
    return {
      pack: null,
      problems: parsed.error.issues
        .slice(0, 50)
        .map((issue) => `${issue.path.join('.') || 'file'}: ${issue.message}`),
    };
  }
  const file = parsed.data;
  const { manifest } = file;
  const problems: string[] = [];
  // India's financial year: 1 April to the next 1 April (exclusive).
  const fyStart = Number(manifest.fiscalYear.from.slice(0, 4));
  if (
    !manifest.fiscalYear.from.endsWith('-04-01') ||
    manifest.fiscalYear.to !== `${fyStart + 1}-04-01`
  )
    problems.push('manifest.fiscalYear: a financial year runs from 1 April to the next 1 April');
  const sourceIds = new Set<string>();
  for (const source of manifest.sources) {
    if (sourceIds.has(source.id)) problems.push(`manifest.sources: ${source.id} is listed twice`);
    sourceIds.add(source.id);
  }
  const byFamily = new Map(families.map((f) => [f.family, f]));
  const rowKeys = new Set<string>();
  const rows: PackRowSource[] = [];
  /** Each file row's register rows (key and scope), for the `validTo` check. */
  const targets = new Map<string, Set<string>>();
  for (const row of file.rows) {
    const own: string[] = [];
    if (rowKeys.has(row.rowKey)) own.push('the row key appears twice');
    rowKeys.add(row.rowKey);
    if (!sourceIds.has(row.citation.sourceId))
      own.push(`the citation's source ${row.citation.sourceId} is not in manifest.sources`);
    if (row.validFrom >= manifest.fiscalYear.to)
      own.push(`starts on ${row.validFrom}, after the pack's year`);
    for (const need of row.requires) own.push(`needs ${need}, which this release does not have`);
    const family = byFamily.get(row.family);
    if (!family) {
      own.push(`the family ${row.family} is not one this release imports`);
    } else {
      const expanded = family.expand(row);
      own.push(...expanded.problems);
      if (expanded.problems.length === 0 && expanded.rows.length === 0)
        own.push('the row stands for no value');
      if (own.length === 0) {
        const note = [row.confidence === 'likely' ? 'Likely, to be confirmed' : null, row.notes]
          .filter(Boolean)
          .join(': ');
        targets.set(row.rowKey, new Set(expanded.rows.map((r) => `${r.key} ${r.scope}`)));
        for (const register of expanded.rows) {
          rows.push({
            key: register.key,
            scope: register.scope,
            value: register.value as PackRowInput['value'],
            validFrom: istStart(row.validFrom),
            citation: citationText(row.citation, manifest.sources),
            ...(note ? { note: note.slice(0, 500) } : {}),
            ...(row.supersedes.length > 0
              ? { supersedes: row.supersedes.join(', ').slice(0, 200) }
              : {}),
            family: row.family,
            rowKey: row.rowKey,
            confidence: row.confidence,
          });
        }
      }
    }
    problems.push(...own.map((p) => `rows ${row.rowKey} (${row.family}): ${p}`));
  }
  problems.push(...validToProblems(file.rows, targets).map((p) => `rows ${p}`));
  if (rows.length > MAX_PACK_ROWS)
    problems.push(`the rows stand for ${rows.length} register rows, more than ${MAX_PACK_ROWS}`);
  const caseIds = new Set<string>();
  const cases: PackCase[] = file.goldenCases.map((c) => {
    if (caseIds.has(c.caseId)) problems.push(`goldenCases ${c.caseId}: the case id appears twice`);
    caseIds.add(c.caseId);
    if ('at' in c.inputs)
      problems.push(`goldenCases ${c.caseId}: the case's date is its taxDate, not inputs.at`);
    for (const need of c.requires)
      problems.push(`goldenCases ${c.caseId}: needs ${need}, which this release does not have`);
    return {
      name: caseName(c.caseId, c.notes),
      check: c.kind,
      input: { ...c.inputs, at: c.taxDate },
      expect: c.expect,
    };
  });
  if (problems.length > 0) return { pack: null, problems };
  return {
    pack: {
      pack: manifest.packId,
      version: Number(manifest.packVersion.slice(1)),
      country: manifest.country,
      ...(manifest.title ? { title: manifest.title } : {}),
      note: signOffNote(manifest.signOff, manifest.preparedBy),
      rows,
      cases,
      envelope: {
        format: SUITE_PACK_FORMAT,
        fiscalYear: manifest.fiscalYear,
        lawBasis: manifest.lawBasis,
        basedOn: manifest.basedOn,
        sources: manifest.sources,
        signOff: manifest.signOff,
        preparedBy: manifest.preparedBy,
        references: file.references.length,
      },
    },
    problems: [],
  };
}

/**
 * The HSN and SAC codes a pack's table rows and golden cases name, with the 6- and 4-digit codes
 * a lookup falls back to: the table rows read for its diff and cases.
 */
export function packCodes(
  rows: readonly Pick<PackRowInput, 'key' | 'scope'>[],
  cases: readonly Pick<PackCase, 'input'>[],
): string[] {
  const codes = new Set<string>();
  const add = (code: unknown) => {
    if (typeof code !== 'string' || !/^\d{4,8}$/.test(code)) return;
    for (const c of [code, code.slice(0, 6), code.slice(0, 4)]) if (c.length >= 4) codes.add(c);
  };
  for (const row of rows.filter((r) => isTableKey(r.key))) {
    add(/(?:^|\|)code:(\d{4,8})(?:\||$)/.exec(row.scope)?.[1]);
  }
  for (const c of cases) {
    add(c.input.hsn);
    add(c.input.code);
  }
  return [...codes].sort();
}
