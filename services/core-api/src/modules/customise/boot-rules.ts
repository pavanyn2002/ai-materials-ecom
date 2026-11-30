// What the release no longer offers (docs/design/adaptability.md A5, §13): at boot, the active
// items whose kind this release lacks, whose body no longer fits its kind, or that name an item no
// longer in force, are disabled with the reason; drafts of a kind the release lacks leave the queue
// the same way. After a change, only the items that name the changed one (in turn) are checked
// again. Nothing refuses to start. Pure.
import { bodyProblems, parseBody, type ItemContext, type ItemKind } from './kinds';

/** A row that may need disabling: active, or a draft. */
export interface OpenRow {
  id: string;
  kind: string;
  key: string;
  status: 'active' | 'draft';
  body: unknown;
}

export interface Disabling {
  id: string;
  reason: string;
}

/** The column's bound (0131's CHECK). */
export const MAX_REASON = 1000;

const clip = (reason: string) =>
  reason.length <= MAX_REASON ? reason : `${reason.slice(0, MAX_REASON - 1)}…`;

const slot = (kind: string, key: string) => `${kind}\u0000${key}`;

/** A kind and key just activated or retired. */
export interface ChangedItem {
  kind: string;
  key: string;
}

/** What an active row names; nothing when its kind is unknown or its body does not parse. */
function namesOf(row: OpenRow, kinds: ReadonlyMap<string, ItemKind>) {
  const kind = kinds.get(row.kind);
  if (!kind) return [];
  const parsed = parseBody(kind, row.body);
  return parsed.ok ? (kind.dependsOn?.(parsed.body, row.key) ?? []) : [];
}

/**
 * The ids of the active rows that name the changed item, directly or through another such row.
 * The changed kind and key's own row is not one of them (activation has just checked it).
 */
export function dependantsOf(
  rows: readonly OpenRow[],
  kinds: ReadonlyMap<string, ItemKind>,
  changed: ChangedItem,
): Set<string> {
  const changedSlot = slot(changed.kind, changed.key);
  const reached = new Set([changedSlot]);
  const candidates = rows
    .filter((r) => r.status === 'active' && slot(r.kind, r.key) !== changedSlot)
    .map((row) => ({ row, names: namesOf(row, kinds) }))
    .filter((c) => c.names.length > 0);
  const ids = new Set<string>();
  for (let grew = true; grew;) {
    grew = false;
    for (const { row, names } of candidates) {
      if (ids.has(row.id) || !names.some((d) => reached.has(slot(d.kind, d.key)))) continue;
      ids.add(row.id);
      reached.add(slot(row.kind, row.key));
      grew = true;
    }
  }
  return ids;
}

/**
 * Every open row to disable and why, the dependants of a disabled item included. With
 * `unknownKinds: 'keep'` (after a change, rather than at boot) rows of kinds this instance does not
 * know are left alone and count as in force: during a rolling deploy an instance of the release
 * before must not disable what the new release added. With `changed` (after an activation or a
 * retirement) only the rows naming that item, in turn, are checked, and one whose body this
 * instance cannot parse is left for boot: an instance of another release must not disable items
 * shaped for its own (a rolling deploy).
 */
export function disablePlan(
  rows: readonly OpenRow[],
  kinds: ReadonlyMap<string, ItemKind>,
  now: Date,
  options: { unknownKinds: 'disable' | 'keep'; changed?: ChangedItem | undefined } = {
    unknownKinds: 'disable',
  },
): Disabling[] {
  const only = options.changed ? dependantsOf(rows, kinds, options.changed) : null;
  const out = new Map<string, string>();
  if (options.unknownKinds === 'disable') {
    for (const row of rows) {
      if (!kinds.has(row.kind)) out.set(row.id, `The kind "${row.kind}" is not in this release.`);
    }
  }
  const standing = new Map(
    rows
      .filter((r) => r.status === 'active' && !out.has(r.id))
      .map((r) => [slot(r.kind, r.key), r]),
  );
  // Only the kinds this release knows are checked further (after a change, only the dependants
  // whose body parses here).
  const active = [...standing.values()].filter(
    (r) =>
      kinds.has(r.kind) && (!only || (only.has(r.id) && parseBody(kinds.get(r.kind)!, r.body).ok)),
  );
  // An active row is the newest revision ever activated for its key: its own `previous`.
  const ctxOf = (row: OpenRow): ItemContext => ({
    now,
    key: row.key,
    inForce: (kind, k) => standing.get(slot(kind, k))?.body ?? null,
    keysInForce: (kind) => [...standing.values()].filter((r) => r.kind === kind).map((r) => r.key),
    previous: row.body,
    standing: true,
  });
  for (const row of active) {
    const problems = bodyProblems(kinds.get(row.kind)!, row.body, ctxOf(row));
    if (problems.length > 0) {
      out.set(row.id, `It no longer fits this release: ${problems.join('; ')}`);
      standing.delete(slot(row.kind, row.key));
    }
  }
  // An item naming one just disabled goes too; at most one round per active item.
  for (let round = 0; round <= active.length; round += 1) {
    let changed = false;
    for (const row of active) {
      if (out.has(row.id)) continue;
      const kind = kinds.get(row.kind)!;
      const parsed = parseBody(kind, row.body);
      const missing = (parsed.ok ? (kind.dependsOn?.(parsed.body, row.key) ?? []) : []).find(
        (d) => !standing.has(slot(d.kind, d.key)),
      );
      if (!missing) continue;
      out.set(row.id, `It names ${missing.kind} "${missing.key}", which is not in force.`);
      standing.delete(slot(row.kind, row.key));
      changed = true;
    }
    if (!changed) break;
  }
  return [...out].map(([id, reason]) => ({ id, reason: clip(reason) }));
}
