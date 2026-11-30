// Configuration packages (docs/design/adaptability.md §10.1, D-ADAPT-16, R3-36): the
// `brand:config-package/1` format (field for field the suite's `suite:config-package/1`, SCR-0042),
// which settings travel, what refuses a whole package (A7, A8), how an item compares with what is
// here (new, unchanged, changed, conflict), the field-level diff and the activation order. Pure.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { SettingDefinition } from '../settings';
import { canonicalJson, KIND_PATTERN, type ItemDependency, type ItemKind } from './kinds';
import {
  namesStaff,
  REDACTED_KEY,
  scanBody,
  textFindings,
  type Finding,
  type FindingKind,
} from './package-scan';

export const CONFIG_PACKAGE_FORMAT = 'brand:config-package/1';
/** Settings travel as items of this kind (the suite's `setting`), key `<setting key>@<scope>`. */
export const SETTING_KIND = 'setting';
/** A package file's text, at most: a few translation packs and every other definition. */
export const MAX_PACKAGE_BYTES = 8 * 1024 * 1024;
export const MAX_PACKAGE_ITEMS = 2_000;
/** Field changes shown per item; a longer diff says it is cut short. */
export const MAX_DIFF_FIELDS = 200;

export const ENTRY_CHANGES = ['new', 'unchanged', 'changed', 'conflict'] as const;
export type EntryChange = (typeof ENTRY_CHANGES)[number];
export const ENTRY_DECISIONS = ['accepted', 'excluded'] as const;
export type EntryDecision = (typeof ENTRY_DECISIONS)[number];
export const IMPORT_STATUSES = ['open', 'activated', 'discarded'] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

/** SHA-256 of a body's canonical JSON: an item's `checksum`, equal to the register's hash. */
export const checksumOf = (body: unknown): string =>
  createHash('sha256').update(canonicalJson(body)).digest('hex');

/** SHA-256 of a package file's text. */
export const fileSha256 = (content: string): string =>
  createHash('sha256').update(content, 'utf8').digest('hex');

const KindName = z.string().regex(KIND_PATTERN);
const Dependency = z.strictObject({ kind: KindName, key: z.string().min(2).max(320) });

export const PackageItem = z.strictObject({
  kind: KindName,
  /** The item's key; a setting's is `<setting key>@<scope>`. */
  key: z.string().min(2).max(320),
  /** The revision in force where it was exported; 0 for a setting (values have no revisions). */
  revision: z.number().int().min(0),
  body: z.unknown(),
  /** SHA-256 of the body's canonical JSON. */
  checksum: z.string().regex(/^[0-9a-f]{64}$/),
  /** Other items this one names; each must be in force where it is activated. */
  requires: z.array(Dependency).max(100).default([]),
  /** Where it was exported: whether activating it needed a second person. */
  twoPerson: z.boolean(),
  /** It belongs to the deployment it came from (an endpoint's address, staff named by id). */
  environmentSpecific: z.boolean(),
});
export type PackageItem = z.output<typeof PackageItem>;

export const PackageManifest = z.strictObject({
  packageId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  /** The source register's counter when it was exported: later exports have larger versions. */
  packageVersion: z.number().int().min(0),
  producedAt: z.iso.datetime({ offset: true }),
  /** A pseudonymous staff id. */
  producedBy: z.string().min(1).max(64),
  /** The image's version it was produced on. */
  release: z.string().min(1).max(100),
  /** The deployment it came from (`staging`, `production`, …). */
  environment: z.string().min(1).max(40),
  kinds: z.array(KindName).min(1).max(50),
  /** Whether environment-specific items were asked for. */
  includesEnvironment: z.boolean(),
});
export type PackageManifest = z.output<typeof PackageManifest>;

export const ConfigPackage = z.strictObject({
  format: z.literal(CONFIG_PACKAGE_FORMAT),
  manifest: PackageManifest,
  items: z.array(PackageItem).max(MAX_PACKAGE_ITEMS),
});
export type ConfigPackage = z.output<typeof ConfigPackage>;

const issueText = (issue: z.core.$ZodIssue) =>
  issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message;

/** Levels of nesting a package file holds at most (a body's own are a few fewer). */
export const MAX_PACKAGE_DEPTH = 64;
/** Object keys never taken from a file: they reach an object's prototype when assigned. */
const PROTOTYPE_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Why a parsed file's shape is unsafe to read further: nesting deeper than any definition needs
 * (the checksum, the scan and the kinds' schemas recurse) or a key naming a prototype. Stops at
 * the first; never recurses past the limit.
 */
function shapeProblem(json: unknown): string | null {
  const visit = (value: unknown, depth: number): string | null => {
    if (value === null || typeof value !== 'object') return null;
    if (depth >= MAX_PACKAGE_DEPTH) {
      return `the file nests deeper than ${MAX_PACKAGE_DEPTH} levels`;
    }
    if (Array.isArray(value)) {
      for (const v of value) {
        const problem = visit(v, depth + 1);
        if (problem) return problem;
      }
      return null;
    }
    for (const [name, v] of Object.entries(value as Record<string, unknown>)) {
      if (PROTOTYPE_KEYS.has(name)) return `the file names a field ${name}`;
      const problem = visit(v, depth + 1);
      if (problem) return problem;
    }
    return null;
  };
  return visit(json, 0);
}

/**
 * A package file read and checked as a whole: JSON, the format, every item's kind listed in the
 * manifest, no item twice, and every checksum its body's. The problems, or the package.
 */
export function parsePackage(
  content: string,
): { ok: true; pkg: ConfigPackage } | { ok: false; problems: string[] } {
  if (Buffer.byteLength(content, 'utf8') > MAX_PACKAGE_BYTES) {
    return { ok: false, problems: [`a package is at most ${MAX_PACKAGE_BYTES} bytes`] };
  }
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    return { ok: false, problems: ['the file is not JSON'] };
  }
  const unsafe = shapeProblem(json);
  if (unsafe) return { ok: false, problems: [unsafe] };
  const parsed = ConfigPackage.safeParse(json);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.map(issueText) };
  const pkg = parsed.data;
  const problems: string[] = [];
  const kinds = new Set(pkg.manifest.kinds);
  const seen = new Set<string>();
  for (const item of pkg.items) {
    const name = `${item.kind} "${item.key}"`;
    if (!kinds.has(item.kind)) problems.push(`${name}: its kind is not in the manifest`);
    const slot = `${item.kind}\u0000${item.key}`;
    if (seen.has(slot)) problems.push(`${name}: appears twice`);
    seen.add(slot);
    if (checksumOf(item.body) !== item.checksum) {
      problems.push(`${name}: its checksum is not its body's`);
    }
    if (item.kind === SETTING_KIND && !settingKeyOf(item.key)) {
      problems.push(`${name}: a setting's key is <setting key>@<scope>`);
    }
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, pkg };
}

// ---- Settings ------------------------------------------------------------------------------

/** A setting's item key: `<setting key>@<scope>`. */
export const settingItemKey = (key: string, scope: string): string => `${key}@${scope}`;

/** A setting's key and scope from its item key; null when it is not one. */
export function settingKeyOf(itemKey: string): { key: string; scope: string } | null {
  const at = itemKey.indexOf('@');
  if (at < 1 || at === itemKey.length - 1) return null;
  return { key: itemKey.slice(0, at), scope: itemKey.slice(at + 1) };
}

/** A setting's body in a package. */
export const SettingBody = z.strictObject({ value: z.unknown() });

/**
 * Settings that never travel, by key prefix, and why (§10.1): the legal entity is statutory
 * (A8: printed on invoices, dated, cited); the grievance officer is a named person (personal
 * data); the sending identity, contact points and webhook hosts are this deployment's own.
 */
const NOT_CARRIED: readonly (readonly [string, Exclude<SettingCarriage, { carried: true }>])[] = [
  [
    'brand.legal.',
    { carried: false, refusal: 'statutory', reason: 'the legal entity is statutory' },
  ],
  [
    'brand.grievance_officer.',
    { carried: false, refusal: 'personal data', reason: 'the grievance officer is a named person' },
  ],
  [
    // consumer-protection-2026.md CP10: each certificate names the person who signed it.
    'compliance.dark_patterns.certificates',
    { carried: false, refusal: 'personal data', reason: 'a certificate names its signatory' },
  ],
  [
    'brand.email.',
    { carried: false, refusal: null, reason: 'the sending identity is this deployment’s own' },
  ],
  [
    'brand.support.',
    { carried: false, refusal: null, reason: 'the contact points are this deployment’s own' },
  ],
  [
    // The hosts automations may call (an SSRF allow-list): staging's test receivers are not
    // production's.
    'automations.webhooks.allowed_hosts',
    {
      carried: false,
      refusal: null,
      reason: 'the hosts webhooks may call are this deployment’s own',
    },
  ],
];

export type SettingCarriage =
  | { carried: true }
  | { carried: false; refusal: 'statutory' | 'personal data' | null; reason: string };

/**
 * §10.1: commercial and brand settings travel (not `brand.legal.*`); statutory values never do
 * (rule packs only, A8). Dated values start on their own dates, so a package, activated in one
 * transaction now, carries immediate ones only. A refusal refuses a package holding the key.
 */
export function settingCarriage(definition: SettingDefinition): SettingCarriage {
  if (definition.kind === 'statutory') {
    return {
      carried: false,
      refusal: 'statutory',
      reason: 'statutory values travel by rule packs',
    };
  }
  const prefix = NOT_CARRIED.find(([p]) => definition.key.startsWith(p));
  if (prefix) return prefix[1];
  if (definition.timing === 'dated') {
    return {
      carried: false,
      refusal: null,
      reason: 'a dated value starts on its own date; set it here',
    };
  }
  return { carried: true };
}

// ---- Refusals (A7, A8) ---------------------------------------------------------------------

/** The kinds and settings this release declares, by name. */
export interface PackageLookup {
  kind(name: string): ItemKind | undefined;
  setting(key: string): SettingDefinition | undefined;
}

/** Why an item refuses a package, as a code (audited and logged with the path, never a value). */
export type RefusalCode = FindingKind | 'statutory' | 'never carried' | 'refused by its kind';

/** One reason a package is refused: the item, the code, where in its body, and in words. */
export interface Refusal {
  /** The item's kind and key; `manifest` and '' for the manifest's own texts. */
  kind: string;
  /** The item's key, or `[key]` when the key itself holds what may never travel. */
  key: string;
  code: RefusalCode;
  /** Where in the body (`a.b[2]`); '' for the item as a whole. A name that is a finding: `[key]`. */
  path: string;
  /** The refusal in words, as the import's error lists it. */
  text: string;
}

const refusal = (
  item: { kind: string; key: string },
  code: RefusalCode,
  path: string,
  what: string,
  text = `${item.kind} "${item.key}"${path ? ` at ${path}` : ''}: ${code}: ${what}`,
): Refusal => ({ kind: item.kind, key: item.key, code, path, text });

const fromFinding = (item: { kind: string; key: string }, f: Finding) =>
  refusal(item, f.kind, f.path, f.what);

/** One item's refusals: its key, then its body, or what refuses it whole. */
function itemRefusals(
  item: Pick<PackageItem, 'kind' | 'key' | 'body'>,
  lookup: PackageLookup,
): Refusal[] {
  const keyFound = textFindings(item.key);
  const shown = { kind: item.kind, key: keyFound.length > 0 ? REDACTED_KEY : item.key };
  const byKey = keyFound.map((f) => refusal(shown, f.kind, '', `its key holds ${f.what}`));
  if (item.kind === SETTING_KIND) {
    const definition = lookup.setting(settingKeyOf(item.key)?.key ?? '');
    const carriage = definition ? settingCarriage(definition) : null;
    if (carriage && !carriage.carried && carriage.refusal) {
      return [...byKey, refusal(shown, carriage.refusal, '', carriage.reason)];
    }
    return [...byKey, ...scanBody(item.body).map((f) => fromFinding(shown, f))];
  }
  const kind = lookup.kind(item.kind);
  if (kind?.statutory) {
    return [...byKey, refusal(shown, 'statutory', '', 'statutory structure travels by rule packs')];
  }
  if (kind?.packaging?.exportable === false) {
    const text = `${shown.kind} "${shown.key}": this kind is never carried`;
    return [...byKey, refusal(shown, 'never carried', '', 'this kind is never carried', text)];
  }
  const found = scanBody(item.body, { keysAreData: kind?.packaging?.keysAreData === true });
  const own = (() => {
    if (!kind?.packaging?.refuse) return [];
    const parsed = kind.schema.safeParse(item.body);
    return parsed.success ? kind.packaging.refuse(parsed.data) : [];
  })();
  return [
    ...byKey,
    ...found.map((f) => fromFinding(shown, f)),
    ...own.map((p) =>
      refusal(shown, 'refused by its kind', '', p, `${shown.kind} "${shown.key}": ${p}`),
    ),
  ];
}

/**
 * Why a whole package is refused, item by item: a key or body holding a secret or personal data
 * anywhere, a statutory value or structure, a kind never carried, or a kind's own refusal; and
 * the manifest's free texts (who produced it, the release, the deployment). Empty when none.
 */
export function packageRefusalsOf(
  items: readonly Pick<PackageItem, 'kind' | 'key' | 'body'>[],
  lookup: PackageLookup,
  manifest?: Pick<PackageManifest, 'producedBy' | 'release' | 'environment'>,
): Refusal[] {
  const ofManifest = manifest
    ? scanBody({
        producedBy: manifest.producedBy,
        release: manifest.release,
        environment: manifest.environment,
      }).map((f) =>
        refusal(
          { kind: 'manifest', key: '' },
          f.kind,
          f.path,
          f.what,
          `manifest at ${f.path}: ${f.kind}: ${f.what}`,
        ),
      )
    : [];
  return [...ofManifest, ...items.flatMap((item) => itemRefusals(item, lookup))];
}

/** `packageRefusalsOf` in words: what export lists as left out and import answers. */
export function packageRefusals(
  items: readonly Pick<PackageItem, 'kind' | 'key' | 'body'>[],
  lookup: PackageLookup,
): string[] {
  return packageRefusalsOf(items, lookup).map((r) => r.text);
}

/** Whether a body belongs to the deployment it is in: the kind says so, or it names staff. */
export function environmentSpecific(kind: ItemKind | undefined, body: unknown): boolean {
  if (namesStaff(body)) return true;
  if (!kind?.packaging?.environmentSpecific) return false;
  const parsed = kind.schema.safeParse(body);
  return parsed.success ? kind.packaging.environmentSpecific(parsed.data) : false;
}

// ---- Comparing with what is here -----------------------------------------------------------

/** What is here for an item: its revision or value in force, and drafts waiting. */
export interface LocalState {
  inForce: {
    id: string;
    /** Null for a setting. */
    revision: number | null;
    checksum: string;
    body: unknown;
    createdBy: string;
    /** The import that drafted it; null when a person here did, or a seed. */
    packageId: string | null;
  } | null;
  /** Open drafts of it not made by this import. */
  drafts: { id: string; createdBy: string; packageId: string | null }[];
}

/**
 * New, unchanged, changed or conflict (§10.1, §13). A conflict is a change made here that the
 * package would replace unseen: what is in force was made by a person here (not by an import or a
 * seed), or a draft of it waits here. A conflict is never accepted without saying so.
 */
export function changeOf(
  checksum: string,
  local: LocalState,
): { change: EntryChange; reason: string | null } {
  const waiting = local.drafts.length > 0;
  const waitingReason = 'a draft of it made here waits for a decision';
  if (!local.inForce) {
    return waiting
      ? { change: 'conflict', reason: waitingReason }
      : { change: 'new', reason: null };
  }
  if (local.inForce.checksum === checksum) return { change: 'unchanged', reason: null };
  if (waiting) return { change: 'conflict', reason: waitingReason };
  if (local.inForce.packageId === null && local.inForce.createdBy !== 'system') {
    return { change: 'conflict', reason: 'what is in force here was changed here' };
  }
  return { change: 'changed', reason: null };
}

/** One field's change: `before` absent is added, `after` absent is removed. */
export interface FieldChange {
  path: string;
  before?: unknown;
  after?: unknown;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/** The fields that differ between what is here and what the package brings, path by path. */
export function fieldDiff(
  before: unknown,
  after: unknown,
  limit = MAX_DIFF_FIELDS,
): { changes: FieldChange[]; truncated: boolean } {
  const changes: FieldChange[] = [];
  let truncated = false;
  const add = (change: FieldChange) => {
    if (changes.length >= limit) truncated = true;
    else changes.push(change);
  };
  const join = (path: string, part: string | number) =>
    typeof part === 'number' ? `${path}[${part}]` : path ? `${path}.${part}` : part;
  const visit = (a: unknown, b: unknown, path: string) => {
    if (truncated) return;
    if (isRecord(a) && isRecord(b)) {
      const names = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
      for (const name of names) {
        const at = join(path, name);
        if (a[name] === undefined && b[name] !== undefined) add({ path: at, after: b[name] });
        else if (b[name] === undefined && a[name] !== undefined) add({ path: at, before: a[name] });
        else visit(a[name], b[name], at);
      }
      return;
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const at = join(path, i);
        if (i >= a.length) add({ path: at, after: b[i] });
        else if (i >= b.length) add({ path: at, before: a[i] });
        else visit(a[i], b[i], at);
      }
      return;
    }
    if (canonicalJson(a) !== canonicalJson(b)) add({ path, before: a, after: b });
  };
  if (before === undefined || before === null) {
    if (after !== undefined && after !== null) add({ path: '', after });
  } else {
    visit(before, after, '');
  }
  return { changes, truncated };
}

/**
 * The order to activate in: an item after the items of the same package it names, otherwise as
 * listed; items in a cycle keep their order (the register's own check then refuses them).
 */
export function activationOrder<
  T extends { kind: string; key: string; requires: ItemDependency[] },
>(entries: readonly T[]): T[] {
  const slot = (d: { kind: string; key: string }) => `${d.kind}\u0000${d.key}`;
  const bySlot = new Map(entries.map((e) => [slot(e), e]));
  const done = new Set<string>();
  const visiting = new Set<string>();
  const order: T[] = [];
  const visit = (entry: T) => {
    const s = slot(entry);
    if (done.has(s) || visiting.has(s)) return;
    visiting.add(s);
    for (const dep of entry.requires) {
      const named = bySlot.get(slot(dep));
      if (named) visit(named);
    }
    visiting.delete(s);
    done.add(s);
    order.push(entry);
  };
  for (const entry of entries) visit(entry);
  return order;
}

/**
 * What an item needs that is neither in force here nor accepted in the package to be activated
 * with it (environment-specific items stay drafts, so they do not count).
 */
export function unmetRequirements(
  requires: readonly ItemDependency[],
  inForceHere: (d: ItemDependency) => boolean,
  activatedWith: ReadonlySet<string>,
): ItemDependency[] {
  return requires.filter((d) => !inForceHere(d) && !activatedWith.has(`${d.kind}\u0000${d.key}`));
}

/** The key `activatedWith` holds for an item. */
export const slotOf = (d: { kind: string; key: string }): string => `${d.kind}\u0000${d.key}`;
