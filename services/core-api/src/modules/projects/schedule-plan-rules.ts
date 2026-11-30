// What a saved plan must satisfy and what the site may record (docs/design/project-schedule.md T3,
// T5): every problem is found and listed, and nothing is saved on any of them. Pure.
import { isRealDate } from './schedule-calendar';
import { topoOrder, type PlanTask } from './schedule-cpm';

export const CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,19}$/;
export const NAME_MIN = 2;
export const NAME_MAX = 120;
export const NOTE_MAX = 300;
export const LAG_MAX = 60;
export const CREW_SIZE_MAX = 500;
export const NEEDS_PER_TASK = 50;
export const DURATION_CEILING = 1_000;
export const TASKS_CEILING = 2_000;
export const ROW_NO_MAX = 1_000;
/** The plan's finish may not be more than this many calendar days after its start. */
export const HORIZON_DAYS = 3_650;
/** Dates a plan may name: a sane window, so no date arithmetic runs off the calendar. */
export const DATE_FLOOR = '2000-01-01';
export const DATE_CEILING = '2100-12-31';

export interface NeedRef {
  boqId: string;
  rowNo: number;
}

/** A task as the owner saves it. */
export interface PlanInputTask extends PlanTask {
  name: string;
  milestoneId: string | null;
  crewSize: number | null;
  note: string | null;
  needs: readonly NeedRef[];
}

export interface PlanInput {
  startDate: string;
  tasks: readonly PlanInputTask[];
}

export interface PlanLimits {
  maxTasks: number;
  maxDurationDays: number;
}

const inWindow = (date: string): boolean =>
  isRealDate(date) && date >= DATE_FLOOR && date <= DATE_CEILING;

/**
 * The longest chain of durations and waits, in working days, found with whole numbers only: a
 * plan whose chain alone is longer than the horizon is refused before any date is counted.
 */
function longestChainDays(tasks: readonly PlanTask[]): number {
  const ordering = topoOrder(tasks);
  if ('cycle' in ordering) return 0;
  const byCode = new Map(tasks.map((t) => [t.code, t]));
  const finish = new Map<string, number>();
  let longest = 0;
  for (const code of ordering.order) {
    const task = byCode.get(code)!;
    const start = task.after.reduce(
      (latest, link) => Math.max(latest, (finish.get(link.code) ?? 0) + link.lagDays),
      0,
    );
    const end = start + task.durationDays;
    finish.set(code, end);
    longest = Math.max(longest, end);
  }
  return longest;
}

function taskProblems(task: PlanInputTask, limits: PlanLimits): string[] {
  const where = `Task ${task.code}`;
  const problems: string[] = [];
  const name = task.name.trim();
  if (name.length < NAME_MIN || name.length > NAME_MAX) {
    problems.push(`${where}: give a name of ${NAME_MIN} to ${NAME_MAX} characters.`);
  }
  if (
    !Number.isInteger(task.durationDays) ||
    task.durationDays < 1 ||
    task.durationDays > limits.maxDurationDays
  ) {
    problems.push(`${where}: the duration is 1 to ${limits.maxDurationDays} working days.`);
  }
  if (task.notBefore !== null && !inWindow(task.notBefore)) {
    problems.push(`${where}: give the not-before date as a calendar date from 2000 to 2100.`);
  }
  if (
    task.crewSize !== null &&
    (!Number.isInteger(task.crewSize) || task.crewSize < 0 || task.crewSize > CREW_SIZE_MAX)
  ) {
    problems.push(`${where}: the crew size is 0 to ${CREW_SIZE_MAX}.`);
  }
  if (task.note !== null && task.note.length > NOTE_MAX) {
    problems.push(`${where}: the note is at most ${NOTE_MAX} characters.`);
  }
  return problems;
}

function linkProblems(task: PlanInputTask, codes: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const link of task.after) {
    if (link.code === task.code) problems.push(`Task ${task.code} cannot wait for itself.`);
    else if (!codes.has(link.code)) {
      problems.push(`Task ${task.code} waits for ${link.code}, which is not in the plan.`);
    } else if (seen.has(link.code)) {
      problems.push(`Task ${task.code} names ${link.code} twice.`);
    }
    seen.add(link.code);
    if (!Number.isInteger(link.lagDays) || link.lagDays < 0 || link.lagDays > LAG_MAX) {
      problems.push(`Task ${task.code}: the wait after ${link.code} is 0 to ${LAG_MAX} days.`);
    }
  }
  return problems;
}

function needProblems(task: PlanInputTask): string[] {
  const problems: string[] = [];
  if (task.needs.length > NEEDS_PER_TASK) {
    problems.push(`Task ${task.code}: at most ${NEEDS_PER_TASK} materials rows.`);
  }
  const seen = new Set<string>();
  for (const need of task.needs) {
    const key = `${need.boqId}#${need.rowNo}`;
    if (seen.has(key)) problems.push(`Task ${task.code} names row ${need.rowNo} twice.`);
    seen.add(key);
    if (!Number.isInteger(need.rowNo) || need.rowNo < 1 || need.rowNo > ROW_NO_MAX) {
      problems.push(`Task ${task.code}: a BOQ row number is 1 to ${ROW_NO_MAX}.`);
    }
  }
  return problems;
}

/** T3: every reason this plan cannot be saved; empty when it can. */
export function planProblems(input: PlanInput, limits: PlanLimits): string[] {
  const problems: string[] = [];
  if (!inWindow(input.startDate)) problems.push('Give the start date as a calendar date.');
  if (input.tasks.length === 0) problems.push('A plan needs at least one task.');
  if (input.tasks.length > limits.maxTasks) {
    problems.push(`A plan holds at most ${limits.maxTasks} tasks.`);
  }
  const codes = new Set<string>();
  for (const task of input.tasks) {
    if (!CODE_PATTERN.test(task.code)) {
      problems.push(
        `Task code "${task.code}": use 1 to 20 letters, digits, dots, dashes or underscores.`,
      );
    }
    if (codes.has(task.code)) problems.push(`Task code ${task.code} is used twice.`);
    codes.add(task.code);
  }
  for (const task of input.tasks) {
    problems.push(
      ...taskProblems(task, limits),
      ...linkProblems(task, codes),
      ...needProblems(task),
    );
  }
  if (problems.length > 0) return problems;
  const ordering = topoOrder(input.tasks);
  if ('cycle' in ordering) {
    return [`These tasks wait for each other in a loop: ${ordering.cycle.join(', ')}.`];
  }
  return longestChainDays(input.tasks) > HORIZON_DAYS
    ? [`The plan runs past ${HORIZON_DAYS / 365} years; shorten it.`]
    : [];
}

/** What a progress record sets once its percent is read (T5). */
export interface ProgressInput {
  percentComplete: number;
  actualStart?: string | undefined;
  actualFinish?: string | undefined;
}

export interface Recorded {
  actualStart: string | null;
  actualFinish: string | null;
  percentComplete: number;
}

/**
 * T5: the site's record read against what is already kept and today (India's date). Nought clears
 * the dates; above nought needs a start (today when none is given or kept); 100 needs a finish
 * (today when none is given); nothing is dated after today. A problem is a sentence, not a throw.
 */
export function recordedProgress(
  input: ProgressInput,
  kept: { actualStart: string | null; actualFinish: string | null },
  today: string,
): Recorded | { problem: string } {
  const percent = input.percentComplete;
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
    return { problem: 'Percent complete is a whole number from 0 to 100.' };
  }
  if (percent === 0) {
    if (input.actualStart || input.actualFinish) {
      return { problem: 'A task at 0 percent has no start or finish date.' };
    }
    return { actualStart: null, actualFinish: null, percentComplete: 0 };
  }
  if (percent < 100 && input.actualFinish) {
    return { problem: 'A finish date goes with 100 percent.' };
  }
  const start = input.actualStart ?? kept.actualStart ?? today;
  const finish = percent === 100 ? (input.actualFinish ?? kept.actualFinish ?? today) : null;
  for (const date of [start, finish]) {
    if (date === null) continue;
    if (!isRealDate(date)) return { problem: 'Give dates as calendar dates.' };
    if (date > today) return { problem: 'A date cannot be after today.' };
  }
  if (finish !== null && finish < start)
    return { problem: 'A task cannot finish before it starts.' };
  return { actualStart: start, actualFinish: finish, percentComplete: percent };
}
