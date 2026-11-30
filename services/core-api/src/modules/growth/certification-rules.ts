// {Brand} Certified's pure rules (docs/design/certification.md): a course's shape as the CMS sends
// it, grading against the key (B1, B2), the attempt limit (B3), a badge's expiry and whether it
// counts now (B6, B7), and the state machines (§3). Pure, so tested without a database.
import { createHash } from 'node:crypto';
import { stateMachine } from '@platform/kernel';

export const ATTEMPT_STATUSES = ['started', 'passed', 'failed', 'expired'] as const;
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];
export const CHECK_STATUSES = ['requested', 'recorded', 'passed', 'failed'] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];
export const CHECK_RESULTS = ['pass', 'fail'] as const;
export type CheckResult = (typeof CHECK_RESULTS)[number];
export const BADGE_STATUSES = ['active', 'expired'] as const;
export type BadgeStatus = (typeof BADGE_STATUSES)[number];
export const COURSE_STATUSES = ['active', 'withdrawn'] as const;
export type CourseStatus = (typeof COURSE_STATUSES)[number];
/** A real job the practical check is made on (B4). */
export const JOB_KINDS = ['project', 'quick_job'] as const;
export type JobKind = (typeof JOB_KINDS)[number];

export const CERT_ATTEMPT = stateMachine<AttemptStatus>('certification_attempt', {
  started: ['passed', 'failed', 'expired'],
  passed: [],
  failed: [],
  expired: [],
});

/** B5: recorded by one Ops member, confirmed (or returned) by another. */
export const CERT_CHECK = stateMachine<CheckStatus>('certification_check', {
  requested: ['recorded'],
  recorded: ['passed', 'failed', 'requested'],
  passed: [],
  failed: [],
});

export const CERT_BADGE = stateMachine<BadgeStatus>('certification_badge', {
  active: ['expired'],
  expired: [],
});

/** A course's code: the CMS slug. */
export const COURSE_CODE = /^[a-z0-9](-?[a-z0-9]){2,60}$/;
export const MAX_LESSONS = 30;
export const MAX_QUESTIONS = 100;
export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 6;

export interface Lesson {
  title: string;
  body: string;
}

/** A test question with its key: `answer` is the right option's index, never sent out (B1). */
export interface KeyedQuestion {
  prompt: string;
  options: string[];
  answer: number;
}

/** A question as a vendor sees it: no key. */
export interface OpenQuestion {
  prompt: string;
  options: string[];
}

/** Why a course cannot be published as sent; null when it can. */
export function courseProblem(lessons: readonly Lesson[], questions: readonly KeyedQuestion[]) {
  if (lessons.length === 0) return 'A course needs at least one lesson.';
  if (questions.length === 0) return 'A course needs a test of at least one question.';
  for (const [i, q] of questions.entries()) {
    if (q.options.length < MIN_OPTIONS || q.options.length > MAX_OPTIONS) {
      return `Question ${i + 1} needs ${MIN_OPTIONS} to ${MAX_OPTIONS} options.`;
    }
    if (new Set(q.options.map((o) => o.trim().toLowerCase())).size !== q.options.length) {
      return `Question ${i + 1} has the same option twice.`;
    }
    if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer >= q.options.length) {
      return `Question ${i + 1} needs its right option marked.`;
    }
  }
  return null;
}

/** The content's digest: publishing the same lessons and test again makes no new version. */
export const courseDigest = (lessons: readonly Lesson[], questions: readonly KeyedQuestion[]) =>
  createHash('sha256').update(JSON.stringify({ lessons, questions })).digest('hex');

/** B1: the questions without their key. */
export const withoutKey = (questions: readonly KeyedQuestion[]): OpenQuestion[] =>
  questions.map(({ prompt, options }) => ({ prompt, options: [...options] }));

export interface Grade {
  correct: number;
  total: number;
  /** Whole basis points of the questions answered right, rounded down. */
  scoreBps: number;
  passed: boolean;
}

/**
 * B2: the answers against the key. An unanswered question (null) or an index outside its options
 * counts as wrong; the score rounds down, so a pass is never rounded into.
 */
export function grade(
  questions: readonly KeyedQuestion[],
  answers: readonly (number | null)[],
  passMarkBps: number,
): Grade {
  const total = questions.length;
  const correct = questions.filter((q, i) => answers[i] === q.answer).length;
  const scoreBps = total === 0 ? 0 : Math.floor((correct * 10_000) / total);
  return { correct, total, scoreBps, passed: total > 0 && scoreBps >= passMarkBps };
}

/**
 * B3: attempts left in the window, and when the next opens if none are. `startedAts` are the
 * business's attempts at the course, any status.
 */
export function attemptsLeft(
  startedAts: readonly Date[],
  now: Date,
  max: number,
  windowMs: number,
): { left: number; nextAt: Date | null } {
  const since = now.getTime() - windowMs;
  const inWindow = startedAts
    .map((d) => d.getTime())
    .filter((t) => t > since)
    .sort((a, b) => a - b);
  const left = Math.max(0, max - inWindow.length);
  if (left > 0) return { left, nextAt: null };
  // The oldest attempts drop out of the window one by one; the next opens when enough have.
  const opening = inWindow[inWindow.length - max];
  return { left, nextAt: new Date(opening! + windowMs) };
}

/**
 * B6: a badge's expiry, `months` after issue at the same instant of the day; a day the month
 * lacks (31 August + 6 months) falls back to that month's last day.
 */
export function badgeExpiry(issuedAt: Date, months: number): Date {
  const out = new Date(issuedAt);
  const day = out.getUTCDate();
  out.setUTCDate(1);
  out.setUTCMonth(out.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0)).getUTCDate();
  out.setUTCDate(Math.min(day, lastDay));
  return out;
}

/** B7: a badge counts while active and before its expiry; never at or after it. */
export const badgeCounts = (badge: { status: BadgeStatus; expiresAt: Date }, now: Date): boolean =>
  badge.status === 'active' && badge.expiresAt.getTime() > now.getTime();

/** B4: the job states a practical check may be made on. */
export const CHECKABLE_STATUSES = {
  project: ['contracted', 'completed'],
  quick_job: ['accepted', 'completed', 'approved', 'settling', 'released'],
} as const satisfies Record<JobKind, readonly string[]>;

/** B4: why a job cannot carry the check; null when it can. */
export function jobProblem(
  job: { orgId: string | null; trade: string | null; status: string } | undefined,
  kind: JobKind,
  orgId: string,
  courseTrade: string | null,
): string | null {
  if (!job || job.orgId !== orgId) return 'That job is not one of your business’s jobs.';
  if (!(CHECKABLE_STATUSES[kind] as readonly string[]).includes(job.status)) {
    return 'Choose a job that is under way or finished.';
  }
  if (courseTrade && job.trade !== courseTrade) return 'Choose a job of the course’s trade.';
  return null;
}

/** B4: whether a passed test is still good for asking for the check. */
export const passStillValid = (submittedAt: Date, now: Date, validMs: number) =>
  now.getTime() - submittedAt.getTime() < validMs;
