// A project schedule's critical path method (docs/design/project-schedule.md T3, T4, T6): tasks
// with durations in working days and finish-to-start dependencies with a wait, placed forward from
// the project's start (the plan) or from today and the site's progress (the forecast), then
// backward from the finish to give each task its float. Pure: dates are `YYYY-MM-DD` strings, the
// calendar is the business's own.
import {
  addWorkingDays,
  onOrAfter,
  onOrBefore,
  spanDays,
  workingDaysBetween,
  type Calendar,
} from './schedule-calendar';

/** A task waits for another's finish, then `lagDays` more working days. */
export interface PlanLink {
  code: string;
  lagDays: number;
}

export interface PlanTask {
  code: string;
  durationDays: number;
  after: readonly PlanLink[];
  /** The task does not start before this date. */
  notBefore: string | null;
}

/** What the site recorded for a task: none of it means not started. */
export interface Progress {
  actualStart: string | null;
  actualFinish: string | null;
  percentComplete: number;
}

export interface Placed {
  start: string;
  finish: string;
  /** Finished: its dates are the actual ones and it takes no part in the critical path. */
  done: boolean;
  /** The latest finish that does not move the project's; null for a finished task. */
  lateFinish: string | null;
  /** Working days it may slip without moving the finish; null for a finished task. */
  floatDays: number | null;
  critical: boolean;
}

export interface Solved {
  tasks: ReadonlyMap<string, Placed>;
  /** The project's finish: the latest finish of any task. */
  finish: string;
  /** The critical tasks in the order they happen. */
  criticalPath: readonly string[];
}

/** A task's order in a topological sort, or the tasks that wait on each other in a cycle. */
export type Ordering = { order: string[] } | { cycle: string[] };

export function topoOrder(tasks: readonly PlanTask[]): Ordering {
  const waiting = new Map(tasks.map((t) => [t.code, t.after.length]));
  const successors = new Map<string, string[]>(tasks.map((t) => [t.code, []]));
  for (const task of tasks) {
    for (const link of task.after) successors.get(link.code)?.push(task.code);
  }
  const ready = tasks.filter((t) => t.after.length === 0).map((t) => t.code);
  const order: string[] = [];
  for (let next = ready.shift(); next !== undefined; next = ready.shift()) {
    order.push(next);
    for (const code of successors.get(next) ?? []) {
      const left = (waiting.get(code) ?? 0) - 1;
      waiting.set(code, left);
      if (left === 0) ready.push(code);
    }
  }
  if (order.length === tasks.length) return { order };
  const placed = new Set(order);
  return { cycle: tasks.map((t) => t.code).filter((code) => !placed.has(code)) };
}

interface Position {
  start: string;
  finish: string;
  done: boolean;
}

/** How one task is placed once the end of its predecessors is known. */
type Place = (task: PlanTask, earliest: string) => Position;

const later = (a: string, b: string) => (a > b ? a : b);

function forwardPass(
  tasks: readonly PlanTask[],
  order: readonly string[],
  floorOf: (task: PlanTask) => string,
  place: Place,
  calendar: Calendar,
): Map<string, Position> {
  const byCode = new Map(tasks.map((t) => [t.code, t]));
  const positions = new Map<string, Position>();
  for (const code of order) {
    const task = byCode.get(code)!;
    let earliest = floorOf(task);
    for (const link of task.after) {
      const before = positions.get(link.code)!;
      earliest = later(earliest, addWorkingDays(before.finish, 1 + link.lagDays, calendar));
    }
    positions.set(code, place(task, onOrAfter(earliest, calendar)));
  }
  return positions;
}

interface Late {
  lateStart: string;
  lateFinish: string;
  floatDays: number;
}

/** Each unfinished task's latest dates, from the project's finish backwards (T4). */
function backwardPass(
  tasks: readonly PlanTask[],
  order: readonly string[],
  positions: ReadonlyMap<string, Position>,
  end: string,
  calendar: Calendar,
): Map<string, Late> {
  const successors = new Map<string, PlanLink[]>(tasks.map((t) => [t.code, []]));
  for (const task of tasks) {
    for (const link of task.after) {
      successors.get(link.code)?.push({ code: task.code, lagDays: link.lagDays });
    }
  }
  const late = new Map<string, Late>();
  for (const code of [...order].reverse()) {
    const at = positions.get(code)!;
    if (at.done) continue;
    let lateFinish = end;
    for (const next of successors.get(code) ?? []) {
      const after = late.get(next.code);
      if (!after) continue;
      const bound = addWorkingDays(after.lateStart, -(1 + next.lagDays), calendar);
      if (bound < lateFinish) lateFinish = bound;
    }
    const span = spanDays(at.start, at.finish, calendar);
    late.set(code, {
      lateStart: addWorkingDays(lateFinish, -(span - 1), calendar),
      lateFinish,
      floatDays: workingDaysBetween(at.finish, lateFinish, calendar),
    });
  }
  return late;
}

function solve(
  tasks: readonly PlanTask[],
  floorOf: (task: PlanTask) => string,
  place: Place,
  calendar: Calendar,
): Solved {
  const ordering = topoOrder(tasks);
  if ('cycle' in ordering) {
    throw new Error(`Tasks wait for each other: ${ordering.cycle.join(', ')}.`);
  }
  const { order } = ordering;
  const positions = forwardPass(tasks, order, floorOf, place, calendar);
  const last = [...positions.values()].reduce((a, p) => later(a, p.finish), '');
  const end = last === '' ? '' : onOrBefore(last, calendar);
  const late = backwardPass(tasks, order, positions, end, calendar);
  const placed = new Map<string, Placed>();
  for (const code of order) {
    const at = positions.get(code)!;
    const slack = late.get(code);
    placed.set(code, {
      start: at.start,
      finish: at.finish,
      done: at.done,
      lateFinish: slack?.lateFinish ?? null,
      floatDays: slack ? Math.max(0, slack.floatDays) : null,
      critical: slack !== undefined && slack.floatDays <= 0,
    });
  }
  const rank = new Map(order.map((code, i) => [code, i]));
  const criticalPath = order
    .filter((code) => placed.get(code)!.critical)
    .sort((a, b) => {
      const byStart = placed.get(a)!.start.localeCompare(placed.get(b)!.start);
      return byStart !== 0 ? byStart : rank.get(a)! - rank.get(b)!;
    });
  return { tasks: placed, finish: last, criticalPath };
}

/** T4: the plan, with no progress: every task as early as its predecessors and dates allow. */
export function planSchedule(
  tasks: readonly PlanTask[],
  startDate: string,
  calendar: Calendar,
): Solved {
  return solve(
    tasks,
    (task) => (task.notBefore ? later(startDate, task.notBefore) : startDate),
    (task, earliest) => ({
      start: earliest,
      finish: addWorkingDays(earliest, task.durationDays - 1, calendar),
      done: false,
    }),
    calendar,
  );
}

/** What is left of a task that is part done: its duration times what is left, at least a day. */
export const remainingDays = (durationDays: number, percentComplete: number): number =>
  Math.max(1, Math.ceil((durationDays * (100 - percentComplete)) / 100));

/**
 * T6: where the project will finish now. A task not started cannot start before `asOf` (today);
 * one in progress has its remaining working days counted from today; a finished one keeps its
 * actual dates.
 */
export function forecastSchedule(
  tasks: readonly PlanTask[],
  progress: ReadonlyMap<string, Progress>,
  startDate: string,
  asOf: string,
  calendar: Calendar,
): Solved {
  const floor = later(startDate, asOf);
  return solve(
    tasks,
    (task) => (task.notBefore ? later(floor, task.notBefore) : floor),
    (task, earliest) => {
      const seen = progress.get(task.code);
      if (seen?.actualStart && seen.actualFinish) {
        return { start: seen.actualStart, finish: seen.actualFinish, done: true };
      }
      if (seen?.actualStart) {
        const from = onOrAfter(later(asOf, seen.actualStart), calendar);
        const left = remainingDays(task.durationDays, seen.percentComplete);
        return {
          start: seen.actualStart,
          finish: addWorkingDays(from, left - 1, calendar),
          done: false,
        };
      }
      return {
        start: earliest,
        finish: addWorkingDays(earliest, task.durationDays - 1, calendar),
        done: false,
      };
    },
    calendar,
  );
}
