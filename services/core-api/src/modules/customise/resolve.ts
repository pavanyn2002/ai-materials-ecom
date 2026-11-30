// The revision in force (docs/design/adaptability.md §3, A1, A3, A5): among a key's revisions that
// were ever activated, the one with the latest `validFrom` at or before the instant; none when that
// one was retired or disabled before the instant (the shipped default applies). Pure.
import type { ItemStatus } from './activation-rules';

/** A revision as the cache holds it: one that was activated (so it has a start). */
export interface TimelineRow {
  id: string;
  kind: string;
  key: string;
  revision: number;
  status: ItemStatus;
  body: unknown;
  validFrom: Date;
  /** When it was retired or disabled; null otherwise. */
  closedAt: Date | null;
}

/** What a document keeps of a definition it was made under (A3), beside its `settingRefs`. */
export interface ItemRef {
  kind: string;
  key: string;
  itemId: string;
  revision: number;
}

/** Statuses after which a revision stops at `closedAt` rather than at the next one's start. */
const ENDS_ON_CLOSE: readonly ItemStatus[] = ['withdrawn', 'disabled'];

/** A revision's place in its key's timeline: what `inForceAt` and `nextAfter` read. */
export type TimelinePlace = Pick<TimelineRow, 'validFrom' | 'status' | 'closedAt'>;

/** The revision of one kind and key in force at `at`, or null. */
export function inForceAt<R extends TimelinePlace>(rows: readonly R[], at: Date): R | null {
  let found: R | null = null;
  for (const row of rows) {
    if (row.validFrom > at) continue;
    if (!found || row.validFrom > found.validFrom) found = row;
  }
  if (!found) return null;
  if (ENDS_ON_CLOSE.includes(found.status) && found.closedAt && found.closedAt <= at) return null;
  return found;
}

/** The earliest revision that starts after `at`: a dated kind's next change. */
export function nextAfter<R extends TimelinePlace>(rows: readonly R[], at: Date): R | null {
  let found: R | null = null;
  for (const row of rows) {
    if (row.validFrom <= at || row.status !== 'active') continue;
    if (!found || row.validFrom < found.validFrom) found = row;
  }
  return found;
}

export const refOf = (row: TimelineRow): ItemRef => ({
  kind: row.kind,
  key: row.key,
  itemId: row.id,
  revision: row.revision,
});
