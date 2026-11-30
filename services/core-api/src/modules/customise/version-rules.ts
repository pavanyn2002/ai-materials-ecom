// Configuration versions and rollback (docs/design/adaptability.md §10.3; R3-38): what a version
// keeps of each activation (one draft, values saved together, or an import), its label, and what a
// rollback to version N restores: for each setting scope and item changed after N, what was in
// force just before the first of those changes. Statutory values are never restored (A8: a new
// cited row or a pack). Pure.
import type { Tx } from '@platform/outbox';
import type { SettingDefinition, VersionedValue } from '../settings';

/** What made a version: one draft (or a retirement), values saved together, an import. */
export const VERSION_SOURCES = ['draft', 'batch', 'package'] as const;
export type VersionSource = (typeof VERSION_SOURCES)[number];

/** Versions listed a page at a time, newest first. */
export const VERSIONS_PAGE = 50;
/** A label's length at most. */
export const MAX_VERSION_LABEL = 200;
/** Later versions a rollback reads at most; one further back is refused (`ROLLBACK_TOO_FAR`). */
export const MAX_ROLLBACK_SPAN = 1000;
/** A rollback's dated drafts start this long on unless asked otherwise (C4 asks five minutes). */
export const ROLLBACK_DATED_LEAD_MS = 60 * 60_000;

/** What a version keeps of an item it activated or retired. */
export interface VersionedItem {
  itemId: string;
  kind: string;
  key: string;
  revision: number;
  /** `retired`: no revision in force after it (the shipped default applies). */
  action: 'activated' | 'retired';
  /** The revision in force just before; null when none was. */
  before: { itemId: string; revision: number } | null;
}

/** One activation's change, as the registers hand it to the recorder. */
export interface VersionChange {
  source: VersionSource;
  actor: { id: string; requestId?: string | undefined };
  values: readonly VersionedValue[];
  items: readonly VersionedItem[];
  /** The configuration import (`cpi_…`) a package version activated. */
  packageId?: string | undefined;
  /** Said by the caller (an import); else made from what it activated. */
  label?: string | undefined;
}

/** Records a configuration version in the activation's own transaction. */
export type VersionRecorder = (tx: Tx, change: VersionChange) => Promise<void>;

const cut = (text: string) =>
  text.length <= MAX_VERSION_LABEL ? text : `${text.slice(0, MAX_VERSION_LABEL - 1)}…`;

const valueName = (v: Pick<VersionedValue, 'key' | 'scope'>) =>
  v.scope === 'default' ? v.key : `${v.key} (${v.scope})`;
const itemName = (i: VersionedItem) =>
  i.action === 'retired'
    ? `${i.kind} "${i.key}" retired`
    : `${i.kind} "${i.key}" revision ${i.revision}`;

/** A version's label: the caller's, or what it changed (the first, and how many more). */
export function versionLabel(change: Pick<VersionChange, 'values' | 'items' | 'label'>): string {
  if (change.label?.trim()) return cut(change.label.trim());
  const names = [...change.values.map(valueName), ...change.items.map(itemName)];
  if (names.length === 0) return 'Nothing activated';
  return cut(names.length === 1 ? names[0]! : `${names[0]} and ${names.length - 1} more`);
}

/** A setting's slot: its key and scope. */
export const valueSlot = (v: Pick<VersionedValue, 'key' | 'scope'>): string =>
  `${v.key}@${v.scope}`;
/** An item's slot: its kind and key. */
export const itemSlot = (i: Pick<VersionedItem, 'kind' | 'key'>): string => `${i.kind}/${i.key}`;

/**
 * What a rollback to version N restores: for each setting scope and item changed by the versions
 * after N (oldest first), its entry in the first of them, whose `before` is what was in force at
 * N. A slot no later version changed is as it was at N already.
 */
export function restoreTargets(
  later: readonly { values: readonly VersionedValue[]; items: readonly VersionedItem[] }[],
): { values: VersionedValue[]; items: VersionedItem[] } {
  const values = new Map<string, VersionedValue>();
  const items = new Map<string, VersionedItem>();
  for (const version of later) {
    for (const v of version.values) {
      if (!values.has(valueSlot(v))) values.set(valueSlot(v), v);
    }
    for (const i of version.items) {
      if (!items.has(itemSlot(i))) items.set(itemSlot(i), i);
    }
  }
  return { values: [...values.values()], items: [...items.values()] };
}

/**
 * A8: a statutory value is never restored by a rollback (its path is a new cited row or a pack),
 * nor `brand.legal.*` (printed on invoices; statutory as packages treat it, §10.1).
 */
export const statutoryValue = (d: Pick<SettingDefinition, 'kind' | 'key'>): boolean =>
  d.kind === 'statutory' || d.key.startsWith('brand.legal.');

/** Why a rollback drafts nothing for a slot. */
export const ROLLBACK_SKIPS = [
  /** What is in force is the version's already. */
  'unchanged',
  /** A statutory value or kind (A8). */
  'statutory',
  /** A setting or kind this release does not know. */
  'unknown',
  /** It was added after the version; retiring it is a step of its own. */
  'added',
  /** The register would not take the draft (its checks, in the note). */
  'refused',
  /** At the version its scope read another scope's value: a rollback adds no override. */
  'override',
  /** A later value of a dated key is scheduled after the draft's start; it would follow. */
  'scheduled',
  /** A draft restoring it waits already. */
  'drafted',
] as const;
export type RollbackSkip = (typeof ROLLBACK_SKIPS)[number];

/**
 * Whether a scope read another scope's value at the version (a fallback): its `before` came from
 * no row or from a row of another scope. Restoring that would pin an override the scope never
 * had, so a rollback leaves it (`override`). The default scope's shipped default is restored as
 * a row with that value.
 */
export const followedFallback = (scope: string, beforeRowScope: string | null): boolean =>
  scope !== 'default' && beforeRowScope !== scope;

/** When a rollback's dated drafts start: the time asked for, else an hour on. */
export const rollbackStart = (now: Date, asked?: Date | undefined): Date =>
  asked ?? new Date(now.getTime() + ROLLBACK_DATED_LEAD_MS);
