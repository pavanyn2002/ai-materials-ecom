// {Brand} Certified's routes (docs/design/certification.md §4): the CMS publishing and withdrawing
// a course, a vendor business's courses, attempts and practical check, and Ops' check queue with
// its two steps. No answer includes the key (B1); starting and answering are rate-limited (B3).
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { PROJECT_STATUSES, QUICK_JOB_STATUSES } from '@platform/contracts/statuses';
import type { CertActor, Certification } from './certification';
import {
  ATTEMPT_STATUSES,
  CHECK_RESULTS,
  CHECK_STATUSES,
  COURSE_CODE,
  JOB_KINDS,
  MAX_LESSONS,
  MAX_OPTIONS,
  MAX_QUESTIONS,
  MIN_OPTIONS,
} from './certification-rules';
import type { CertAttempt, CertBadge, CertCheck, CertCourse } from './schema';

const ORG_READ = { auth: { permission: 'org:network:read', orgScoped: true } } as const;
const ORG_MANAGE = { auth: { permission: 'org:network:manage', orgScoped: true } } as const;
/** B3: attempts are limited per course in Growth; this keeps a script from hammering them. */
const ATTEMPT_LIMIT = { max: 30, timeWindow: '1 minute' } as const;
const PUBLISH = { auth: { permission: 'content:publish', kinds: ['staff'] } } as const;
const STAFF_READ = { auth: { permission: 'growth:read', kinds: ['staff'] } } as const;
/** A practical check's job is a project or a quick job: its status is a state of that machine. */
const JOB_STATES = [...new Set([...PROJECT_STATUSES, ...QUICK_JOB_STATUSES])];
const STAFF_CHECK = {
  auth: { permission: 'growth:certification:check', kinds: ['staff'] },
} as const;
const tags = ['growth'];

const Id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_[0-9A-HJKMNP-TV-Z]{26}$`));
const OrgParams = z.object({ orgId: Id('org') });
const Code = z.string().regex(COURSE_CODE, 'a course code');
const When = z.iso.datetime();
const iso = (d: Date | null) => d?.toISOString() ?? null;

const CourseBody = z.object({
  title: z.string().trim().min(1).max(120),
  summary: z.string().trim().max(500).default(''),
  trade: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,39}$/)
    .nullable(),
  lessons: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(120),
        body: z.string().trim().min(1).max(20_000),
      }),
    )
    .min(1)
    .max(MAX_LESSONS),
  questions: z
    .array(
      z.object({
        prompt: z.string().trim().min(1).max(500),
        options: z.array(z.string().trim().min(1).max(200)).min(MIN_OPTIONS).max(MAX_OPTIONS),
        /** The right option's index (B1): kept by Growth, never answered back. */
        answer: z
          .number()
          .int()
          .min(0)
          .max(MAX_OPTIONS - 1),
      }),
    )
    .min(1)
    .max(MAX_QUESTIONS),
});

const CourseDto = z.object({
  code: z.string(),
  title: z.string(),
  summary: z.string(),
  trade: z.string().nullable(),
  version: z.number().int(),
});
const OpsCourseDto = CourseDto.extend({ status: z.enum(['active', 'withdrawn']) });

const BadgeDto = z.object({
  id: z.string(),
  courseCode: z.string(),
  title: z.string(),
  trade: z.string().nullable(),
  issuedAt: When,
  expiresAt: When,
});

const StandingDto = z.object({
  /** Where the business is: take the test, ask for the check, wait for it, or certified. */
  stage: z.enum(['test', 'check_needed', 'check_open', 'certified']),
  attemptsLeft: z.number().int(),
  /** When an attempt opens again, once none are left. */
  nextAttemptAt: When.nullable(),
  openAttempt: z.object({ id: z.string(), dueAt: When }).nullable(),
  lastAttempt: z
    .object({
      id: z.string(),
      status: z.enum(ATTEMPT_STATUSES),
      scoreBps: z.number().int().nullable(),
      submittedAt: When.nullable(),
    })
    .nullable(),
  /** A passed test still good for the practical check (B4). */
  passedTest: z
    .object({ attemptId: z.string(), scoreBps: z.number().int(), validUntil: When })
    .nullable(),
  /** The latest practical check; its outcome once decided, never Ops' note. */
  check: z
    .object({
      id: z.string(),
      status: z.enum(CHECK_STATUSES),
      jobKind: z.enum(JOB_KINDS),
      jobId: z.string(),
      createdAt: When,
    })
    .nullable(),
  /** The badge counting now (B7). */
  badge: BadgeDto.nullable(),
});

const RulesDto = z.object({
  passMarkBps: z.number().int(),
  attemptsMax: z.number().int(),
  attemptsWindowDays: z.number().int(),
  attemptMinutes: z.number().int(),
  passValidDays: z.number().int(),
  badgeValidMonths: z.number().int(),
});

const AttemptDto = z.object({
  id: z.string(),
  courseCode: z.string(),
  courseTitle: z.string(),
  status: z.enum(ATTEMPT_STATUSES),
  total: z.number().int(),
  correct: z.number().int().nullable(),
  scoreBps: z.number().int().nullable(),
  passMarkBps: z.number().int(),
  startedAt: When,
  dueAt: When,
  submittedAt: When.nullable(),
  /** While the attempt is open: the questions and their options, never the key (B1). */
  questions: z.array(z.object({ prompt: z.string(), options: z.array(z.string()) })),
});

const OpsCheckDto = z.object({
  id: z.string(),
  status: z.enum(CHECK_STATUSES),
  orgId: z.string(),
  orgName: z.string().nullable(),
  courseCode: z.string(),
  courseTitle: z.string(),
  trade: z.string().nullable(),
  jobKind: z.enum(JOB_KINDS),
  jobId: z.string(),
  /** The test's score and the mark it needed. */
  scoreBps: z.number().int().nullable(),
  passMarkBps: z.number().int(),
  result: z.enum(CHECK_RESULTS).nullable(),
  note: z.string().nullable(),
  requestedBy: z.string(),
  recordedBy: z.string().nullable(),
  recordedAt: When.nullable(),
  decidedBy: z.string().nullable(),
  decidedAt: When.nullable(),
  version: z.number().int(),
  createdAt: When,
});

const courseOut = (c: CertCourse): z.infer<typeof CourseDto> => ({
  code: c.code,
  title: c.title,
  summary: c.summary,
  trade: c.trade,
  version: c.version,
});

export const badgeOut = (b: CertBadge): z.infer<typeof BadgeDto> => ({
  id: b.id,
  courseCode: b.courseCode,
  title: b.title,
  trade: b.trade,
  issuedAt: b.issuedAt.toISOString(),
  expiresAt: b.expiresAt.toISOString(),
});

type Standing = Awaited<ReturnType<Certification['overview']>>['courses'][number]['standing'];

function standingOut(s: Standing): z.infer<typeof StandingDto> {
  const openCheck = s.check && (s.check.status === 'requested' || s.check.status === 'recorded');
  return {
    stage: s.badge ? 'certified' : openCheck ? 'check_open' : s.pass ? 'check_needed' : 'test',
    attemptsLeft: s.limit.left,
    nextAttemptAt: iso(s.limit.nextAt),
    openAttempt: s.open ? { id: s.open.id, dueAt: s.open.dueAt.toISOString() } : null,
    lastAttempt: s.last
      ? {
          id: s.last.id,
          // An open attempt past its time reads as expired before the next step marks it.
          status: s.last.status === 'started' ? 'expired' : s.last.status,
          scoreBps: s.last.scoreBps,
          submittedAt: iso(s.last.submittedAt),
        }
      : null,
    passedTest:
      s.pass && s.passValidUntil
        ? {
            attemptId: s.pass.id,
            scoreBps: s.pass.scoreBps ?? 0,
            validUntil: s.passValidUntil.toISOString(),
          }
        : null,
    check: s.check
      ? {
          id: s.check.id,
          // Recorded but not yet confirmed: still waiting, as far as the vendor knows.
          status: s.check.status === 'recorded' ? 'requested' : s.check.status,
          jobKind: s.check.jobKind,
          jobId: s.check.jobId,
          createdAt: s.check.createdAt.toISOString(),
        }
      : null,
    badge: s.badge ? badgeOut(s.badge) : null,
  };
}

/** An attempt; `open` is false once its time ran out, which then reads as expired. */
const attemptOut = (
  a: CertAttempt,
  courseTitle: string,
  open: boolean,
  questions: { prompt: string; options: string[] }[],
): z.infer<typeof AttemptDto> => ({
  id: a.id,
  courseCode: a.courseCode,
  courseTitle,
  status: a.status === 'started' && !open ? 'expired' : a.status,
  total: a.total,
  correct: a.correct,
  scoreBps: a.scoreBps,
  passMarkBps: a.passMarkBps,
  startedAt: a.startedAt.toISOString(),
  dueAt: a.dueAt.toISOString(),
  submittedAt: iso(a.submittedAt),
  questions,
});

const checkOut = (r: {
  check: CertCheck;
  course: CertCourse;
  attempt: CertAttempt;
  orgName: string | null;
}): z.infer<typeof OpsCheckDto> => ({
  id: r.check.id,
  status: r.check.status,
  orgId: r.check.orgId,
  orgName: r.orgName,
  courseCode: r.course.code,
  courseTitle: r.course.title,
  trade: r.course.trade,
  jobKind: r.check.jobKind,
  jobId: r.check.jobId,
  scoreBps: r.attempt.scoreBps,
  passMarkBps: r.attempt.passMarkBps,
  result: r.check.result,
  note: r.check.note,
  requestedBy: r.check.requestedBy,
  recordedBy: r.check.recordedBy,
  recordedAt: iso(r.check.recordedAt),
  decidedBy: r.check.decidedBy,
  decidedAt: iso(r.check.decidedAt),
  version: r.check.version,
  createdAt: r.check.createdAt.toISOString(),
});

function actorOf(request: FastifyRequest): CertActor {
  const principal = requirePrincipal(request);
  if (principal.kind === 'service') throw new AppError('FORBIDDEN', 403, 'Not for services.');
  return { type: principal.kind, id: principal.userId, requestId: request.id };
}

export function registerCertificationRoutes(app: ZodApp, certification: Certification): void {
  app.put(
    '/admin/growth/certification/courses/:code',
    {
      config: PUBLISH,
      schema: {
        operationId: 'publishCertificationCourse',
        tags,
        params: z.object({ code: Code }),
        body: CourseBody,
        response: { 200: OpsCourseDto },
      },
    },
    async (request) => {
      const row = await certification.publishCourse(
        request.params.code,
        request.body,
        actorOf(request),
      );
      return { ...courseOut(row), status: row.status };
    },
  );

  app.post(
    '/admin/growth/certification/courses/:code/withdraw',
    {
      config: PUBLISH,
      schema: {
        operationId: 'withdrawCertificationCourse',
        tags,
        params: z.object({ code: Code }),
        response: { 200: OpsCourseDto },
      },
    },
    async (request) => {
      const row = await certification.withdrawCourse(request.params.code, actorOf(request));
      return { ...courseOut(row), status: row.status };
    },
  );

  app.get(
    '/admin/growth/certification/checks',
    {
      config: STAFF_READ,
      schema: {
        operationId: 'listCertificationChecks',
        tags,
        querystring: z.object({ status: z.enum(CHECK_STATUSES).optional() }),
        response: { 200: z.object({ checks: z.array(OpsCheckDto) }) },
      },
    },
    async (request) => ({
      checks: (await certification.queue(request.query.status)).map(checkOut),
    }),
  );

  app.post(
    '/admin/growth/certification/checks/:id/record',
    {
      config: STAFF_CHECK,
      schema: {
        operationId: 'recordCertificationCheck',
        tags,
        params: z.object({ id: Id('cck') }),
        body: z.object({
          result: z.enum(CHECK_RESULTS),
          note: z.string().trim().min(10).max(1000),
          version: z.number().int().min(1),
        }),
        response: { 200: OpsCheckDto },
      },
    },
    async (request) => {
      const check = await certification.record(request.params.id, request.body, actorOf(request));
      return checkOut(await certification.checkView(check.id));
    },
  );

  app.post(
    '/admin/growth/certification/checks/:id/confirm',
    {
      config: STAFF_CHECK,
      schema: {
        operationId: 'confirmCertificationCheck',
        tags,
        params: z.object({ id: Id('cck') }),
        body: z.object({ version: z.number().int().min(1) }),
        response: { 200: z.object({ check: OpsCheckDto, badge: BadgeDto.nullable() }) },
      },
    },
    async (request) => {
      const done = await certification.confirm(
        request.params.id,
        request.body.version,
        actorOf(request),
      );
      return {
        check: checkOut(await certification.checkView(done.check.id)),
        badge: done.badge ? badgeOut(done.badge) : null,
      };
    },
  );

  app.post(
    '/admin/growth/certification/checks/:id/return',
    {
      config: STAFF_CHECK,
      schema: {
        operationId: 'returnCertificationCheck',
        tags,
        params: z.object({ id: Id('cck') }),
        body: z.object({
          note: z.string().trim().min(10).max(1000),
          version: z.number().int().min(1),
        }),
        response: { 200: OpsCheckDto },
      },
    },
    async (request) => {
      const check = await certification.returnCheck(
        request.params.id,
        request.body.note,
        request.body.version,
        actorOf(request),
      );
      return checkOut(await certification.checkView(check.id));
    },
  );

  app.get(
    '/v1/orgs/:orgId/certification',
    {
      config: ORG_READ,
      schema: {
        operationId: 'certificationOverview',
        tags,
        params: OrgParams,
        response: {
          200: z.object({
            courses: z.array(
              CourseDto.extend({ lessonCount: z.number().int(), standing: StandingDto }),
            ),
            rules: RulesDto,
          }),
        },
      },
    },
    async (request) => {
      const view = await certification.overview(request.params.orgId);
      return {
        courses: view.courses.map(({ course, standing, lessonCount }) => ({
          ...courseOut(course),
          lessonCount,
          standing: standingOut(standing),
        })),
        rules: view.rules,
      };
    },
  );

  app.get(
    '/v1/orgs/:orgId/certification/courses/:code',
    {
      config: ORG_READ,
      schema: {
        operationId: 'certificationCourse',
        tags,
        params: OrgParams.extend({ code: Code }),
        response: {
          200: CourseDto.extend({
            lessons: z.array(z.object({ title: z.string(), body: z.string() })),
            questionCount: z.number().int(),
            standing: StandingDto,
            rules: RulesDto,
            /** The business's jobs a practical check may be made on (B4). */
            jobs: z.array(
              z.object({
                kind: z.enum(JOB_KINDS),
                id: z.string(),
                label: z.string(),
                /** A state of the job's machine: the project's or the quick job's. */
                status: z.enum(JOB_STATES),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const view = await certification.course(request.params.orgId, request.params.code);
      return {
        ...courseOut(view.course),
        lessons: view.lessons,
        questionCount: view.questionCount,
        standing: standingOut(view.standing),
        rules: certification.rules(),
        jobs: view.jobs,
      };
    },
  );

  app.post(
    '/v1/orgs/:orgId/certification/courses/:code/attempts',
    {
      config: { ...ORG_MANAGE, rateLimit: ATTEMPT_LIMIT },
      schema: {
        operationId: 'startCertificationAttempt',
        tags,
        params: OrgParams.extend({ code: Code }),
        response: { 200: AttemptDto },
      },
    },
    async (request) => {
      const row = await certification.start(
        request.params.orgId,
        request.params.code,
        actorOf(request),
      );
      const view = await certification.attempt(request.params.orgId, row.id);
      return attemptOut(view.attempt, view.course.title, view.open, view.questions);
    },
  );

  app.get(
    '/v1/orgs/:orgId/certification/attempts/:attemptId',
    {
      config: ORG_MANAGE,
      schema: {
        operationId: 'certificationAttempt',
        tags,
        params: OrgParams.extend({ attemptId: Id('cta') }),
        response: { 200: AttemptDto },
      },
    },
    async (request) => {
      const view = await certification.attempt(request.params.orgId, request.params.attemptId);
      return attemptOut(view.attempt, view.course.title, view.open, view.questions);
    },
  );

  app.post(
    '/v1/orgs/:orgId/certification/attempts/:attemptId/submit',
    {
      config: { ...ORG_MANAGE, rateLimit: ATTEMPT_LIMIT },
      schema: {
        operationId: 'submitCertificationAttempt',
        tags,
        params: OrgParams.extend({ attemptId: Id('cta') }),
        body: z.object({
          /** The chosen option's index per question, in order; null leaves it blank. */
          answers: z
            .array(
              z
                .number()
                .int()
                .min(0)
                .max(MAX_OPTIONS - 1)
                .nullable(),
            )
            .min(1)
            .max(MAX_QUESTIONS),
        }),
        response: { 200: z.object({ attempt: AttemptDto, standing: StandingDto }) },
      },
    },
    async (request) => {
      const done = await certification.submit(
        request.params.orgId,
        request.params.attemptId,
        request.body.answers,
        actorOf(request),
      );
      const view = await certification.attempt(request.params.orgId, done.attempt.id);
      return {
        attempt: attemptOut(done.attempt, view.course.title, false, []),
        standing: standingOut(done.standing),
      };
    },
  );

  app.post(
    '/v1/orgs/:orgId/certification/courses/:code/check',
    {
      config: ORG_MANAGE,
      schema: {
        operationId: 'requestCertificationCheck',
        tags,
        params: OrgParams.extend({ code: Code }),
        body: z.object({
          jobKind: z.enum(JOB_KINDS),
          jobId: z.string().regex(/^(prj|qjb)_[0-9A-HJKMNP-TV-Z]{26}$/),
        }),
        response: {
          201: z.object({
            id: z.string(),
            status: z.enum(CHECK_STATUSES),
            jobKind: z.enum(JOB_KINDS),
            jobId: z.string(),
            createdAt: When,
          }),
        },
      },
    },
    async (request, reply) => {
      const row = await certification.requestCheck(
        request.params.orgId,
        request.params.code,
        { kind: request.body.jobKind, id: request.body.jobId },
        actorOf(request),
      );
      return reply.code(201).send({
        id: row.id,
        status: row.status,
        jobKind: row.jobKind,
        jobId: row.jobId,
        createdAt: row.createdAt.toISOString(),
      });
    },
  );
}
