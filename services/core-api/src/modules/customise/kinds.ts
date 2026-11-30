// Definition kinds (docs/design/adaptability.md §3, D-ADAPT-2, D-ADAPT-3): each structural kind is
// declared once, in code, by the module that reads it, with `defineItemKind`; the register knows
// only what a kind says here. A kind the release no longer declares disables its items at boot
// (A5). Pure.
import type { Permission } from '@platform/authz';
import { z } from 'zod';

/** A kind's name: `stage_template`, `custom_field`, … */
export const KIND_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;
/** An item's stable key within its kind (§3). */
export const KEY_PATTERN = /^[a-z][a-z0-9_.:-]{1,79}$/;
/** A body as JSON, at most this long: definitions are hand-made, not data. */
export const MAX_BODY_BYTES = 256 * 1024;

/**
 * Who drafts items of a kind (§3): `customise:manage` (fields, stage templates, enquiry lines,
 * automations, document templates, translation packs), or the narrower admin permissions.
 */
export const ITEM_PERMISSIONS = [
  'customise:manage',
  'approvals:policies:manage',
  'providers:manage',
  'webhooks:manage',
] as const satisfies readonly Permission[];
export type ItemPermission = (typeof ITEM_PERMISSIONS)[number];

/** Another item an item names (a webhook endpoint an automation calls, …). */
export interface ItemDependency {
  kind: string;
  key: string;
}

/** What `validate` may read: the instant, the item's own key and the items in force. */
export interface ItemContext {
  now: Date;
  /**
   * The key of the item being validated, so a body can be checked against what its key names
   * (R3-20; a custom field's record type is in it, R3-24; a translation pack's is its language,
   * R3-34; a provider instance's key and body must agree, R3-32).
   */
  key: string;
  /** The body in force for a kind and key now, or null. */
  inForce(kind: string, key: string): unknown;
  /** Every key of a kind with a revision in force now (limits across a kind's items, R3-24). */
  keysInForce(kind: string): string[];
  /**
   * The newest body ever activated for this key (in force, superseded, retired or disabled
   * since), or null when none ever was: what may not change across revisions is checked against
   * it, so retiring first does not get round the check (a custom field's type, R3-24). As stored:
   * it may not parse under this release's schema.
   */
  previous: unknown;
  /**
   * True when an item already in force is checked again (A5: at boot, after another item
   * changed); false when a draft is made or activated. A kind whose items stay usable in part
   * (a translation pack serves the keys that still fit) checks only what would make it unusable.
   */
  standing?: boolean | undefined;
  /**
   * The items in force that name a kind and key (`dependsOn`): what a draft is checked against
   * when it would change what they read (a field a policy reads given to the customer to write,
   * R3-11 ADAPT-2). Given when a draft is made or activated, not at boot.
   */
  namedBy?(kind: string, key: string): ItemDependency[];
}

/**
 * How a kind's items travel in a configuration package (§10.1, R3-36). Every kind travels unless
 * it says otherwise; secrets, personal data and statutory values never do (A7, A8), whatever the
 * kind says, by the package's own scan. Methods, so a kind of any schema joins one list.
 */
export interface ItemPackaging<B = unknown> {
  /** False: never carried (items that only mean something in this deployment). Default true. */
  exportable?: boolean | undefined;
  /**
   * Whether this body belongs to this deployment (an endpoint's address, a provider's account,
   * staff named by id): left out of an export unless asked; imported, it stays a draft the
   * package does not activate, for a person to check here first. A kind decides for the whole
   * body: a body without its deployment's fields would not fit the kind's schema.
   */
  environmentSpecific?(body: B): boolean;
  /** Why this body may never travel (A7), in words; empty when it may. */
  refuse?(body: B): string[];
  /**
   * The body's object keys are data (a translation pack's message keys), not field names: the
   * secret scan reads its values only.
   */
  keysAreData?: boolean | undefined;
}

/**
 * A kind (`defineItemKind`). `twoPerson`, `validate` and `dependsOn` are pure and synchronous: they
 * run when a draft is made, when it is activated and, for active items, at every boot.
 */
export interface ItemKind<S extends z.ZodType = z.ZodType> {
  kind: string;
  /** The console's name for the kind and one line on what it changes. */
  label: string;
  help: string;
  /** The body. Parsed on every draft (the stored body is its output) and at boot. */
  schema: S;
  /** Drafting needs it; activating needs it and `config:activate` (C5). */
  permission: ItemPermission;
  /**
   * Statutory structure (A8): also `config:tax:manage`, a citation on every draft, and always two
   * people. Statutory values stay on the settings register; this is for statutory items only.
   */
  statutory?: boolean | undefined;
  /**
   * A dated kind's drafts carry the instant they start (at least five minutes on, C4) and keep
   * the revision before in force until then; any other kind is in force from its activation.
   */
  dated?: boolean | undefined;
  /** Narrower than KEY_PATTERN when a kind's keys have a shape (`<recordType>.<field>`). */
  keyPattern?: RegExp | undefined;
  /** A larger body than MAX_BODY_BYTES (a translation pack holds every message of a language). */
  maxBodyBytes?: number | undefined;
  /**
   * A kind whose key is said by its body (a document template's `<kind>:<scope>:<lang>`): a
   * draft's key must be this, so what decides `twoPerson` and what the key says cannot differ.
   */
  keyOf?(body: z.output<S>): string;
  /**
   * D-ADAPT-3: whether this revision needs a second person, from its body and the newest body ever
   * activated for its key (in force, superseded, retired or disabled since; null when none ever
   * was), so "changes the milestone plan" can be said and retiring first does not get round it.
   */
  twoPerson(body: z.output<S>, previous: z.output<S> | null): boolean;
  /**
   * A5: what the body names that this release does not offer (a registry key, a process, a state,
   * a variable, an adapter), in words. A draft with problems is refused; an active item with
   * problems at boot is disabled with them as its reason. A problem may start with an error code
   * (`TEMPLATE_STATUTORY_MISSING: …`), which the refusal then carries instead of `ITEM_INVALID`.
   */
  validate?(body: z.output<S>, ctx: ItemContext): string[];
  /**
   * The items this one names; each must be in force to activate it, or it is disabled at boot.
   * `key` is the item's own (an approval policy's process says whose custom fields it reads); the
   * register always passes it.
   */
  dependsOn?(body: z.output<S>, key?: string): ItemDependency[];
  /**
   * Retiring an item of this kind that an item in force names is refused (`ITEM_IN_USE`), rather
   * than disabling what names it (A5): a custom field an approval policy, an automation or an
   * enquiry line reads is changed there first (R3-11 ADAPT-1).
   */
  keptWhileNamed?: boolean | undefined;
  /** How its items travel in a configuration package (§10.1); carried as they are when absent. */
  packaging?: ItemPackaging<z.output<S>> | undefined;
  /**
   * A6 (§10.2, R3-37): the change a two-person revision of this kind makes (money, tax, policy or
   * approval), which a second person activates only after a fresh preview of it. Statutory kinds
   * are tax changes whatever they say; absent: no preview is required (one may still be made).
   */
  previewed?: 'money' | 'tax' | 'policy' | 'approval' | undefined;
}

/**
 * Declares a kind; typed so `twoPerson` and the readers see the schema's output. Methods, not
 * function properties, so a kind of any schema joins one `ItemKind[]` list.
 */
export const defineItemKind = <S extends z.ZodType>(kind: ItemKind<S>): ItemKind<S> => kind;

/** Why a list of kinds cannot be registered: a bad name, a duplicate. Boot fails on any. */
export function kindProblems(kinds: readonly ItemKind[]): string[] {
  const seen = new Set<string>();
  return kinds.flatMap((k) => {
    const problems: string[] = [];
    if (!KIND_PATTERN.test(k.kind)) problems.push(`${k.kind}: not a kind name`);
    if (seen.has(k.kind)) problems.push(`${k.kind}: declared twice`);
    seen.add(k.kind);
    return problems;
  });
}

/** The kinds by name; throws on any problem (a wiring mistake). */
export function createKindRegistry(kinds: readonly ItemKind[]): ReadonlyMap<string, ItemKind> {
  const problems = kindProblems(kinds);
  if (problems.length > 0) throw new Error(`Definition kinds: ${problems.join('; ')}`);
  return new Map(kinds.map((k) => [k.kind, k]));
}

/** C5 and D-ADAPT-3: statutory items always need two people; otherwise the kind decides. */
export const needsTwo = (kind: ItemKind, body: unknown, previous: unknown): boolean =>
  kind.statutory === true || kind.twoPerson(body, previous);

/** Each issue as `path: message`, as the console shows a refused draft. */
const issueText = (issue: z.core.$ZodIssue) =>
  issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message;

/** A key, or why it does not fit the kind (and, for a kind keyed by its body, the body). */
export function keyProblems(kind: ItemKind, key: string, body?: unknown): string[] {
  if (!KEY_PATTERN.test(key)) return ['key must be 2 to 80 of a-z, 0-9, _ . : - from a letter'];
  if (kind.keyPattern && !kind.keyPattern.test(key)) return ['key is not in this kind’s format'];
  const said = body !== undefined && kind.keyOf ? kind.keyOf(body) : null;
  if (said !== null && said !== key) return [`key must be ${said} for this body`];
  return [];
}

/** A refusal's code: the first problem's own (`CODE: …`), else ITEM_INVALID. */
export function refusalCode(problems: readonly string[]): string {
  for (const problem of problems) {
    const code = /^([A-Z][A-Z0-9_]{2,63}): /.exec(problem)?.[1];
    if (code) return code;
  }
  return 'ITEM_INVALID';
}

/** The body parsed by its kind, or the problems; the stored body is the parsed one. */
export function parseBody(
  kind: ItemKind,
  body: unknown,
): { ok: true; body: unknown } | { ok: false; problems: string[] } {
  const parsed = kind.schema.safeParse(body);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.map(issueText) };
  const size = Buffer.byteLength(JSON.stringify(parsed.data) ?? '', 'utf8');
  const most = kind.maxBodyBytes ?? MAX_BODY_BYTES;
  if (size > most) {
    return { ok: false, problems: [`body is ${size} bytes; at most ${most}`] };
  }
  return { ok: true, body: parsed.data };
}

/** Everything wrong with a body in force or about to be: its schema, then the kind's checks. */
export function bodyProblems(kind: ItemKind, body: unknown, ctx: ItemContext): string[] {
  const parsed = parseBody(kind, body);
  if (!parsed.ok) return parsed.problems;
  return kind.validate?.(parsed.body, ctx) ?? [];
}

/** JSON with object keys sorted (undefined members left out), so equal bodies hash equal. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v ?? null)).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** The kind's body as JSON Schema for the console's generic form; null when it cannot say. */
export function jsonSchemaOf(kind: ItemKind): unknown {
  try {
    return z.toJSONSchema(kind.schema, { unrepresentable: 'any' });
  } catch {
    return null;
  }
}
