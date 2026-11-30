// Tracking a project schedule against its baseline and feeding materials and crew from it
// (docs/design/project-schedule.md T7, T8, §1 points 2 to 4). Pure: dates are `YYYY-MM-DD`
// strings, the calendar is the business's own.
import {
  addWorkingDays,
  isWorkingDay,
  shiftDate,
  workingDaysBetween,
  type Calendar,
} from './schedule-calendar';

/** One task as the baseline froze it. */
export interface BaselineTask {
  code: string;
  name: string;
  start: string;
  finish: string;
  durationDays: number;
}

export interface Slip {
  /** Working days later than the baseline (negative: earlier). */
  startDays: number;
  finishDays: number;
}

export interface Variance {
  tasks: ReadonlyMap<string, Slip>;
  /** Tasks in the plan the baseline did not have. */
  added: readonly string[];
  /** Tasks the baseline had that the plan no longer has. */
  removed: readonly string[];
  /** The project's finish against the baseline's. */
  projectFinishDays: number;
}

/** T7: each task's forecast dates against the baseline's, in working days. */
export function varianceOf(
  baseline: { finish: string; tasks: readonly BaselineTask[] },
  forecast: { finish: string; tasks: ReadonlyMap<string, { start: string; finish: string }> },
  calendar: Calendar,
): Variance {
  const tasks = new Map<string, Slip>();
  const frozen = new Set<string>();
  for (const base of baseline.tasks) {
    frozen.add(base.code);
    const now = forecast.tasks.get(base.code);
    if (!now) continue;
    tasks.set(base.code, {
      startDays: workingDaysBetween(base.start, now.start, calendar),
      finishDays: workingDaysBetween(base.finish, now.finish, calendar),
    });
  }
  return {
    tasks,
    added: [...forecast.tasks.keys()].filter((code) => !frozen.has(code)),
    removed: baseline.tasks.map((t) => t.code).filter((code) => !forecast.tasks.has(code)),
    projectFinishDays: workingDaysBetween(baseline.finish, forecast.finish, calendar),
  };
}

/** What the work weighs: a whole percent of the plan's working days that are done. */
export function actualPercent(
  tasks: readonly { durationDays: number; percentComplete: number }[],
): number {
  const total = tasks.reduce((sum, t) => sum + t.durationDays, 0);
  if (total === 0) return 0;
  const done = tasks.reduce((sum, t) => sum + t.durationDays * t.percentComplete, 0);
  return Math.round(done / total);
}

/**
 * What the plan says should be done by the start of `asOf`, as a whole percent of its working days:
 * each task's working days from its start to `asOf`, up to its duration.
 */
export function plannedPercent(
  tasks: readonly { start: string; durationDays: number }[],
  asOf: string,
  calendar: Calendar,
): number {
  const total = tasks.reduce((sum, t) => sum + t.durationDays, 0);
  if (total === 0) return 0;
  const done = tasks.reduce((sum, t) => {
    if (asOf <= t.start) return sum;
    // Working days from the start up to, not including, `asOf`.
    const elapsed =
      workingDaysBetween(t.start, shiftDate(asOf, -1), calendar) +
      (isWorkingDay(t.start, calendar) ? 1 : 0);
    return sum + Math.min(t.durationDays, elapsed);
  }, 0);
  return Math.round((done / total) * 100);
}

export interface NeedingTask {
  code: string;
  /** Its forecast start; a task that has started needs nothing more. */
  start: string;
  started: boolean;
  needs: readonly { boqId: string; rowNo: number }[];
}

export interface NeedByProposal {
  boqId: string;
  rowNo: number;
  needBy: string;
  /** The tasks that need the row and have not started: the earliest sets the date. */
  tasks: string[];
  /** The date was before today: it is today (T8). */
  clamped: boolean;
}

/**
 * T8: for each BOQ row, the day it is needed on site: the earliest not-yet-started task that
 * needs it, `leadDays` working days before it starts, and never before `today`. A row only needed
 * by tasks that have started is left out.
 */
export function needByProposals(
  tasks: readonly NeedingTask[],
  leadDays: number,
  today: string,
  calendar: Calendar,
): NeedByProposal[] {
  const rows = new Map<
    string,
    { boqId: string; rowNo: number; needs: { code: string; at: string }[] }
  >();
  for (const task of tasks) {
    if (task.started) continue;
    const at = addWorkingDays(task.start, -leadDays, calendar);
    for (const need of task.needs) {
      const key = `${need.boqId}#${need.rowNo}`;
      const row = rows.get(key) ?? { boqId: need.boqId, rowNo: need.rowNo, needs: [] };
      row.needs.push({ code: task.code, at });
      rows.set(key, row);
    }
  }
  return [...rows.values()]
    .map((row) => {
      const earliest = row.needs.reduce((a, n) => (n.at < a ? n.at : a), row.needs[0]!.at);
      const clamped = earliest < today;
      return {
        boqId: row.boqId,
        rowNo: row.rowNo,
        needBy: clamped ? today : earliest,
        tasks: row.needs.map((n) => n.code),
        clamped,
      };
    })
    .sort((a, b) => a.boqId.localeCompare(b.boqId) || a.rowNo - b.rowNo);
}

export interface CrewTask {
  code: string;
  start: string;
  finish: string;
  done: boolean;
  crewSize: number | null;
}

export interface CrewDay {
  date: string;
  /** The tasks under way that day. */
  tasks: string[];
  /** The crew those tasks say they need: the sum of their sizes. */
  required: number;
  /** Tasks under way that day that name no crew size. */
  unsized: number;
}

/** Each working day from `from` to `to`: the tasks under way and the crew they need (§1 point 4). */
export function crewDemand(
  tasks: readonly CrewTask[],
  from: string,
  to: string,
  calendar: Calendar,
): CrewDay[] {
  const days: CrewDay[] = [];
  for (let date = from; date <= to; date = shiftDate(date, 1)) {
    if (!isWorkingDay(date, calendar)) continue;
    const under = tasks.filter((t) => !t.done && t.start <= date && date <= t.finish);
    days.push({
      date,
      tasks: under.map((t) => t.code),
      required: under.reduce((sum, t) => sum + (t.crewSize ?? 0), 0),
      unsized: under.filter((t) => t.crewSize === null).length,
    });
  }
  return days;
}
