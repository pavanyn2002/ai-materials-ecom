// Languages in the console (docs/design/adaptability.md §9, §9.2; R3-35): the language list in
// force (`i18n.languages.list`) in words and the change a status step drafts; translation packs as
// a spreadsheet (app, namespace, key, English, translation) and back, with quoting, formulas
// defused on the way out and restored on the way in; a pack file read for import; core-api's
// check problems by key; coverage per app and namespace. core-api checks every pack again
// (`POST /admin/i18n/packs/check`, the `translation_pack` kind). Pure: unit-tested.
//
// The R3-34 admin routes are not in the generated client yet (contracts are regenerated on the
// gate), so the shapes Ops reads from them are written out here, as core-api's routes answer.
import type { I18nManifest } from '@platform/contracts/i18n-manifest';
import {
  isLanguageCode,
  isLocale,
  KNOWN_LANGUAGES,
  languageEntry,
  languagesFrom,
  LANGUAGE_STATUSES,
  type LanguageCode,
  type LanguageEntry,
  type LanguageStatus,
} from '@platform/contracts/locales';
import { csvCell } from './csv';

// ---- Shapes core-api answers (languages/routes.ts) -------------------------------------------

export const PACK_APPS = ['web', 'pro'] as const;
export type PackApp = (typeof PACK_APPS)[number];

/**
 * The apps the screens show, in `PACK_APPS` order: Pro only where the edition has the Pro app
 * (its part `app.pro`), so a Materials deployment speaks of the website alone (FE-09).
 */
export const shownApps = (parts: Readonly<Partial<Record<string, boolean>>>): PackApp[] =>
  PACK_APPS.filter((app) => app !== 'pro' || parts['app.pro'] !== false);

export interface NamespaceCoverage {
  translated: number;
  total: number;
  missing: string[];
}
export interface AppCoverage {
  translated: number;
  total: number;
  percent: number;
  namespaces: Record<string, NamespaceCoverage>;
}
export type AppsCoverage = Record<PackApp, AppCoverage>;

/** `GET /admin/i18n/packs/:lang/coverage`. */
export interface PackCoverage {
  revision: number;
  reviewStatus: 'draft-machine' | 'reviewed';
  apps: AppsCoverage;
}

/** `POST /admin/i18n/packs/check`. */
export interface PackCheck {
  ok: boolean;
  problems: string[];
  coverage: AppsCoverage | null;
}

/** Messages by namespace and key, as a pack holds one app's. */
export type AppMessages = Record<string, Record<string, string>>;

/** The parts of a `brand:translation-pack/1` body the console reads. */
export interface PackBody {
  format?: string;
  lang?: string;
  tag?: string;
  endonym?: string;
  script?: string;
  apps?: Partial<Record<PackApp, AppMessages>>;
  templates?: Record<string, unknown>;
  reviewStatus?: 'draft-machine' | 'reviewed';
  reviewer?: string;
}

// ---- Limits, as core-api takes them ----------------------------------------------------------

export const PACK_FORMAT = 'brand:translation-pack/1';
/** core-api's MAX_PACK_BYTES: a pack's JSON. */
export const MAX_PACK_BYTES = 2 * 1024 * 1024;
/** A file staff upload: a spreadsheet carries the English beside each translation. */
export const MAX_PACK_FILE_BYTES = 5 * 1024 * 1024;
/** More rows than every key of both apps is not a pack of this release. */
const MAX_CSV_ROWS = 40_000;
/** How many of a spreadsheet's own problems the form lists before it stops. */
const MAX_CSV_PROBLEMS = 50;
/** How many of core-api's problems the form lists (core-api stops at 200 and says how many more). */
const MAX_LISTED_PROBLEMS = 201;
const MAX_MESSAGE = 4_000;
const MAX_REVIEWER = 120;
/** A pack nests apps, app, namespace, key (templates a few more); far deeper is no pack. */
const MAX_JSON_DEPTH = 16;
/** How much of a file's own text a problem repeats. */
const MAX_NAMED = 40;
const NAMESPACE = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;
const KEY = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,119}$/;
/** Names an object inherits: never a namespace or key, so a file cannot reach a prototype. */
const INHERITED = new Set(['__proto__', 'constructor', 'prototype']);
/** A language's code in a path. */
export const LANGUAGE_CODE = /^[a-z]{2,3}$/;
/** The setting the list is. */
export const LANGUAGES_KEY = 'i18n.languages.list';

// ---- Languages in words ----------------------------------------------------------------------

/** Each known language's English name: Ops stays English (D31). */
export const LANGUAGE_NAMES: Readonly<Record<LanguageCode, string>> = {
  en: 'English',
  hi: 'Hindi',
  kn: 'Kannada',
  as: 'Assamese',
  bn: 'Bengali',
  brx: 'Bodo',
  doi: 'Dogri',
  gu: 'Gujarati',
  kok: 'Konkani',
  ks: 'Kashmiri',
  mai: 'Maithili',
  ml: 'Malayalam',
  mni: 'Manipuri',
  mr: 'Marathi',
  ne: 'Nepali',
  or: 'Odia',
  pa: 'Punjabi',
  sa: 'Sanskrit',
  sat: 'Santali',
  sd: 'Sindhi',
  ta: 'Tamil',
  te: 'Telugu',
  ur: 'Urdu',
};

/** "Tamil (தமிழ்)"; English is just "English". */
export function languageName(code: LanguageCode, endonym?: string): string {
  const own = endonym ?? KNOWN_LANGUAGES[code].endonym;
  const name = LANGUAGE_NAMES[code];
  return own === name ? name : `${name} (${own})`;
}

export const LANGUAGE_STATUS: Record<
  LanguageStatus,
  { label: string; tone: 'neutral' | 'warning' | 'success'; help: string }
> = {
  hidden: {
    label: 'Hidden',
    tone: 'neutral',
    help: 'Not served; a pack can be prepared for it.',
  },
  draft: {
    label: 'Draft',
    tone: 'warning',
    help: 'Readable at its own address, kept out of search engines.',
  },
  live: { label: 'Live', tone: 'success', help: 'Indexed like English.' },
};

export const APP_NAMES: Readonly<Record<PackApp, string>> = { web: 'Website', pro: 'Pro' };

/**
 * D42 as the apps are served: a language added at runtime and set live is served as a draft
 * until a reviewed pack of it is in force. Hindi and Kannada ship their catalogues.
 */
export function servedStatus(
  entry: Pick<LanguageEntry, 'code' | 'status'>,
  reviewStatus: PackCoverage['reviewStatus'] | null,
): LanguageStatus {
  if (entry.status !== 'live' || isLocale(entry.code)) return entry.status;
  return reviewStatus === 'reviewed' ? 'live' : 'draft';
}

// ---- The list and its changes ----------------------------------------------------------------

/** One record of `i18n.languages.list` as stored. */
export interface LanguageRecord {
  code: LanguageCode;
  status: LanguageStatus;
  endonym?: string;
}

/** The list as records to save: every language in force, the console's own names kept. */
export const recordsOf = (entries: readonly LanguageEntry[]): LanguageRecord[] =>
  entries.map(({ code, status, endonym }) =>
    endonym === KNOWN_LANGUAGES[code].endonym ? { code, status } : { code, status, endonym },
  );

export const isLanguageStatus = (value: unknown): value is LanguageStatus =>
  (LANGUAGE_STATUSES as readonly unknown[]).includes(value);

/**
 * The list with one language set to `status` (added when absent), as the setting's new value;
 * null when the step is not one the list takes: English is always live, Hindi and Kannada are
 * never hidden (their catalogues ship), and a step that changes nothing is no step.
 */
export function withStatus(value: unknown, code: string, status: string): LanguageRecord[] | null {
  if (!isLanguageCode(code) || code === 'en' || !isLanguageStatus(status)) return null;
  if (isLocale(code) && status === 'hidden') return null;
  const entries = languagesFrom(value);
  const known = entries.find((e) => e.code === code);
  if (known?.status === status) return null;
  const next = known
    ? entries.map((e) => (e.code === code ? { ...e, status } : e))
    : [...entries, languageEntry(code, status)];
  return recordsOf(next);
}

/** The known languages not on the list yet, by English name, for the add form. */
export function addableLanguages(value: unknown): { value: LanguageCode; label: string }[] {
  const listed = new Set(languagesFrom(value).map((e) => e.code));
  return (Object.keys(LANGUAGE_NAMES) as LanguageCode[])
    .filter((code) => !listed.has(code))
    .map((code) => ({ value: code, label: languageName(code) }))
    .sort((a, b) => a.label.localeCompare(b.label, 'en'));
}

/** What a drafted list changes, one line a language: "Tamil (தமிழ்): added as Draft". */
export function listChanges(before: unknown, after: unknown): string[] {
  const old = new Map(languagesFrom(before).map((e) => [e.code, e]));
  const changes: string[] = [];
  for (const entry of languagesFrom(after)) {
    const was = old.get(entry.code);
    const name = languageName(entry.code);
    const now = LANGUAGE_STATUS[entry.status].label;
    if (!was) changes.push(`${name}: added as ${now}`);
    else if (was.status !== entry.status) {
      changes.push(`${name}: ${LANGUAGE_STATUS[was.status].label} → ${now}`);
    } else if (was.endonym !== entry.endonym) changes.push(`${name}: renamed ${entry.endonym}`);
    old.delete(entry.code);
  }
  for (const gone of old.values()) changes.push(`${languageName(gone.code)}: left out`);
  return changes;
}

export interface LanguageMoves {
  live: boolean;
  draft: boolean;
  hide: boolean;
  /** Why it cannot go live yet (D42), for a language added at runtime. */
  liveBlocked?: string;
}

const NO_MOVES: LanguageMoves = { live: false, draft: false, hide: false };

/**
 * The status steps a language offers this viewer: none for English, none while a change of the
 * list waits for its second person, and live only once a reviewed pack of a runtime language is
 * in force (D42; core-api would serve it as a draft otherwise).
 */
export function languageMoves(
  entry: Pick<LanguageEntry, 'code' | 'status'>,
  reviewStatus: PackCoverage['reviewStatus'] | null,
  editable: boolean,
): LanguageMoves {
  if (!editable || entry.code === 'en') return NO_MOVES;
  const shipped = isLocale(entry.code);
  const reviewed = reviewStatus === 'reviewed';
  const moves: LanguageMoves = {
    live: entry.status !== 'live' && (shipped || reviewed),
    draft: entry.status !== 'draft',
    hide: entry.status !== 'hidden' && !shipped,
  };
  return entry.status !== 'live' && !shipped && !reviewed
    ? {
        ...moves,
        liveBlocked:
          'It goes live once its translation pack is marked reviewed and that revision is activated.',
      }
    : moves;
}

// ---- Coverage --------------------------------------------------------------------------------

/** As core-api counts it: rounded down to one decimal, and nothing to translate is 0. */
export const percentOf = (translated: number, total: number): number =>
  total === 0 ? 0 : Math.floor((translated * 1000) / total) / 10;

/** 92 → "92%", 92.3 → "92.3%". */
export const percentText = (percent: number): string => `${percent}%`;

export interface CoverageRow extends NamespaceCoverage {
  app: PackApp;
  namespace: string;
  percent: number;
}

/** Each app's namespaces, least covered first within an app, so the gaps lead. */
export function coverageRows(
  apps: AppsCoverage,
  shown: readonly PackApp[] = PACK_APPS,
): CoverageRow[] {
  return shown.flatMap((app) =>
    Object.entries(apps[app].namespaces)
      .map(([namespace, c]) => ({
        app,
        namespace,
        ...c,
        percent: percentOf(c.translated, c.total),
      }))
      .sort((a, b) => a.percent - b.percent || a.namespace.localeCompare(b.namespace, 'en')),
  );
}

/** "Website 92% (23 of 25 keys)". */
export const appCoverageText = (app: PackApp, coverage: AppCoverage): string =>
  `${APP_NAMES[app]} ${percentText(coverage.percent)} (${coverage.translated} of ${coverage.total} keys)`;

// ---- Problems --------------------------------------------------------------------------------

export interface KeyProblem {
  /** `web.orders.title`, `templates.hold.held…`, or `pack` for the file as a whole. */
  key: string;
  message: string;
  /** The spreadsheet line the key was on, when it came from one. */
  line?: number;
}

/**
 * core-api's problems (`app.namespace.key: what differs`, or a schema path) by key, with the
 * spreadsheet line of each key when the pack came from one.
 */
export function problemsByKey(
  problems: readonly string[],
  lines: Readonly<Record<string, number>> = {},
): KeyProblem[] {
  return problems.slice(0, MAX_LISTED_PROBLEMS).map((problem) => {
    const at = problem.indexOf(': ');
    if (at < 0) return { key: 'pack', message: problem };
    // A schema problem names the path through `apps`; the key is the rest.
    const key = problem.slice(0, at).replace(/^apps\./, '');
    const line = Object.hasOwn(lines, key) ? lines[key] : undefined;
    return { key, message: problem.slice(at + 2), ...(line ? { line } : {}) };
  });
}

/** Every problem of a 422 (`details.problems`), not only the first few. */
export function problemList(error: unknown): string[] {
  const problems = (error as { error?: { details?: { problems?: unknown } } } | undefined)?.error
    ?.details?.problems;
  return Array.isArray(problems)
    ? problems.filter((p): p is string => typeof p === 'string').slice(0, MAX_LISTED_PROBLEMS)
    : [];
}

// ---- Spreadsheets ----------------------------------------------------------------------------

export const PACK_CSV_HEADER = ['app', 'namespace', 'key', 'English', 'translation'] as const;

export interface CsvRow {
  /** The line the row starts on, from 1 (a quoted cell may run over several lines). */
  line: number;
  cells: string[];
}

/** The separator a spreadsheet saved with: a comma, else a tab or a semicolon in the header. */
function separatorOf(text: string): string {
  const header = text.slice(0, text.search(/\r?\n|$/));
  if (header.includes(',')) return ',';
  if (header.includes('\t')) return '\t';
  return header.includes(';') ? ';' : ',';
}

export interface CsvParse {
  rows: CsvRow[];
  /** The line a quoted cell opened on and never closed (the rest of the file ran into it). */
  unclosed: number | null;
}

/**
 * RFC 4180 rows: quoted cells may hold the separator, `""` and line breaks; CRLF or LF ends a
 * row; a byte-order mark is dropped; empty lines are skipped; a quote never closed is reported.
 */
export function readCsv(input: string): CsvParse {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const separator = separatorOf(text);
  const rows: CsvRow[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let opened = 1;
  let line = 1;
  let start = 1;
  const endRow = () => {
    cells.push(cell);
    if (cells.length > 1 || cells[0] !== '') rows.push({ line: start, cells });
    cells = [];
    cell = '';
  };
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else {
        if (char === '\n') line += 1;
        cell += char;
      }
    } else if (char === '"' && cell === '') {
      quoted = true;
      opened = line;
    } else if (char === separator) {
      cells.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      endRow();
      line += 1;
      start = line;
    } else cell += char;
  }
  if (cell !== '' || cells.length > 0) endRow();
  return { rows, unclosed: quoted ? opened : null };
}

/** A spreadsheet's rows (readCsv without the unclosed quote). */
export const parseCsv = (input: string): CsvRow[] => readCsv(input).rows;

/** A cell the export defused (`'=…`, csv.ts) read back as the text it was. */
export const restoredCell = (text: string): string =>
  /^'[=+\-@\t\r]/.test(text) ? text.slice(1) : text;

export interface CsvProblem {
  /** The line in the file, from 1; 0 for the file as a whole. */
  line: number;
  message: string;
}

export type CsvRead =
  | {
      ok: true;
      apps: Partial<Record<PackApp, AppMessages>>;
      /** `app.namespace.key` → its line, to name core-api's problems by line. */
      lines: Record<string, number>;
      translated: number;
    }
  | { ok: false; problems: CsvProblem[] };

const isPackApp = (value: string): value is PackApp =>
  (PACK_APPS as readonly string[]).includes(value);

/**
 * A spreadsheet's translations by app, namespace and key. The first row names the columns (app,
 * namespace, key, English, translation; any case). A blank translation is a missing key; the
 * English column is for the translator and is not read. Each key once.
 */
export function appsFromCsv(text: string): CsvRead {
  const { rows, unclosed } = readCsv(text);
  if (unclosed !== null) {
    return {
      ok: false,
      problems: [
        {
          line: unclosed,
          message:
            'A quoted cell starting on this line is never closed: a quote (") is missing, so the rows after it ran into it.',
        },
      ],
    };
  }
  const [header, ...body] = rows;
  const named = header?.cells.map((c) => c.trim().toLowerCase());
  const expected = PACK_CSV_HEADER.map((c) => c.toLowerCase());
  if (!named || expected.some((name, i) => named[i] !== name)) {
    return {
      ok: false,
      problems: [
        {
          line: header?.line ?? 0,
          message: `The first row names the columns: ${PACK_CSV_HEADER.join(', ')}.`,
        },
      ],
    };
  }
  if (body.length > MAX_CSV_ROWS) {
    return {
      ok: false,
      problems: [{ line: 0, message: `At most ${MAX_CSV_ROWS} rows; this is not one pack.` }],
    };
  }
  // Maps, so a name from the file only ever becomes an own property (Object.fromEntries).
  const found = new Map<PackApp, Map<string, Map<string, string>>>();
  const lines: Record<string, number> = {};
  const problems: CsvProblem[] = [];
  let translated = 0;
  for (const { line, cells } of body) {
    const trimmed = cells.map((c) => c.trim());
    // A row a spreadsheet saved with every cell blank (",,,,") is no row.
    if (trimmed.every((c) => c === '')) continue;
    const [app = '', namespace = '', key = '', , raw = ''] = trimmed;
    // Line breaks in a cell as the apps write them, whichever a spreadsheet saved.
    const translation = restoredCell(raw).replace(/\r\n?/g, '\n');
    const where = `${app}.${namespace}.${key}`;
    if (!isPackApp(app)) {
      problems.push({ line, message: `“${app}” is not an app: web or pro.` });
      continue;
    }
    const valid = NAMESPACE.test(namespace) && KEY.test(key);
    if (!valid || INHERITED.has(namespace) || INHERITED.has(key)) {
      problems.push({ line, message: 'The namespace or key is not one as exported.' });
      continue;
    }
    if (Object.hasOwn(lines, where)) {
      problems.push({ line, message: `${where} is already on line ${lines[where]}.` });
      continue;
    }
    lines[where] = line;
    if (translation === '') continue;
    if (translation.length > MAX_MESSAGE) {
      problems.push({ line, message: `${where}: at most ${MAX_MESSAGE} characters.` });
      continue;
    }
    const namespaces = found.get(app) ?? new Map<string, Map<string, string>>();
    const messages = namespaces.get(namespace) ?? new Map<string, string>();
    found.set(app, namespaces.set(namespace, messages.set(key, translation)));
    translated += 1;
  }
  if (problems.length > 0) {
    const listed = problems.slice(0, MAX_CSV_PROBLEMS);
    if (problems.length > MAX_CSV_PROBLEMS) {
      listed.push({ line: 0, message: `and ${problems.length - MAX_CSV_PROBLEMS} more` });
    }
    return { ok: false, problems: listed };
  }
  const apps: Partial<Record<PackApp, AppMessages>> = Object.fromEntries(
    [...found].map(([app, namespaces]) => [
      app,
      Object.fromEntries(
        [...namespaces].map(([ns, messages]) => [ns, Object.fromEntries(messages)]),
      ),
    ]),
  );
  return { ok: true, apps, lines, translated };
}

/** What a pack built from a spreadsheet keeps of the language and the pack in force. */
export interface PackBase {
  code: LanguageCode;
  /** The list's own name for it, else its known endonym. */
  endonym?: string | undefined;
  /** The pack in force: its message templates stay (a spreadsheet carries messages only). */
  inForce?: PackBody | null | undefined;
}

/**
 * A `brand:translation-pack/1` body: the language's fixed facts, the given messages, the pack in
 * force's templates, and not reviewed (an import is a machine's or a translator's draft until it
 * is marked reviewed, D42).
 */
export function packOf(base: PackBase, apps: Partial<Record<PackApp, AppMessages>>): PackBody {
  const known = KNOWN_LANGUAGES[base.code];
  return {
    format: PACK_FORMAT,
    lang: base.code,
    tag: known.tag,
    endonym: base.endonym ?? known.endonym,
    script: known.script,
    apps,
    templates: base.inForce?.templates ?? {},
    reviewStatus: 'draft-machine',
  };
}

/**
 * The spreadsheet of a language: every key of this release's catalogues (web, then Pro, by
 * namespace and key) with its English beside it and the pack's translation, blank where it has
 * none. Formulas are defused (csv.ts); CRLF between rows.
 */
export function packCsv(manifest: I18nManifest, pack: PackBody | null): string {
  const lines = [PACK_CSV_HEADER.map((c) => csvCell(c)).join(',')];
  for (const app of PACK_APPS) {
    const own = pack?.apps?.[app] ?? {};
    // An app the tree does not have (Pro in a Materials tree) has no manifest and no keys.
    for (const [namespace, { keys }] of Object.entries(manifest[app]?.namespaces ?? {})) {
      const messages = Object.hasOwn(own, namespace) ? (own[namespace] ?? {}) : {};
      for (const [key, entry] of Object.entries(keys)) {
        const translation = Object.hasOwn(messages, key) ? messages[key] : undefined;
        lines.push(
          [app, namespace, key, entry.en, translation ?? ''].map((c) => csvCell(c)).join(','),
        );
      }
    }
  }
  return `${lines.join('\r\n')}\r\n`;
}

/** A pack to export as JSON: the pack in force, or an empty one to fill. */
export const packJson = (base: PackBase, pack: PackBody | null): string =>
  `${JSON.stringify(pack ?? packOf(base, {}), null, 2)}\n`;

/** `pack-ta-2026-10-27.csv`: the language and the day in India. */
export function packFileName(code: LanguageCode, format: 'csv' | 'json', now: Date): string {
  const day = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  return `pack-${code}-${day}.${format}`;
}

/**
 * An uploaded file's text: UTF-8 (Excel's "CSV UTF-8", Google Sheets, a JSON pack) or UTF-16
 * with its byte-order mark (Excel's "Unicode Text"); null for anything else, such as a
 * spreadsheet saved in a Windows code page, whose other scripts are lost already.
 */
export function packFileText(bytes: Uint8Array): string | null {
  try {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Whether a parsed JSON value nests no deeper than `depth` objects and arrays. */
function nestsWithin(value: unknown, depth: number): boolean {
  if (value === null || typeof value !== 'object') return true;
  if (depth === 0) return false;
  return Object.values(value).every((v) => nestsWithin(v, depth - 1));
}

export type PackRead =
  | { ok: true; pack: unknown; lines: Record<string, number>; from: 'csv' | 'json' }
  | { ok: false; error: string; problems: CsvProblem[] };

/**
 * An uploaded file as a pack for `code`: a `.csv` (or text that is not JSON) is a spreadsheet
 * built into a pack; JSON is a pack as is, refused when it names another language. core-api
 * checks the rest.
 */
export function readPackFile(name: string, text: string, base: PackBase): PackRead {
  const json = !/\.(csv|tsv|txt)$/i.test(name) && /^\s*\{/.test(text.replace(/^\uFEFF/, ''));
  if (!json) {
    const read = appsFromCsv(text);
    if (!read.ok) return { ok: false, error: 'language_pack_csv', problems: read.problems };
    return { ok: true, pack: packOf(base, read.apps), lines: read.lines, from: 'csv' };
  }
  // A pack is sent as it is: one larger than core-api takes is refused before it is parsed.
  if (new TextEncoder().encode(text).length > MAX_PACK_BYTES) {
    return { ok: false, error: 'language_pack_large', problems: [] };
  }
  let pack: unknown;
  try {
    pack = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { ok: false, error: 'language_pack_file', problems: [] };
  }
  if (!nestsWithin(pack, MAX_JSON_DEPTH)) {
    return { ok: false, error: 'language_pack_file', problems: [] };
  }
  const lang = (pack as { lang?: unknown } | null)?.lang;
  if (lang !== base.code) {
    return {
      ok: false,
      error: 'language_pack_lang',
      problems: [
        {
          line: 0,
          message: `This pack is for ${isLanguageCode(lang) ? languageName(lang) : String(lang).slice(0, MAX_NAMED)}, not ${languageName(base.code)}.`,
        },
      ],
    };
  }
  return { ok: true, pack, lines: {}, from: 'json' };
}

/**
 * A pack's size as core-api measures the check's request body (`{ pack }`): within
 * MAX_PACK_BYTES. Never throws: a value JSON cannot write does not fit.
 */
export function packFits(pack: unknown): boolean {
  try {
    return new TextEncoder().encode(JSON.stringify({ pack })).length <= MAX_PACK_BYTES;
  } catch {
    return false;
  }
}

// ---- Review ----------------------------------------------------------------------------------

/** The translator's name as a reviewed pack names it, or null when empty or too long. */
export function reviewerFrom(value: unknown): string | null {
  const name = typeof value === 'string' ? value.trim() : '';
  return name.length > 0 && name.length <= MAX_REVIEWER ? name : null;
}

/** A revision number from a form, or null. */
export function revisionFrom(value: unknown): number | null {
  return typeof value === 'string' && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : null;
}

/** The pack in force marked reviewed by `reviewer`: a new revision, two people (D-ADAPT-3). */
export const reviewedPack = (pack: PackBody, reviewer: string): PackBody => ({
  ...pack,
  reviewStatus: 'reviewed',
  reviewer,
});

export interface PackMoves {
  import: boolean;
  review: boolean;
  templates: boolean;
}

/**
 * The pack steps this viewer may take: importing and marking reviewed need customise:manage
 * (marking reviewed only a pack in force not reviewed, with no draft waiting); turning its
 * templates into drafts needs templates:manage and a pack in force with templates.
 */
export function packMoves(
  permissions: readonly string[],
  inForce: PackBody | null,
  draftWaiting: boolean,
): PackMoves {
  const manages = permissions.includes('customise:manage');
  return {
    import: manages,
    review: manages && inForce !== null && inForce.reviewStatus !== 'reviewed' && !draftWaiting,
    templates:
      permissions.includes('templates:manage') &&
      inForce !== null &&
      Object.keys(inForce.templates ?? {}).length > 0,
  };
}

/** Where a Languages form returns: the list or one language's page, never anywhere else. */
export function languagesPath(value: unknown): string {
  return typeof value === 'string' && /^\/settings\/languages(\/[a-z]{2,3})?$/.test(value)
    ? value
    : '/settings/languages';
}
