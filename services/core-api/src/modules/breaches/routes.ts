// Breach register routes (docs/design/dpdp-loose-ends.md §4): Ops' register, a breach's record
// and the steps on it. Staff only: reading needs privacy:breaches:read (Support, Finance, Ops,
// admins), every write privacy:breaches:manage (Ops and admins).
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import {
  BREACH_STATUSES,
  CLOCK_STATES,
  clocksOf,
  DATA_CATEGORIES,
  MAX_AFFECTED,
  MAX_CHANNEL,
  MAX_NOTE,
  MAX_NOTICE_BODY,
  MAX_REFERENCE,
  MAX_SUMMARY,
  MAX_TITLE,
  MIN_NOTICE_BODY,
  nextDue,
  NOTICE_KINDS,
  NOTICE_OUTCOMES,
  PRINCIPAL_KINDS,
  STEP_KINDS,
} from './rules';
import type { DataBreach, DataBreachNotice } from './schema';
import type { Breaches } from './service';

const READ = { auth: { permission: 'privacy:breaches:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'privacy:breaches:manage', kinds: ['staff'] } } as const;
const tags = ['breaches'];

const Params = z.object({ id: z.string().regex(/^pdb_[0-9A-HJKMNP-TV-Z]{26}$/) });
const When = z.iso.datetime();
const iso = (d: Date | null) => d?.toISOString() ?? null;
const Line = (max: number) =>
  z
    .string()
    .trim()
    .min(2)
    .max(max)
    .regex(/^[^\r\n]*$/, 'one line');
const Text = (min: number, max: number) => z.string().trim().min(min).max(max);
const Categories = z.array(z.enum(DATA_CATEGORIES)).min(1).max(DATA_CATEGORIES.length);
const Kinds = z.array(z.enum(PRINCIPAL_KINDS)).min(1).max(PRINCIPAL_KINDS.length);
const Count = z.number().int().min(0).max(MAX_AFFECTED);

const ClockDto = z.object({
  kind: z.enum(NOTICE_KINDS),
  dueAt: When,
  state: z
    .enum(CLOCK_STATES)
    .describe(
      'due: waiting; overdue: waiting past its deadline; sent or sent_late: recorded as given; not_owed: counsel decided it is not owed',
    ),
});

const BreachDto = z.object({
  id: z.string(),
  title: z.string(),
  awareAt: When,
  startedAt: When.nullable(),
  containedAt: When.nullable(),
  categories: z.array(z.enum(DATA_CATEGORIES)),
  principalKinds: z.array(z.enum(PRINCIPAL_KINDS)),
  affectedCount: z.number().int().nullable(),
  status: z.enum(BREACH_STATUSES).describe('open: clocks running or steps to take; closed'),
  clocks: z.array(ClockDto),
  /** A clock waiting past its deadline now. */
  overdue: z.boolean(),
  nextDueAt: When.nullable(),
  reportExtendedTo: When.nullable(),
  closedAt: When.nullable(),
  createdAt: When,
});

const NoticeDto = z.object({
  id: z.string(),
  kind: z.enum(NOTICE_KINDS),
  outcome: z.enum(NOTICE_OUTCOMES).describe('sent: given, with its text; not_owed: decided so'),
  sentAt: When,
  channel: z.string().nullable(),
  reference: z.string().nullable(),
  recipients: z.number().int().nullable(),
  body: z.string(),
  recordedBy: z.string(),
  createdAt: When,
});

const DetailDto = z.object({
  breach: BreachDto.extend({
    summary: z.string(),
    extensionReference: z.string().nullable(),
    closedBy: z.string().nullable(),
    closeNote: z.string().nullable(),
    createdBy: z.string(),
  }),
  steps: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(STEP_KINDS),
      takenAt: When,
      note: z.string(),
      recordedBy: z.string(),
    }),
  ),
  notices: z.array(NoticeDto),
  trail: z.array(
    z.object({
      action: z.string(),
      actorType: z.string(),
      actorId: z.string().nullable(),
      after: z.unknown(),
      createdAt: When,
    }),
  ),
});

const RegisterDto = z.object({ breaches: z.array(BreachDto) });

const breachOut = (
  b: DataBreach,
  notices: readonly DataBreachNotice[],
  now: Date,
): z.infer<typeof BreachDto> => {
  const clocks = clocksOf(b, notices, now);
  return {
    id: b.id,
    title: b.title,
    awareAt: b.awareAt.toISOString(),
    startedAt: iso(b.startedAt),
    containedAt: iso(b.containedAt),
    categories: b.categories,
    principalKinds: b.principalKinds,
    affectedCount: b.affectedCount,
    status: b.status,
    clocks: clocks.map((c) => ({ ...c, dueAt: c.dueAt.toISOString() })),
    overdue: clocks.some((c) => c.state === 'overdue'),
    nextDueAt: iso(nextDue(b, notices, now)),
    reportExtendedTo: iso(b.reportExtendedTo),
    closedAt: iso(b.closedAt),
    createdAt: b.createdAt.toISOString(),
  };
};

const staffOf = (request: FastifyRequest) => {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'staff') throw new AppError('FORBIDDEN', 403, 'For staff.');
  return { id: principal.userId, requestId: request.id };
};

const date = (value: string | null | undefined) =>
  value === undefined ? undefined : value === null ? null : new Date(value);

export function registerBreachRoutes(app: ZodApp, breaches: Breaches, now: () => Date): void {
  const detailOut = ({
    breach,
    steps,
    notices,
    trail,
  }: Awaited<ReturnType<Breaches['detail']>>) => ({
    breach: {
      ...breachOut(breach, notices, now()),
      summary: breach.summary,
      extensionReference: breach.extensionReference,
      closedBy: breach.closedBy,
      closeNote: breach.closeNote,
      createdBy: breach.createdBy,
    },
    steps: steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      takenAt: s.takenAt.toISOString(),
      note: s.note,
      recordedBy: s.recordedBy,
    })),
    notices: notices.map((n) => ({
      id: n.id,
      kind: n.kind,
      outcome: n.outcome,
      sentAt: n.sentAt.toISOString(),
      channel: n.channel,
      reference: n.reference,
      recipients: n.recipients,
      body: n.body,
      recordedBy: n.recordedBy,
      createdAt: n.createdAt.toISOString(),
    })),
    trail: trail.map((t) => ({
      ...t,
      after: t.after ?? null,
      createdAt: t.createdAt.toISOString(),
    })),
  });

  app.get(
    '/admin/breaches',
    {
      config: READ,
      schema: {
        operationId: 'breachRegister',
        tags,
        querystring: z.object({ view: z.enum(BREACH_STATUSES).default('open') }),
        response: { 200: RegisterDto },
      },
    },
    async (request) => {
      const at = now();
      return {
        breaches: (await breaches.list(request.query.view)).map(({ breach, notices }) =>
          breachOut(breach, notices, at),
        ),
      };
    },
  );

  app.post(
    '/admin/breaches',
    {
      config: MANAGE,
      schema: {
        operationId: 'recordBreach',
        tags,
        body: z.object({
          title: Line(MAX_TITLE),
          /** What happened and how it was found: kinds and counts of people, never their names. */
          summary: Text(10, MAX_SUMMARY),
          /** When the platform became aware: every clock runs from here. */
          awareAt: When,
          startedAt: When.optional(),
          containedAt: When.optional(),
          categories: Categories,
          principalKinds: Kinds,
          affectedCount: Count.optional(),
        }),
        response: { 201: DetailDto },
      },
    },
    async (request, reply) => {
      const b = request.body;
      const created = await breaches.create(
        {
          title: b.title,
          summary: b.summary,
          awareAt: new Date(b.awareAt),
          startedAt: date(b.startedAt),
          containedAt: date(b.containedAt),
          categories: b.categories,
          principalKinds: b.principalKinds,
          affectedCount: b.affectedCount,
        },
        staffOf(request),
      );
      return reply.code(201).send(detailOut(created));
    },
  );

  app.get(
    '/admin/breaches/:id',
    {
      config: READ,
      schema: { operationId: 'breach', tags, params: Params, response: { 200: DetailDto } },
    },
    async (request) => detailOut(await breaches.detail(request.params.id)),
  );

  app.post(
    '/admin/breaches/:id/facts',
    {
      config: MANAGE,
      schema: {
        operationId: 'updateBreachFacts',
        tags,
        params: Params,
        body: z
          .object({
            title: Line(MAX_TITLE),
            summary: Text(10, MAX_SUMMARY),
            /** Null clears a time recorded in error. */
            startedAt: When.nullable(),
            containedAt: When.nullable(),
            categories: Categories,
            principalKinds: Kinds,
            affectedCount: Count.nullable(),
          })
          .partial()
          .refine((b) => Object.keys(b).length > 0, { message: 'change something' }),
        response: { 200: DetailDto },
      },
    },
    async (request) => {
      const b = request.body;
      return detailOut(
        await breaches.updateFacts(
          request.params.id,
          {
            ...(b.title === undefined ? {} : { title: b.title }),
            ...(b.summary === undefined ? {} : { summary: b.summary }),
            ...(b.startedAt === undefined ? {} : { startedAt: date(b.startedAt) }),
            ...(b.containedAt === undefined ? {} : { containedAt: date(b.containedAt) }),
            ...(b.categories === undefined ? {} : { categories: b.categories }),
            ...(b.principalKinds === undefined ? {} : { principalKinds: b.principalKinds }),
            ...(b.affectedCount === undefined ? {} : { affectedCount: b.affectedCount }),
          },
          staffOf(request),
        ),
      );
    },
  );

  app.post(
    '/admin/breaches/:id/steps',
    {
      config: MANAGE,
      schema: {
        operationId: 'addBreachStep',
        tags,
        params: Params,
        body: z.object({
          kind: z.enum(STEP_KINDS),
          takenAt: When,
          note: Text(3, MAX_NOTE),
        }),
        response: { 200: DetailDto },
      },
    },
    async (request) =>
      detailOut(
        await breaches.addStep(
          request.params.id,
          { ...request.body, takenAt: new Date(request.body.takenAt) },
          staffOf(request),
        ),
      ),
  );

  app.post(
    '/admin/breaches/:id/notices',
    {
      config: MANAGE,
      schema: {
        operationId: 'recordBreachNotice',
        tags,
        params: Params,
        body: z.object({
          kind: z.enum(NOTICE_KINDS),
          outcome: z.enum(NOTICE_OUTCOMES),
          /** When it was sent, or decided not owed. */
          sentAt: When,
          /** How it went (the Board's channel, email and in-app); needed when sent. */
          channel: Line(MAX_CHANNEL).optional(),
          reference: Line(MAX_REFERENCE).optional(),
          /** People told (the data principals' notice). */
          recipients: Count.optional(),
          /** The text as sent; when not owed, counsel's reason. */
          body: Text(MIN_NOTICE_BODY, MAX_NOTICE_BODY),
        }),
        response: { 200: DetailDto },
      },
    },
    async (request) =>
      detailOut(
        await breaches.recordNotice(
          request.params.id,
          { ...request.body, sentAt: new Date(request.body.sentAt) },
          staffOf(request),
        ),
      ),
  );

  app.post(
    '/admin/breaches/:id/extension',
    {
      config: MANAGE,
      schema: {
        operationId: 'extendBreachReport',
        tags,
        params: Params,
        body: z.object({ until: When, reference: Line(MAX_REFERENCE) }),
        response: { 200: DetailDto },
      },
    },
    async (request) =>
      detailOut(
        await breaches.extendReport(
          request.params.id,
          { until: new Date(request.body.until), reference: request.body.reference },
          staffOf(request),
        ),
      ),
  );

  app.post(
    '/admin/breaches/:id/close',
    {
      config: MANAGE,
      schema: {
        operationId: 'closeBreach',
        tags,
        params: Params,
        body: z.object({ note: Text(3, MAX_NOTE) }),
        response: { 200: DetailDto },
      },
    },
    async (request) =>
      detailOut(await breaches.close(request.params.id, request.body.note, staffOf(request))),
  );
}
