// Group checks over time (docs/design/configuration.md §2): settings that must fit together are
// checked wherever their values can change, not only at the new value's start. A row scheduled for
// later is in force from its date, so an edit made today must also fit the values due then, and a
// row scheduled today must fit every later row already waiting. Pure.
import { istDate } from '@platform/kernel';
import type { SettingGroup } from './registry';
import { resolveValue, type ActiveRow } from './resolve';

/** The latest instant a Date holds: an immediate key's latest row is in force there. */
export const END_OF_TIME = new Date(8.64e15);

export interface GroupTimeline {
  group: SettingGroup;
  /** The scope the values are read in: the new value's. */
  scope: string;
  /** The first instant checked: the new value's start (or now). */
  from: Date;
  /** Each key's active rows; a new dated value is among them. */
  rowsOf: (key: string) => readonly ActiveRow[];
  /** Values that stand at every instant: an immediate value just written, or a batch's. */
  fixed?: ReadonlyMap<string, unknown> | undefined;
}

/**
 * The instants a group's values can change at from `from` on: `from` itself and every later start
 * of a row of one of its keys. An immediate key never has a row scheduled later (L2), so its
 * latest row stands throughout.
 */
export function groupInstants({ group, from, rowsOf }: GroupTimeline): Date[] {
  const later = group.keys
    .flatMap((d) => rowsOf(d.key))
    .map((row) => row.validFrom.getTime())
    .filter((t) => t > from.getTime());
  return [from.getTime(), ...new Set(later)].sort((a, b) => a - b).map((t) => new Date(t));
}

/** §2: why the group's values do not fit together at `from` or at a later change; empty when they do. */
export function groupTimelineProblems(timeline: GroupTimeline): string[] {
  const { group, scope, from, rowsOf, fixed } = timeline;
  const problems = groupInstants(timeline).flatMap((at) => {
    const values = Object.fromEntries(
      group.keys.map((d) => [
        d.key,
        fixed?.has(d.key)
          ? fixed.get(d.key)
          : resolveValue(d, rowsOf(d.key), d.timing === 'immediate' ? END_OF_TIME : at, scope)
              .value,
      ]),
    );
    const found = group.check(values);
    return at.getTime() === from.getTime()
      ? found
      : found.map((p) => `${p} (from ${istDate(at)}, when a scheduled value starts)`);
  });
  return [...new Set(problems)];
}
