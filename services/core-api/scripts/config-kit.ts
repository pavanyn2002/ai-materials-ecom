// Staging as the sandbox (docs/design/adaptability.md §10.4, R3-39): `pnpm config:diff`,
// `pnpm config:promote` and `pnpm config:refresh` over core-api's package routes (R3-36) and its
// drift report. Everything here takes its I/O (fetch, files, environment, output) as arguments, so
// tests run it against the core-api harness or a fake fetch; config-packages.ts is the entry.
//
// - diff a.json b.json: two package files compared offline, item by item and field by field.
// - diff --target URL (--source URL | --file a.json): a package against a live deployment, with
//   who made each item there; a difference made by hand there is marked.
// - promote --source URL --target URL --kinds …: exported from the source (staging), imported into
//   the target (production) and every changed item accepted as a draft; the diff is printed, and
//   the drafts' preview made there (§10.2, R3-37: what they would change, kept for A6). It never
//   activates: a second person reviews the preview and activates in the target's console.
// - refresh --source URL --target URL --kinds …: the reverse (production's configuration into
//   staging); with --activate, activated on the target only when the target is staging (or a
//   developer's stack), never in production, and by a second person where the items need one.
//
// Session tokens come from the environment only (CONFIG_SOURCE_TOKEN, CONFIG_TARGET_TOKEN and,
// for a second person, CONFIG_ACTIVATOR_TOKEN), never from the command line.
import { parseArgs } from 'node:util';

export const PACKAGE_FORMAT = 'brand:config-package/1';
/** Field changes printed per item; the JSON output has them all. */
const PRINTED_CHANGES = 20;
/** A value printed in a diff line, at most. */
const PRINTED_VALUE = 80;
/** Where the command line may activate (§10.4): the sandbox and developers' stacks. */
export const ACTIVATABLE_ENVIRONMENTS: readonly string[] = ['staging', 'development'];

export const EXIT = { ok: 0, drift: 1, usage: 2, failed: 3 } as const;

export interface CliIo {
  fetch: (request: Request) => Promise<Response>;
  readFile: (path: string) => string;
  env: Readonly<Record<string, string | undefined>>;
  out: (line: string) => void;
  err: (line: string) => void;
}

export class CliError extends Error {
  constructor(
    message: string,
    readonly exitCode: number = EXIT.failed,
    readonly code: string | null = null,
  ) {
    super(message);
  }
}

// ---- Arguments -------------------------------------------------------------------------------

export const COMMANDS = ['diff', 'promote', 'refresh'] as const;
export type Command = (typeof COMMANDS)[number];

export interface CliOptions {
  command: Command;
  /** diff's two package files, offline. */
  files: string[];
  source: string | null;
  target: string | null;
  /** A package file compared with the target instead of an export from a source. */
  file: string | null;
  kinds: string[];
  keys: string[];
  includeEnvironment: boolean;
  confirmConflicts: boolean;
  activate: boolean;
  json: boolean;
}

const list = (text: string | undefined) =>
  (text ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

/** Hosts that never leave this machine or a test: plain http may reach them. */
const LOCAL_HOST = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$|\.(localhost|test)$/;

/**
 * Why an address may not carry a staff session, or null: https, or plain http to this machine or a
 * test host only (a session sent in clear could be read on the way); never a user or password in
 * the address, which an error would print.
 */
export function addressProblem(text: string): string | null {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return "must be core-api's http(s) address";
  }
  if (url.username || url.password) return 'must not hold a user or password';
  if (url.protocol === 'https:') return null;
  if (url.protocol === 'http:' && LOCAL_HOST.test(url.hostname)) return null;
  return 'must be https (plain http only to localhost or a .test host)';
}

const OPTIONS = {
  source: { type: 'string' },
  target: { type: 'string' },
  file: { type: 'string' },
  kinds: { type: 'string' },
  keys: { type: 'string' },
  'include-environment': { type: 'boolean' },
  'confirm-conflicts': { type: 'boolean' },
  activate: { type: 'boolean' },
  json: { type: 'boolean' },
} as const;

/** The command line read and checked; a usage problem throws with exit code 2. */
export function parseCli(argv: readonly string[]): CliOptions {
  const usage = (message: string) => new CliError(message, EXIT.usage);
  const [command, ...rest] = argv;
  if (!COMMANDS.includes(command as Command)) {
    throw usage(`usage: config:<${COMMANDS.join('|')}> … (got ${command ?? 'nothing'})`);
  }
  const { values, positionals } = (() => {
    try {
      return parseArgs({ args: [...rest], options: OPTIONS, allowPositionals: true, strict: true });
    } catch (error) {
      throw usage((error as Error).message);
    }
  })();
  const options: CliOptions = {
    command: command as Command,
    files: positionals,
    source: values.source ?? null,
    target: values.target ?? null,
    file: values.file ?? null,
    kinds: list(values.kinds),
    keys: list(values.keys),
    includeEnvironment: values['include-environment'] === true,
    confirmConflicts: values['confirm-conflicts'] === true,
    activate: values.activate === true,
    json: values.json === true,
  };
  for (const [name, url] of [
    ['--source', options.source],
    ['--target', options.target],
  ] as const) {
    const problem = url === null ? null : addressProblem(url);
    if (problem) throw usage(`${name} ${problem}`);
  }
  if (options.command === 'diff') {
    if (options.files.length === 2) {
      if (options.source || options.target || options.file) {
        throw usage('diff a.json b.json compares two files; give no --source, --target or --file');
      }
      return options;
    }
    if (options.files.length > 0) throw usage('diff takes two files, or --target with a source');
    if (!options.target) throw usage('diff needs two files, or --target and --source or --file');
    if (!options.source === !options.file) throw usage('diff --target needs --source or --file');
    if (options.source && options.kinds.length === 0) throw usage('--source needs --kinds');
    if (options.activate) throw usage('diff never activates');
    return options;
  }
  if (options.files.length > 0 || options.file) {
    throw usage(`${options.command} exports from --source; it takes no files`);
  }
  if (!options.source || !options.target) {
    throw usage(`${options.command} needs --source and --target`);
  }
  if (options.kinds.length === 0) throw usage(`${options.command} needs --kinds`);
  if (options.command === 'promote' && options.activate) {
    throw usage('promote never activates: a second person activates in the target’s console');
  }
  return options;
}

// ---- Packages offline ------------------------------------------------------------------------

export interface PackageItem {
  kind: string;
  key: string;
  revision: number;
  body: unknown;
  checksum: string;
}

export interface PackageFile {
  format: string;
  manifest: {
    packageId: string;
    packageVersion: number;
    producedAt: string;
    release: string;
    environment: string;
    kinds: string[];
  };
  items: PackageItem[];
}

/** A package file's text read and checked for the shape a diff needs; throws otherwise. */
export function readPackage(content: string, name: string): PackageFile {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    throw new CliError(`${name} is not JSON`, EXIT.usage);
  }
  const pkg = json as Partial<PackageFile> | null;
  if (pkg?.format !== PACKAGE_FORMAT || !pkg.manifest || !Array.isArray(pkg.items)) {
    throw new CliError(`${name} is not a ${PACKAGE_FORMAT} file`, EXIT.usage);
  }
  for (const item of pkg.items) {
    if (typeof item?.kind !== 'string' || typeof item.key !== 'string') {
      throw new CliError(`${name} has an item without a kind and a key`, EXIT.usage);
    }
  }
  return pkg as PackageFile;
}

export interface FieldChange {
  path: string;
  before?: unknown;
  after?: unknown;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/** JSON with object keys sorted, so equal bodies compare equal whatever their key order. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isRecord(value)) {
    const keys = Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** The fields that differ between two bodies, path by path (`stages[0].label`). Pure. */
export function fieldChanges(before: unknown, after: unknown): FieldChange[] {
  const changes: FieldChange[] = [];
  const join = (path: string, part: string | number) =>
    typeof part === 'number' ? `${path}[${part}]` : path ? `${path}.${part}` : part;
  const visit = (a: unknown, b: unknown, path: string) => {
    if (isRecord(a) && isRecord(b)) {
      for (const name of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
        const at = join(path, name);
        if (a[name] === undefined && b[name] !== undefined) {
          changes.push({ path: at, after: b[name] });
        } else if (b[name] === undefined && a[name] !== undefined) {
          changes.push({ path: at, before: a[name] });
        } else {
          visit(a[name], b[name], at);
        }
      }
      return;
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const at = join(path, i);
        if (i >= a.length) changes.push({ path: at, after: b[i] });
        else if (i >= b.length) changes.push({ path: at, before: a[i] });
        else visit(a[i], b[i], at);
      }
      return;
    }
    if (canonical(a) !== canonical(b)) changes.push({ path, before: a, after: b });
  };
  visit(before, after, '');
  return changes;
}

export interface PackageDiff {
  a: PackageFile['manifest'];
  b: PackageFile['manifest'];
  /** In a, not in b. */
  onlyInA: { kind: string; key: string }[];
  /** In b, not in a. */
  onlyInB: { kind: string; key: string }[];
  changed: { kind: string; key: string; changes: FieldChange[] }[];
  unchanged: number;
}

const slot = (i: { kind: string; key: string }) => `${i.kind}\u0000${i.key}`;
const byName = (x: { kind: string; key: string }, y: { kind: string; key: string }) =>
  slot(x) < slot(y) ? -1 : slot(x) > slot(y) ? 1 : 0;

/** §10.4's drift between two package files: what each has alone, and what differs. Pure. */
export function diffPackages(a: PackageFile, b: PackageFile): PackageDiff {
  const inB = new Map(b.items.map((i) => [slot(i), i]));
  const inA = new Map(a.items.map((i) => [slot(i), i]));
  const changed: PackageDiff['changed'] = [];
  let unchanged = 0;
  for (const item of [...a.items].sort(byName)) {
    const other = inB.get(slot(item));
    if (!other) continue;
    if (canonical(item.body) === canonical(other.body)) unchanged += 1;
    else {
      changed.push({
        kind: item.kind,
        key: item.key,
        changes: fieldChanges(item.body, other.body),
      });
    }
  }
  const named = (i: PackageItem) => ({ kind: i.kind, key: i.key });
  return {
    a: a.manifest,
    b: b.manifest,
    onlyInA: a.items
      .filter((i) => !inB.has(slot(i)))
      .map(named)
      .sort(byName),
    onlyInB: b.items
      .filter((i) => !inA.has(slot(i)))
      .map(named)
      .sort(byName),
    changed,
    unchanged,
  };
}

// ---- Printing --------------------------------------------------------------------------------

const shown = (value: unknown) => {
  const text = value === undefined ? '—' : canonical(value);
  return text.length > PRINTED_VALUE ? `${text.slice(0, PRINTED_VALUE - 1)}…` : text;
};

/** A diff's field lines, indented, at most PRINTED_CHANGES of them. */
export function changeLines(changes: readonly FieldChange[], truncated = false): string[] {
  const lines = changes
    .slice(0, PRINTED_CHANGES)
    .map((c) => `      ${c.path || '(whole body)'}: ${shown(c.before)} → ${shown(c.after)}`);
  const more = changes.length - PRINTED_CHANGES;
  if (more > 0 || truncated) lines.push(`      … ${more > 0 ? `${more} more` : 'more'}`);
  return lines;
}

const named = (i: { kind: string; key: string }) => `${i.kind} "${i.key}"`;
const fromWhere = (m: PackageFile['manifest']) =>
  `${m.environment} (${m.packageId} v${m.packageVersion}, ${m.producedAt}, release ${m.release})`;

/** The offline diff, as lines. */
export function packageDiffLines(diff: PackageDiff): string[] {
  const lines = [`a: ${fromWhere(diff.a)}`, `b: ${fromWhere(diff.b)}`];
  for (const item of diff.changed) {
    lines.push(`  changed    ${named(item)}`, ...changeLines(item.changes));
  }
  for (const item of diff.onlyInA) lines.push(`  only in a  ${named(item)}`);
  for (const item of diff.onlyInB) lines.push(`  only in b  ${named(item)}`);
  const differences = diff.changed.length + diff.onlyInA.length + diff.onlyInB.length;
  lines.push(`${differences} difference(s), ${diff.unchanged} unchanged.`);
  return lines;
}

// ---- The deployments' routes -----------------------------------------------------------------

export interface Provenance {
  origin: 'import' | 'seed' | 'person';
  importId: string | null;
  createdBy: string;
}

interface HereState {
  revision: number | null;
  checksum: string;
  provenance: Provenance;
}

export interface DriftReport {
  package: PackageFile['manifest'] & { includesEnvironment: boolean };
  here: { version: string; environment: string };
  entries: {
    kind: string;
    key: string;
    change: 'new' | 'unchanged' | 'changed' | 'conflict';
    reason: string | null;
    here: HereState | null;
    diff: { changes: FieldChange[]; truncated: boolean };
  }[];
  onlyHere: (HereState & { kind: string; key: string })[];
  byHand: number;
}

export interface ImportEntry {
  id: string;
  kind: string;
  key: string;
  change: 'new' | 'unchanged' | 'changed' | 'conflict';
  reason: string | null;
  problems: string[];
  environmentSpecific: boolean;
  decision: 'accepted' | 'excluded' | null;
  draft: { id: string; status: string } | null;
}

export interface ImportView {
  id: string;
  status: 'open' | 'activated' | 'discarded';
  entries: ImportEntry[];
}

export interface ExportedPackage {
  fileName: string;
  sha256: string;
  content: string;
  left: { kind: string; key: string; reason: string }[];
}

interface Endpoint {
  url: string;
  token: string;
}

function endpoint(io: CliIo, url: string, tokenName: string): Endpoint {
  const token = io.env[tokenName];
  if (!token) throw new CliError(`set ${tokenName} to a staff session for ${url}`, EXIT.usage);
  return { url: url.replace(/\/+$/, ''), token };
}

/** One call to a deployment's core-api; an error answer throws with its code and message. */
async function call<T>(
  io: CliIo,
  at: Endpoint,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = { authorization: `Bearer ${at.token}` };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await io.fetch(
    new Request(`${at.url}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
  const text = await response.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!response.ok) {
    const error = (json as { error?: { code?: string; message?: string } } | null)?.error;
    const why = error?.code ? ` ${error.code}: ${error.message ?? ''}` : '';
    const where = `${method} ${at.url}${path.split('?')[0]}`;
    throw new CliError(`${where}: HTTP ${response.status}${why}`, EXIT.failed, error?.code ?? null);
  }
  return json as T;
}

function exportFrom(io: CliIo, at: Endpoint, options: CliOptions): Promise<ExportedPackage> {
  const query = new URLSearchParams({ kinds: options.kinds.join(',') });
  if (options.keys.length > 0) query.set('keys', options.keys.join(','));
  if (options.includeEnvironment) query.set('includeEnvironment', 'true');
  return call<ExportedPackage>(io, at, 'GET', `/admin/customise/packages/export?${query}`);
}

const compareAt = (io: CliIo, at: Endpoint, content: string) =>
  call<DriftReport>(io, at, 'POST', '/admin/customise/packages/compare', { content });

const whoMade = (p: Provenance) =>
  p.origin === 'person'
    ? `by hand (${p.createdBy})`
    : p.origin === 'import'
      ? `by import ${p.importId}`
      : 'by the platform’s seed';

/** The drift report, as lines: what differs, and who made each side here. */
export function driftLines(report: DriftReport): string[] {
  const lines = [
    `package: ${fromWhere(report.package)}`,
    `against: ${report.here.environment} (release ${report.here.version})`,
  ];
  for (const entry of report.entries) {
    if (entry.change === 'unchanged') continue;
    const here = entry.here
      ? ` [here: ${whoMade(entry.here.provenance)}` +
        `${entry.here.revision === null ? '' : `, revision ${entry.here.revision}`}]`
      : ' [not here]';
    const reason = entry.reason ? ` (${entry.reason})` : '';
    lines.push(
      `  ${entry.change.padEnd(9)}  ${named(entry)}${here}${reason}`,
      ...changeLines(entry.diff.changes, entry.diff.truncated),
    );
  }
  for (const item of report.onlyHere) {
    lines.push(`  only here  ${named(item)} [here: ${whoMade(item.provenance)}]`);
  }
  const differences = driftCount(report);
  lines.push(`${differences} difference(s); ${report.byHand} made by hand here.`);
  return lines;
}

/** How many items differ between a package and a deployment. */
export const driftCount = (report: DriftReport): number =>
  report.entries.filter((e) => e.change !== 'unchanged').length + report.onlyHere.length;

// ---- Promotion and refresh -------------------------------------------------------------------

/** A preview's effect as the output names it (adaptability.md §10.2): counts, never samples. */
export interface PreviewSummary {
  /** The preview kept on the target (`cpv_…`); null when it could not be made. */
  id: string | null;
  effects: {
    effect: string;
    label: string;
    counts: Record<string, number>;
    failed: string | null;
  }[];
  /** Why it could not be made (the target's refusal); the drafts stand either way. */
  error?: string | undefined;
}

export interface TransferResult {
  exported: { fileName: string; sha256: string; left: ExportedPackage['left'] };
  drift: DriftReport;
  importId: string | null;
  accepted: { kind: string; key: string; change: string; draftId: string | null }[];
  skipped: { kind: string; key: string; why: string }[];
  /** The accepted drafts previewed on the target (R3-37), twenty to a preview. */
  previews: PreviewSummary[];
  activation: 'not asked' | 'activated' | 'needs a second person' | 'nothing to activate';
}

/** Drafts one preview names at most (core-api's MAX_PREVIEW_DRAFTS). */
const PREVIEW_DRAFTS = 20;

/**
 * §10.2: the accepted drafts previewed on the target, so the output says what they would change
 * and A6 finds a preview when they are activated within a day. A refusal (a token that may not
 * read settings, a release before previews) is noted beside the drafts, never fatal.
 */
async function previewAccepted(
  io: CliIo,
  target: Endpoint,
  accepted: TransferResult['accepted'],
): Promise<PreviewSummary[]> {
  const drafts = accepted.filter((a) => a.draftId !== null);
  const previews: PreviewSummary[] = [];
  for (let i = 0; i < drafts.length; i += PREVIEW_DRAFTS) {
    const chunk = drafts.slice(i, i + PREVIEW_DRAFTS);
    const ids = (setting: boolean) =>
      chunk.filter((a) => (a.kind === 'setting') === setting).map((a) => a.draftId!);
    try {
      const preview = await call<{ id: string; effects: PreviewSummary['effects'] }>(
        io,
        target,
        'POST',
        '/admin/customise/previews',
        { settings: ids(true), items: ids(false) },
      );
      const effects = preview.effects.map(({ effect, label, counts, failed }) => ({
        effect,
        label,
        counts,
        failed,
      }));
      previews.push({ id: preview.id, effects });
    } catch (error) {
      if (!(error instanceof CliError) || error.exitCode !== EXIT.failed) throw error;
      previews.push({ id: null, effects: [], error: error.message });
    }
  }
  return previews;
}

/** A preview as lines: each effect's counts, or why it was not made. */
function previewLines(previews: readonly PreviewSummary[]): string[] {
  return previews.flatMap((p) => {
    if (p.id === null) return [`  preview    not made: ${p.error ?? 'refused'}`];
    return [
      `  preview    ${p.id}`,
      ...p.effects.map((e) => {
        const counts = Object.entries(e.counts).map(([k, v]) => `${k} ${v}`);
        return `    ${e.label}: ${e.failed ? `could not be worked out (${e.failed})` : counts.join(', ') || 'nothing to count'}`;
      }),
    ];
  });
}

/**
 * Export from the source, compare with the target, import there and accept every item that
 * differs as a draft (conflicts only when confirmed). Refresh may then activate, on staging only.
 * An import that ends with nothing accepted is discarded, so it does not hold the file open.
 */
export async function transfer(io: CliIo, options: CliOptions): Promise<TransferResult> {
  const source = endpoint(io, options.source!, 'CONFIG_SOURCE_TOKEN');
  const target = endpoint(io, options.target!, 'CONFIG_TARGET_TOKEN');
  const exported = await exportFrom(io, source, options);
  const drift = await compareAt(io, target, exported.content);
  const activating = options.command === 'refresh' && options.activate;
  // §10.4: production's changes are activated by a second person in its console, never from here.
  // The target says what it is; a target that does not say is taken for production.
  const environment = drift.here?.environment ?? 'unknown';
  if (activating && !ACTIVATABLE_ENVIRONMENTS.includes(environment)) {
    throw new CliError(
      `refusing to activate on ${environment}: --activate is for staging only`,
      EXIT.usage,
    );
  }
  const result: TransferResult = {
    exported: { fileName: exported.fileName, sha256: exported.sha256, left: exported.left },
    drift,
    importId: null,
    accepted: [],
    skipped: [],
    previews: [],
    activation: activating ? 'nothing to activate' : 'not asked',
  };
  if (driftCount({ ...drift, onlyHere: [] }) === 0) return result;

  const imported = await call<ImportView>(io, target, 'POST', '/admin/customise/packages', {
    content: exported.content,
  });
  result.importId = imported.id;
  for (const entry of imported.entries) {
    if (entry.change === 'unchanged') continue;
    const skip = (why: string) => result.skipped.push({ kind: entry.kind, key: entry.key, why });
    if (entry.problems.length > 0) {
      skip(entry.problems.join('; '));
      continue;
    }
    if (entry.change === 'conflict' && !options.confirmConflicts) {
      skip(`conflict: ${entry.reason ?? 'changed there'}; --confirm-conflicts replaces it`);
      continue;
    }
    try {
      const view = await call<ImportView>(
        io,
        target,
        'POST',
        `/admin/customise/packages/${imported.id}/entries/${entry.id}/accept`,
        entry.change === 'conflict' ? { confirmConflict: true } : {},
      );
      const draft = view.entries.find((e) => e.id === entry.id)?.draft ?? null;
      result.accepted.push({
        kind: entry.kind,
        key: entry.key,
        change: entry.change,
        draftId: draft?.id ?? null,
      });
    } catch (error) {
      if (!(error instanceof CliError) || error.exitCode !== EXIT.failed) throw error;
      skip(error.message);
    }
  }
  if (result.accepted.length === 0) {
    await call(io, target, 'POST', `/admin/customise/packages/${imported.id}/discard`);
    result.importId = null;
    return result;
  }
  result.previews = await previewAccepted(io, target, result.accepted);
  if (!activating) return result;
  // A second person where the items need one (A2); the importer alone otherwise.
  const activator = io.env['CONFIG_ACTIVATOR_TOKEN']
    ? endpoint(io, options.target!, 'CONFIG_ACTIVATOR_TOKEN')
    : target;
  try {
    await call(io, activator, 'POST', `/admin/customise/packages/${imported.id}/activate`);
    result.activation = 'activated';
  } catch (error) {
    if (error instanceof CliError && error.code === 'SECOND_PERSON_REQUIRED') {
      result.activation = 'needs a second person';
    } else throw error;
  }
  return result;
}

/** A promotion's or refresh's outcome, as lines. */
export function transferLines(command: Command, result: TransferResult): string[] {
  const lines = [`exported ${result.exported.fileName} (sha256 ${result.exported.sha256})`];
  for (const left of result.exported.left) lines.push(`  left out  ${named(left)}: ${left.reason}`);
  lines.push(...driftLines(result.drift));
  if (!result.importId) {
    lines.push(
      result.accepted.length === 0 && result.skipped.length === 0
        ? 'Nothing to import: the target already has every item.'
        : 'Nothing accepted; the import was discarded.',
    );
  } else {
    lines.push(`import ${result.importId}: ${result.accepted.length} item(s) drafted`);
    for (const a of result.accepted) lines.push(`  drafted    ${named(a)} (${a.change})`);
    lines.push(...previewLines(result.previews));
  }
  for (const s of result.skipped) lines.push(`  skipped    ${named(s)}: ${s.why}`);
  if (command === 'promote' && result.importId) {
    lines.push('Drafts only: review the diff, preview and activate in the target’s console.');
  }
  if (result.activation === 'activated') lines.push('Activated on the target.');
  if (result.activation === 'needs a second person') {
    lines.push(
      `Not activated: an item needs a second person. Set CONFIG_ACTIVATOR_TOKEN to another ` +
        `admin's session, or activate import ${result.importId} in the console.`,
    );
  }
  return lines;
}

// ---- The command line ------------------------------------------------------------------------

/** Runs one command; the exit code: 0 done (no drift), 1 drift found, 2 usage, 3 failed. */
export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  try {
    const options = parseCli(argv);
    const print = (lines: string[], data: unknown) =>
      options.json ? io.out(JSON.stringify(data, null, 2)) : lines.forEach((l) => io.out(l));
    if (options.command === 'diff' && options.files.length === 2) {
      const [a, b] = options.files.map((f) => readPackage(io.readFile(f), f)) as [
        PackageFile,
        PackageFile,
      ];
      const diff = diffPackages(a, b);
      print(packageDiffLines(diff), diff);
      const differences = diff.changed.length + diff.onlyInA.length + diff.onlyInB.length;
      return differences === 0 ? EXIT.ok : EXIT.drift;
    }
    if (options.command === 'diff') {
      const target = endpoint(io, options.target!, 'CONFIG_TARGET_TOKEN');
      const content = options.file
        ? io.readFile(options.file)
        : (await exportFrom(io, endpoint(io, options.source!, 'CONFIG_SOURCE_TOKEN'), options))
            .content;
      if (options.file) readPackage(content, options.file);
      const report = await compareAt(io, target, content);
      print(driftLines(report), report);
      return driftCount(report) === 0 ? EXIT.ok : EXIT.drift;
    }
    const result = await transfer(io, options);
    print(transferLines(options.command, result), result);
    return EXIT.ok;
  } catch (error) {
    if (error instanceof CliError) {
      io.err(error.message);
      return error.exitCode;
    }
    io.err(`config: ${(error as Error).message}`);
    return EXIT.failed;
  }
}
