// {Brand} Certified (docs/design/certification.md, R3-09): courses as the CMS publishes them, a
// business's attempts at a course's test graded here against the key (B1, B2) within the attempt
// limit (B3), the Ops practical check on one of its real jobs by two people (B4, B5), and badges
// that count until the Clock passes their expiry (B6, B7). Every change is audited in its own
// transaction; badges issued and expired are published.
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, inArray, type SQL } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { ProjectStatus, QuickJobStatus } from '@platform/contracts/statuses';
import {
  attemptsLeft,
  CERT_ATTEMPT,
  CERT_CHECK,
  courseDigest,
  courseProblem,
  grade,
  jobProblem,
  passStillValid,
  withoutKey,
  type CheckResult,
  type CheckStatus,
  type JobKind,
  type KeyedQuestion,
  type Lesson,
} from './certification-rules';
import { certAudit, createBadges } from './certification-badges';
import {
  ATTEMPT_MINUTES,
  ATTEMPTS_MAX,
  ATTEMPTS_WINDOW_DAYS,
  BADGE_VALID_MONTHS,
  PASS_MARK,
  PASS_VALID_DAYS,
} from './certification-settings';
import {
  growthCertAttempts,
  growthCertChecks,
  growthCertCourses,
  growthCertCourseVersions,
  type CertAttempt,
  type CertCheck,
  type CertCourse,
} from './schema';

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

/** A job a practical check may be made on, as the vendor chooses it (B4). */
export interface CheckableJob {
  kind: JobKind;
  id: string;
  /** The service and city, in words. */
  label: string;
  status: ProjectStatus | QuickJobStatus;
}

export interface CertificationPorts {
  /** Projects: one job's vendor, trade and status; undefined when there is none. */
  job(
    kind: JobKind,
    id: string,
  ): Promise<{ orgId: string | null; trade: string | null; status: string } | undefined>;
  /** Projects: the business's jobs a check may be made on (B4), of `trade` when given. */
  checkableJobs(orgId: string, trade: string | null): Promise<CheckableJob[]>;
  /** Network: businesses' names, for Ops' queue. */
  names(orgIds: readonly string[]): Promise<Map<string, string>>;
}

export interface CertActor {
  type: 'user' | 'staff';
  id: string;
  requestId?: string | undefined;
}

export interface CourseInput {
  title: string;
  summary: string;
  trade: string | null;
  lessons: Lesson[];
  questions: KeyedQuestion[];
}

const refused = (code: string, status: number, message: string, details?: object) =>
  new AppError(code, status, message, details as Record<string, unknown> | undefined);
const notFound = (what: string) => refused('NOT_FOUND', 404, `No such ${what}.`);
const isUnique = (error: unknown) =>
  ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code === '23505';

export function createCertification(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ports: CertificationPorts;
}) {
  const { db, clock, settings, ports } = deps;
  const badges = createBadges({ db, clock, settings });
  const { countingBadge } = badges;

  const audit = certAudit(clock);

  const windowMs = () => settings.at(ATTEMPTS_WINDOW_DAYS, clock.now()) * DAY_MS;
  const passValidMs = () => settings.at(PASS_VALID_DAYS, clock.now()) * DAY_MS;

  async function courseRow(code: string, exec: Db | Tx = db) {
    const [row] = await exec
      .select()
      .from(growthCertCourses)
      .where(eq(growthCertCourses.code, code));
    return row;
  }

  async function versionOf(code: string, version: number, exec: Db | Tx = db) {
    const [row] = await exec
      .select()
      .from(growthCertCourseVersions)
      .where(
        and(
          eq(growthCertCourseVersions.courseCode, code),
          eq(growthCertCourseVersions.version, version),
        ),
      );
    if (!row) throw notFound('course version');
    return row;
  }

  /** An active course, for a vendor: a withdrawn or unknown one is not found. */
  async function activeCourse(code: string, exec: Db | Tx = db): Promise<CertCourse> {
    const row = await courseRow(code, exec);
    if (!row || row.status !== 'active') throw notFound('course');
    return row;
  }

  /** B3, B2: an open attempt past its time expires (audited), on the next start or submit. */
  async function expireDue(tx: Tx, rows: readonly CertAttempt[]) {
    const now = clock.now();
    for (const row of rows.filter((r) => r.status === 'started' && r.dueAt <= now)) {
      CERT_ATTEMPT.assert(row.status, 'expired');
      await tx
        .update(growthCertAttempts)
        .set({ status: 'expired' })
        .where(and(eq(growthCertAttempts.id, row.id), eq(growthCertAttempts.status, 'started')));
      await audit(
        tx,
        { type: 'system' },
        'growth.certification.attempt_expired',
        { type: 'certification_attempt', id: row.id },
        { dueAt: row.dueAt },
      );
    }
  }

  const attemptsAt = (orgId: string, code: string, exec: Db | Tx = db) =>
    exec
      .select()
      .from(growthCertAttempts)
      .where(and(eq(growthCertAttempts.orgId, orgId), eq(growthCertAttempts.courseCode, code)))
      .orderBy(desc(growthCertAttempts.startedAt))
      .limit(500);

  /** B4: the business's latest passed attempt at the course, while still good for its check. */
  const validPass = (attempts: readonly CertAttempt[]) =>
    attempts.find(
      (a) =>
        a.status === 'passed' &&
        a.submittedAt !== null &&
        passStillValid(a.submittedAt, clock.now(), passValidMs()),
    );

  async function checksAt(orgId: string, code: string, exec: Db | Tx = db) {
    return exec
      .select()
      .from(growthCertChecks)
      .where(and(eq(growthCertChecks.orgId, orgId), eq(growthCertChecks.courseCode, code)))
      .orderBy(desc(growthCertChecks.createdAt))
      .limit(50);
  }

  /** Where a business stands with one course: what Pro shows and what each step checks. */
  async function standing(orgId: string, course: CertCourse) {
    const [attempts, checks, badge] = await Promise.all([
      attemptsAt(orgId, course.code),
      checksAt(orgId, course.code),
      countingBadge(orgId, course.code),
    ]);
    const now = clock.now();
    const limit = attemptsLeft(
      attempts.map((a) => a.startedAt),
      now,
      settings.at(ATTEMPTS_MAX, now),
      windowMs(),
    );
    const open = attempts.find((a) => a.status === 'started' && a.dueAt > now) ?? null;
    const last = attempts.find((a) => a.status !== 'started' || a.dueAt <= now) ?? null;
    const pass = validPass(attempts) ?? null;
    const check = checks[0] ?? null;
    return {
      limit,
      open,
      last,
      pass,
      check,
      badge: badge ?? null,
      passValidUntil: pass?.submittedAt
        ? new Date(pass.submittedAt.getTime() + passValidMs())
        : null,
    };
  }

  /** The course's lessons and its questions without the key (B1). */
  async function content(course: CertCourse) {
    const version = await versionOf(course.code, course.version);
    return { lessons: version.lessons, questions: withoutKey(version.questions) };
  }

  async function lockAttempt(tx: Tx, orgId: string, id: string) {
    const [row] = await tx
      .select()
      .from(growthCertAttempts)
      .where(and(eq(growthCertAttempts.id, id), eq(growthCertAttempts.orgId, orgId)))
      .for('update');
    if (!row) throw notFound('attempt');
    return row;
  }

  async function lockCheck(tx: Tx, id: string, version: number) {
    const [row] = await tx
      .select()
      .from(growthCertChecks)
      .where(eq(growthCertChecks.id, id))
      .for('update');
    if (!row) throw notFound('practical check');
    if (row.version !== version) {
      throw refused('VERSION_CONFLICT', 409, 'Someone changed this check meanwhile; look again.');
    }
    return row;
  }

  async function moveCheck(
    tx: Tx,
    row: CertCheck,
    to: CheckStatus,
    patch: Partial<typeof growthCertChecks.$inferInsert>,
    actor: CertActor,
    action: string,
  ) {
    CERT_CHECK.assert(row.status, to);
    const [moved] = await tx
      .update(growthCertChecks)
      .set({ ...patch, status: to, version: row.version + 1, updatedAt: clock.now() })
      .where(eq(growthCertChecks.id, row.id))
      .returning();
    await audit(
      tx,
      actor,
      action,
      { type: 'certification_check', id: row.id },
      {
        from: row.status,
        to,
        result: moved!.result,
      },
    );
    return moved!;
  }

  /** B4 again at the confirmation: the course still offered, the job still the business's own. */
  async function stillQualifies(check: CertCheck) {
    const course = await courseRow(check.courseCode);
    if (!course || course.status !== 'active') {
      throw refused(
        'COURSE_WITHDRAWN',
        409,
        'The course was withdrawn after this check was asked for; no badge can be issued.',
      );
    }
    const problem = jobProblem(
      await ports.job(check.jobKind, check.jobId),
      check.jobKind,
      check.orgId,
      course.trade,
    );
    if (problem) throw refused('JOB_NOT_ELIGIBLE', 422, `The job no longer qualifies: ${problem}`);
  }

  /** Checks with their course and passed attempt, oldest first, and the business's name. */
  async function checkRows(where: SQL) {
    const rows = await db
      .select({ check: growthCertChecks, course: growthCertCourses, attempt: growthCertAttempts })
      .from(growthCertChecks)
      .innerJoin(growthCertCourses, eq(growthCertCourses.code, growthCertChecks.courseCode))
      .innerJoin(growthCertAttempts, eq(growthCertAttempts.id, growthCertChecks.attemptId))
      .where(where)
      .orderBy(asc(growthCertChecks.createdAt))
      .limit(200);
    const names = await ports.names([...new Set(rows.map((r) => r.check.orgId))]);
    return rows.map((r) => ({ ...r, orgName: names.get(r.check.orgId) ?? null }));
  }

  /** The rules a vendor is told, as in force now. */
  function rules() {
    const now = clock.now();
    return {
      passMarkBps: settings.at(PASS_MARK, now),
      attemptsMax: settings.at(ATTEMPTS_MAX, now),
      attemptsWindowDays: settings.at(ATTEMPTS_WINDOW_DAYS, now),
      attemptMinutes: settings.at(ATTEMPT_MINUTES, now),
      passValidDays: settings.at(PASS_VALID_DAYS, now),
      badgeValidMonths: settings.at(BADGE_VALID_MONTHS, now),
    };
  }

  return {
    rules,

    /**
     * The CMS's publish (§4): the course's content as a new version when it changed, the same
     * version when it did not. A withdrawn course comes back.
     */
    async publishCourse(code: string, input: CourseInput, actor: CertActor) {
      const problem = courseProblem(input.lessons, input.questions);
      if (problem) throw refused('COURSE_INVALID', 422, problem);
      const digest = courseDigest(input.lessons, input.questions);
      return db.transaction(async (tx) => {
        const now = clock.now();
        const [current] = await tx
          .select()
          .from(growthCertCourses)
          .where(eq(growthCertCourses.code, code))
          .for('update');
        const latest = current ? await versionOf(code, current.version, tx) : undefined;
        const version = !current
          ? 1
          : latest!.digest === digest
            ? current.version
            : current.version + 1;
        const fields = {
          title: input.title,
          summary: input.summary,
          trade: input.trade,
          status: 'active' as const,
          version,
          updatedBy: actor.id,
          updatedAt: now,
        };
        if (!current) {
          await tx.insert(growthCertCourses).values({ ...fields, code, createdAt: now });
        }
        if (!latest || latest.digest !== digest) {
          await tx.insert(growthCertCourseVersions).values({
            courseCode: code,
            version,
            lessons: input.lessons,
            questions: input.questions,
            digest,
            publishedBy: actor.id,
            publishedAt: now,
          });
        }
        const [row] = await tx
          .update(growthCertCourses)
          .set(fields)
          .where(eq(growthCertCourses.code, code))
          .returning();
        await audit(
          tx,
          actor,
          'growth.certification.course_published',
          {
            type: 'certification_course',
            id: code,
          },
          { version, questions: input.questions.length, lessons: input.lessons.length },
        );
        return row!;
      });
    },

    /** The CMS's unpublish: no new attempts; open attempts may finish; badges stand. */
    async withdrawCourse(code: string, actor: CertActor) {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(growthCertCourses)
          .set({ status: 'withdrawn', updatedBy: actor.id, updatedAt: clock.now() })
          .where(eq(growthCertCourses.code, code))
          .returning();
        if (!row) throw notFound('course');
        await audit(
          tx,
          actor,
          'growth.certification.course_withdrawn',
          {
            type: 'certification_course',
            id: code,
          },
          {},
        );
        return row;
      });
    },

    /** Pro's list: active courses with the business's standing in each, and the rules it is told. */
    async overview(orgId: string) {
      const courses = await db
        .select()
        .from(growthCertCourses)
        .where(eq(growthCertCourses.status, 'active'))
        .orderBy(asc(growthCertCourses.title))
        .limit(200);
      const rows = await Promise.all(
        courses.map(async (course) => {
          const [state, version] = await Promise.all([
            standing(orgId, course),
            versionOf(course.code, course.version),
          ]);
          return { course, standing: state, lessonCount: version.lessons.length };
        }),
      );
      return { courses: rows, rules: rules() };
    },

    /** One course for Pro: lessons, the standing, and the jobs a check may be made on. */
    async course(orgId: string, code: string) {
      const course = await activeCourse(code);
      const [{ lessons, questions }, state, jobs] = await Promise.all([
        content(course),
        standing(orgId, course),
        ports.checkableJobs(orgId, course.trade),
      ]);
      return { course, lessons, questionCount: questions.length, standing: state, jobs };
    },

    /**
     * B3: starts an attempt, or answers the open one. Refused while the business holds a badge
     * that counts, has a passed test still good for its check, or has used its attempts.
     */
    async start(orgId: string, code: string, actor: CertActor) {
      const course = await activeCourse(code);
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await db.transaction(async (tx) => {
            const rows = await attemptsAt(orgId, code, tx);
            await expireDue(tx, rows);
            const now = clock.now();
            const open = rows.find((r) => r.status === 'started' && r.dueAt > now);
            if (open) return open;
            if (await countingBadge(orgId, code, tx)) {
              throw refused('ALREADY_CERTIFIED', 409, 'Your business already holds this badge.');
            }
            if (validPass(rows)) {
              throw refused(
                'TEST_ALREADY_PASSED',
                409,
                'You passed this test; ask for the practical check on one of your jobs.',
              );
            }
            const limit = attemptsLeft(
              rows.map((r) => r.startedAt),
              now,
              settings.at(ATTEMPTS_MAX, now),
              windowMs(),
            );
            if (limit.left === 0) {
              throw refused('ATTEMPTS_EXHAUSTED', 429, 'No attempts left at this test for now.', {
                retryAt: limit.nextAt!.toISOString(),
              });
            }
            const version = await versionOf(code, course.version, tx);
            const [row] = await tx
              .insert(growthCertAttempts)
              .values({
                id: newId('cta'),
                orgId,
                userId: actor.id,
                courseCode: code,
                courseVersion: course.version,
                status: 'started',
                total: version.questions.length,
                passMarkBps: settings.at(PASS_MARK, now),
                startedAt: now,
                dueAt: new Date(now.getTime() + settings.at(ATTEMPT_MINUTES, now) * MINUTE_MS),
              })
              .returning();
            await audit(
              tx,
              actor,
              'growth.certification.attempt_started',
              {
                type: 'certification_attempt',
                id: row!.id,
              },
              { courseCode: code, courseVersion: course.version },
            );
            return row!;
          });
        } catch (error) {
          // Two starts at once: the other made the open attempt; answer it.
          if (!isUnique(error) || attempt >= 2) throw error;
        }
      }
    },

    /** An attempt of the business: its questions without the key while open (B1). */
    async attempt(orgId: string, id: string) {
      const [row] = await db
        .select()
        .from(growthCertAttempts)
        .where(and(eq(growthCertAttempts.id, id), eq(growthCertAttempts.orgId, orgId)));
      if (!row) throw notFound('attempt');
      const course = (await courseRow(row.courseCode))!;
      const open = row.status === 'started' && row.dueAt > clock.now();
      const questions = open
        ? withoutKey((await versionOf(row.courseCode, row.courseVersion)).questions)
        : [];
      return { attempt: row, course, open, questions };
    },

    /**
     * B2: grades the answers against the attempt's own version and pass mark. A late answer
     * expires the attempt instead. The result says the score only (B1).
     */
    async submit(orgId: string, id: string, answers: readonly (number | null)[], actor: CertActor) {
      const outcome = await db.transaction(async (tx) => {
        const row = await lockAttempt(tx, orgId, id);
        if (row.status !== 'started') CERT_ATTEMPT.assert(row.status, 'passed');
        if (row.dueAt <= clock.now()) {
          await expireDue(tx, [row]);
          return { late: true as const };
        }
        if (answers.length !== row.total) {
          throw refused('ANSWERS_INVALID', 422, `Answer each of the ${row.total} questions.`);
        }
        const version = await versionOf(row.courseCode, row.courseVersion, tx);
        const result = grade(version.questions, answers, row.passMarkBps);
        const to = result.passed ? 'passed' : 'failed';
        CERT_ATTEMPT.assert(row.status, to);
        const [done] = await tx
          .update(growthCertAttempts)
          .set({
            status: to,
            answers: [...answers],
            correct: result.correct,
            scoreBps: result.scoreBps,
            submittedAt: clock.now(),
          })
          .where(eq(growthCertAttempts.id, row.id))
          .returning();
        await audit(
          tx,
          actor,
          `growth.certification.attempt_${to}`,
          {
            type: 'certification_attempt',
            id: row.id,
          },
          { scoreBps: result.scoreBps, passMarkBps: row.passMarkBps },
        );
        return { late: false as const, attempt: done! };
      });
      if (outcome.late) {
        throw refused('ATTEMPT_EXPIRED', 409, 'The time for this attempt ran out.');
      }
      const course = (await courseRow(outcome.attempt.courseCode))!;
      return { attempt: outcome.attempt, standing: await standing(orgId, course) };
    },

    /** B4: the practical check on one of the business's real jobs, after a passed test. */
    async requestCheck(
      orgId: string,
      code: string,
      job: { kind: JobKind; id: string },
      actor: CertActor,
    ) {
      const course = await activeCourse(code);
      const problem = jobProblem(await ports.job(job.kind, job.id), job.kind, orgId, course.trade);
      if (problem) throw refused('JOB_NOT_ELIGIBLE', 422, problem);
      try {
        return await db.transaction(async (tx) => {
          if (await countingBadge(orgId, code, tx)) {
            throw refused('ALREADY_CERTIFIED', 409, 'Your business already holds this badge.');
          }
          const pass = validPass(await attemptsAt(orgId, code, tx));
          if (!pass) {
            throw refused('TEST_NOT_PASSED', 409, 'Pass the course’s test before the check.');
          }
          const now = clock.now();
          const [row] = await tx
            .insert(growthCertChecks)
            .values({
              id: newId('cck'),
              orgId,
              courseCode: code,
              attemptId: pass.id,
              jobKind: job.kind,
              jobId: job.id,
              status: 'requested',
              requestedBy: actor.id,
              version: 1,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          await audit(
            tx,
            actor,
            'growth.certification.check_requested',
            {
              type: 'certification_check',
              id: row!.id,
            },
            { courseCode: code, jobKind: job.kind, jobId: job.id },
          );
          return row!;
        });
      } catch (error) {
        if (!isUnique(error)) throw error;
        throw refused('CHECK_OPEN', 409, 'A practical check for this course is already open.');
      }
    },

    /** Ops' queue (§4): open checks oldest first, or those of one status, with what Ops need. */
    queue: (status?: CheckStatus) =>
      checkRows(
        status
          ? eq(growthCertChecks.status, status)
          : inArray(growthCertChecks.status, ['requested', 'recorded']),
      ),

    /** One check as Ops' queue shows it. */
    async checkView(id: string) {
      const [row] = await checkRows(eq(growthCertChecks.id, id));
      if (!row) throw notFound('practical check');
      return row;
    },

    /** B5, step one: an Ops member records the result and why. */
    async record(
      id: string,
      input: { result: CheckResult; note: string; version: number },
      actor: CertActor,
    ) {
      return db.transaction(async (tx) => {
        const row = await lockCheck(tx, id, input.version);
        return moveCheck(
          tx,
          row,
          'recorded',
          { result: input.result, note: input.note, recordedBy: actor.id, recordedAt: clock.now() },
          actor,
          'growth.certification.check_recorded',
        );
      });
    },

    /** B5, step two: a different Ops member confirms the recorded result; a pass issues the badge. */
    async confirm(id: string, version: number, actor: CertActor) {
      // A pass issues a badge only if the course is still offered and the job still qualifies
      // (B4): read before the transaction, as the job's facts come through a port.
      const [current] = await db.select().from(growthCertChecks).where(eq(growthCertChecks.id, id));
      if (current?.result === 'pass') await stillQualifies(current);
      return db.transaction(async (tx) => {
        const row = await lockCheck(tx, id, version);
        // The re-check above was of the row read then: one changed since (sent back and recorded
        // again) is not confirmed on it.
        if (row.version !== current?.version) {
          throw refused(
            'VERSION_CONFLICT',
            409,
            'Someone changed this check meanwhile; look again.',
          );
        }
        if (row.status !== 'recorded') CERT_CHECK.assert(row.status, 'passed');
        if (row.recordedBy === actor.id) {
          throw refused(
            'SECOND_PERSON_REQUIRED',
            403,
            'Someone other than who recorded the check confirms it.',
          );
        }
        const to = row.result === 'pass' ? 'passed' : 'failed';
        const moved = await moveCheck(
          tx,
          row,
          to,
          { decidedBy: actor.id, decidedAt: clock.now() },
          actor,
          `growth.certification.check_${to}`,
        );
        const badge = to === 'passed' ? await badges.issue(tx, moved, actor) : null;
        return { check: moved, badge };
      });
    },

    /** B5: the second Ops member sends the record back to be done again, saying why. */
    async returnCheck(id: string, note: string, version: number, actor: CertActor) {
      return db.transaction(async (tx) => {
        const row = await lockCheck(tx, id, version);
        if (row.status !== 'recorded') CERT_CHECK.assert(row.status, 'requested');
        if (row.recordedBy === actor.id) {
          throw refused(
            'SECOND_PERSON_REQUIRED',
            403,
            'Someone other than who recorded the check returns it.',
          );
        }
        return moveCheck(
          tx,
          row,
          'requested',
          { result: null, note, recordedBy: null, recordedAt: null },
          actor,
          'growth.certification.check_returned',
        );
      });
    },

    /** Profiles (B7): the business's badges counting now, oldest first. */
    badgesOf: badges.badgesOf,
    /** Matching (B7, B8). */
    certifiedFor: badges.certifiedFor,
    /** The sweep (§3). */
    expireBadges: badges.expireBadges,
  };
}

export type Certification = ReturnType<typeof createCertification>;
