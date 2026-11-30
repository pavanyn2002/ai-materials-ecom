// CRM routes (docs/design/crm.md §5): the public form endpoint `web` posts to, and the lead inbox,
// pipeline and agents for Ops.
import { Attribution } from '@platform/attribution';
import { requirePrincipal } from '@platform/authz';
import {
  IdempotencyHeaders,
  idempotencyKeyOf,
  type FastifyRequest,
  type ZodApp,
} from '@platform/http';
import { AppError } from '@platform/kernel';
import type { ProviderSet } from '@platform/kernel/providers';
import { z } from 'zod';
import { aiAnswer, aiAnswerSchema } from '../ai';
import type { WebhookProvider } from './providers';
import {
  BUDGET_BANDS,
  LEAD_SOURCES,
  LEAD_STATUSES,
  PROPERTY_TYPES,
  SNIPPET_KINDS,
  TIMELINES,
} from './rules';
import type { Activity, CrmService, Lead, Snippet } from './service';

const READ = { auth: { permission: 'crm:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'crm:manage', kinds: ['staff'] } } as const;
const ADMIN = { auth: { permission: 'crm:admin', kinds: ['staff'] } } as const;
const tags = ['crm'];
const When = z.iso.datetime();
const UserId = z.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/);
const Params = z.object({ id: z.string().regex(/^led_[0-9A-HJKMNP-TV-Z]{26}$/) });
const Phone = z.string().trim().min(8).max(20);
const Pincode = z.string().regex(/^[1-9]\d{5}$/);
const ServiceCode = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/);
const QualificationDto = z.object({
  budgetBand: z.enum(BUDGET_BANDS),
  timeline: z.enum(TIMELINES),
  propertyType: z.enum(PROPERTY_TYPES),
  services: z.array(ServiceCode).min(1).max(20),
  brief: z.string().trim().min(10).max(4000),
});
const SnippetDto = z.object({
  id: z.string(),
  kind: z.enum(SNIPPET_KINDS),
  title: z.string(),
  body: z.string(),
  serviceCode: z.string().nullable(),
  active: z.boolean(),
});
const SnippetInput = z.object({
  kind: z.enum(SNIPPET_KINDS),
  title: z.string().trim().min(2).max(120),
  body: z.string().trim().min(2).max(2000),
  serviceCode: ServiceCode.nullable(),
  active: z.boolean(),
});
/** Webhook bodies are kept as the exact bytes the signature covers. */
const MAX_WEBHOOK_BYTES = 256 * 1024;

const LeadDto = z.object({
  id: z.string(),
  status: z.enum(LEAD_STATUSES),
  name: z.string().nullable(),
  phone: z.string(),
  email: z.string().nullable(),
  source: z.enum(LEAD_SOURCES),
  channels: z.array(z.enum(LEAD_SOURCES)),
  serviceCode: z.string().nullable(),
  city: z.string().nullable(),
  pincode: z.string().nullable(),
  /** What a WhatsApp enquiry said (whatsapp-onboarding.md §2.3). */
  propertyType: z.enum(PROPERTY_TYPES).nullable(),
  budgetBand: z.enum(BUDGET_BANDS).nullable(),
  attribution: z.record(z.string(), z.unknown()).nullable(),
  assignedTo: z.string().nullable(),
  firstResponseDueAt: When,
  firstRespondedAt: When.nullable(),
  slaBreachedAt: When.nullable(),
  lostReason: z.string().nullable(),
  /** The brief (inside) only for those who work leads (L2). */
  qualification: QualificationDto.partial().nullable(),
  nextFollowUpAt: When.nullable(),
  userId: z.string().nullable(),
  /** The first consent to be contacted (crm.md §2), when a web form gave it. */
  contactConsentAt: When.nullable(),
  /** The newest activity on its timeline (the inbox's "last activity"). */
  lastActivityAt: When.nullable(),
  updatedAt: When,
});
const ActivityDto = z.object({
  id: z.string(),
  kind: z.string(),
  channel: z.string().nullable(),
  summary: z.string().nullable(),
  conversationId: z.string().nullable(),
  actor: z.string(),
  at: When,
});

const iso = (d: Date | null) => d?.toISOString() ?? null;

export function registerCrmRoutes(app: ZodApp, crm: CrmService): void {
  const leadOut = (
    lead: Lead & { lastActivityAt?: Date | null },
    full: boolean,
  ): z.infer<typeof LeadDto> => ({
    id: lead.id,
    status: lead.status,
    name: lead.name,
    phone: crm.phoneOf(lead, full),
    email: full ? crm.emailOf(lead) : null,
    source: lead.source,
    channels: lead.channels,
    serviceCode: lead.serviceCode,
    city: lead.city,
    pincode: lead.pincode,
    propertyType: lead.propertyType,
    budgetBand: lead.budgetBand,
    attribution: lead.attribution,
    assignedTo: lead.assignedTo,
    firstResponseDueAt: lead.firstResponseDueAt.toISOString(),
    firstRespondedAt: iso(lead.firstRespondedAt),
    slaBreachedAt: iso(lead.slaBreachedAt),
    lostReason: lead.lostReason,
    qualification: lead.qualification
      ? full
        ? lead.qualification
        : { ...lead.qualification, brief: undefined }
      : null,
    nextFollowUpAt: iso(lead.nextFollowUpAt),
    userId: lead.userId,
    contactConsentAt: iso(lead.contactConsentAt),
    lastActivityAt: iso(lead.lastActivityAt ?? null),
    updatedAt: lead.updatedAt.toISOString(),
  });
  const snippetOut = (s: Snippet): z.infer<typeof SnippetDto> => ({
    id: s.id,
    kind: s.kind,
    title: s.title,
    body: s.body,
    serviceCode: s.serviceCode,
    active: s.active,
  });
  const activityOut = (a: Activity): z.infer<typeof ActivityDto> => ({
    id: a.id,
    kind: a.kind,
    channel: a.channel,
    summary: a.summary,
    conversationId: a.conversationId,
    actor: a.actor,
    at: a.at.toISOString(),
  });
  const staff = (request: FastifyRequest) => {
    const principal = requirePrincipal(request) as unknown as {
      userId: string;
      permissions: string[];
    };
    return {
      actor: { type: 'staff' as const, id: principal.userId, requestId: request.id },
      // L2: those who work leads see the number in full.
      full: principal.permissions.includes('crm:manage'),
    };
  };
  const view = async (id: string, full: boolean) => {
    const { lead, activities } = await crm.get(id);
    return {
      lead: leadOut({ ...lead, lastActivityAt: activities.at(-1)?.at ?? null }, full),
      activities: activities.map(activityOut),
    };
  };
  const View = z.object({ lead: LeadDto, activities: z.array(ActivityDto) });

  // L6: a form on the site. The answer never says whether the number was known.
  app.post(
    '/v1/leads',
    {
      config: { auth: { public: true }, rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        operationId: 'submitLead',
        tags,
        body: z.object({
          name: z.string().trim().min(2).max(120),
          phone: Phone,
          email: z.email().max(200).optional(),
          serviceCode: ServiceCode.optional(),
          city: z.string().trim().min(2).max(80).optional(),
          pincode: Pincode.optional(),
          message: z.string().trim().max(2000).optional(),
          attribution: Attribution.optional(),
          /** The visitor agreed to be contacted about this request (DPDP). */
          consent: z.literal(true),
          /** Hidden from people; bots fill it in, and their submission is dropped (L6). */
          website: z.string().max(500).optional(),
        }),
        response: { 202: z.object({ received: z.literal(true) }) },
      },
    },
    async (request, reply) => {
      const { consent, website, attribution, ...contact } = request.body;
      if (website) return reply.code(202).send({ received: true as const });
      await crm.ingest(
        {
          ...contact,
          channel: 'web_form',
          contactConsent: consent,
          ...(attribution ? { attribution } : {}),
        },
        { type: 'system', requestId: request.id },
      );
      return reply.code(202).send({ received: true as const });
    },
  );

  app.get(
    '/admin/crm/leads',
    {
      config: READ,
      schema: {
        operationId: 'listLeads',
        tags,
        querystring: z.object({
          status: z.enum(LEAD_STATUSES).optional(),
          assignedTo: UserId.optional(),
          overdue: z.enum(['true', 'false']).optional(),
          followUpDue: z.enum(['true', 'false']).optional(),
          /** The next page: the `nextCursor` of the page before. */
          cursor: z
            .string()
            .regex(/^[1-9]\d{0,5}$/)
            .optional(),
        }),
        response: {
          200: z.object({ leads: z.array(LeadDto), nextCursor: z.string().nullable() }),
        },
      },
    },
    async (request) => {
      const { full } = staff(request);
      const { overdue, followUpDue, cursor, ...rest } = request.query;
      const offset = cursor ? Number(cursor) : 0;
      const page = await crm.list({
        ...rest,
        overdue: overdue === 'true',
        followUpDue: followUpDue === 'true',
        offset,
      });
      return {
        leads: page.leads.map((l) => leadOut(l, full)),
        nextCursor: page.more ? String(offset + page.leads.length) : null,
      };
    },
  );

  app.get(
    '/admin/crm/leads/:id',
    {
      config: READ,
      schema: { operationId: 'getLead', tags, params: Params, response: { 200: View } },
    },
    async (request) => view(request.params.id, staff(request).full),
  );

  // A lead's AI summary (docs/design/ai-assists-ops.md §4): a draft or why there is none, 200.
  app.post(
    '/admin/crm/leads/:id/ai/summary',
    {
      config: READ,
      schema: {
        operationId: 'leadAiSummary',
        tags,
        params: Params,
        response: {
          200: aiAnswerSchema(
            z.object({ summary: z.string(), needs: z.array(z.string()), nextStep: z.string() }),
          ),
        },
      },
    },
    async (request) => {
      const { actor, full } = staff(request);
      return aiAnswer(await crm.aiSummary(request.params.id, actor, full));
    },
  );

  app.post(
    '/admin/crm/leads',
    {
      config: MANAGE,
      schema: {
        operationId: 'createLead',
        tags,
        body: z.object({
          channel: z.enum(['call', 'referral', 'walk_in']),
          name: z.string().trim().min(2).max(120).optional(),
          phone: Phone,
          email: z.email().max(200).optional(),
          serviceCode: ServiceCode.optional(),
          city: z.string().trim().min(2).max(80).optional(),
          pincode: Pincode.optional(),
          message: z.string().trim().max(2000).optional(),
        }),
        response: { 201: View },
      },
    },
    async (request, reply) => {
      const { actor } = staff(request);
      const { lead } = await crm.ingest(request.body, actor);
      // A call is a conversation: the customer has been answered (L4).
      if (request.body.channel === 'call') await crm.log(lead.id, 'call', 'Inbound call', actor);
      return reply.code(201).send(await view(lead.id, true));
    },
  );

  app.post(
    '/admin/crm/leads/:id/status',
    {
      config: MANAGE,
      schema: {
        operationId: 'moveLead',
        tags,
        params: Params,
        body: z.object({
          status: z.enum(LEAD_STATUSES),
          reason: z.string().trim().min(3).max(500).optional(),
        }),
        response: { 200: View },
      },
    },
    async (request) => {
      const { actor } = staff(request);
      await crm.transition(
        request.params.id,
        request.body.status,
        request.body.reason ?? null,
        actor,
      );
      return view(request.params.id, true);
    },
  );

  app.post(
    '/admin/crm/leads/:id/assign',
    {
      config: MANAGE,
      schema: {
        operationId: 'assignLead',
        tags,
        params: Params,
        body: z.object({ agent: UserId.nullable() }),
        response: { 200: View },
      },
    },
    async (request) => {
      await crm.assign(request.params.id, request.body.agent, staff(request).actor);
      return view(request.params.id, true);
    },
  );

  app.post(
    '/admin/crm/leads/:id/activities',
    {
      config: MANAGE,
      schema: {
        operationId: 'logLeadActivity',
        tags,
        params: Params,
        body: z.object({
          kind: z.enum(['call', 'note']),
          summary: z.string().trim().min(2).max(4000),
        }),
        response: { 200: View },
      },
    },
    async (request) => {
      await crm.log(
        request.params.id,
        request.body.kind,
        request.body.summary,
        staff(request).actor,
      );
      return view(request.params.id, true);
    },
  );

  app.put(
    '/admin/crm/leads/:id/qualification',
    {
      config: MANAGE,
      schema: {
        operationId: 'qualifyLead',
        tags,
        params: Params,
        body: QualificationDto,
        response: { 200: View },
      },
    },
    async (request) => {
      await crm.qualify(request.params.id, request.body, staff(request).actor);
      return view(request.params.id, true);
    },
  );

  app.put(
    '/admin/crm/leads/:id/follow-up',
    {
      config: MANAGE,
      schema: {
        operationId: 'setLeadFollowUp',
        tags,
        params: Params,
        body: z.object({ at: When.nullable(), note: z.string().trim().max(500).optional() }),
        response: { 200: View },
      },
    },
    async (request) => {
      const { at, note } = request.body;
      await crm.followUp(
        request.params.id,
        at ? new Date(at) : null,
        note ?? null,
        staff(request).actor,
      );
      return view(request.params.id, true);
    },
  );

  app.post(
    '/admin/crm/leads/:id/bookings',
    {
      config: MANAGE,
      schema: {
        operationId: 'bookForLead',
        tags,
        params: Params,
        headers: IdempotencyHeaders,
        body: z.object({
          type: z.enum(['consult', 'site_visit']),
          startsAt: When,
          userId: UserId,
          resourceId: z
            .string()
            .regex(/^rsc_[0-9A-HJKMNP-TV-Z]{26}$/)
            .optional(),
          locationRef: z
            .string()
            .regex(/^adr_[0-9A-HJKMNP-TV-Z]{26}$/)
            .optional(),
        }),
        response: {
          201: z.object({ bookingId: z.string(), startsAt: When, lead: LeadDto }),
        },
      },
    },
    async (request, reply) => {
      const { actor } = staff(request);
      const input = { ...request.body, startsAt: new Date(request.body.startsAt) };
      // The video link first; then the booking, the lead and the idempotency record commit
      // together (ADR-0023).
      const result = await crm.withMeeting(
        input,
        (meeting) =>
          crm.idempotent(
            `bookForLead:${actor.id}`,
            idempotencyKeyOf(request),
            { lead: request.params.id, ...request.body },
            async (tx) => {
              const booking = await crm.book(request.params.id, input, actor, { tx, meeting });
              const { lead } = await crm.get(request.params.id, tx);
              return {
                status: 201,
                body: {
                  bookingId: booking.id,
                  startsAt: booking.startsAt.toISOString(),
                  lead: leadOut(lead, true),
                },
              };
            },
          ),
        (result) => !result.replayed,
      );
      return reply.code(201).send(result.body);
    },
  );

  app.get(
    '/admin/crm/snippets',
    {
      config: READ,
      schema: {
        operationId: 'listSnippets',
        tags,
        querystring: z.object({
          kind: z.enum(SNIPPET_KINDS).optional(),
          serviceCode: ServiceCode.optional(),
        }),
        response: { 200: z.object({ snippets: z.array(SnippetDto) }) },
      },
    },
    async (request) => ({ snippets: (await crm.snippets(request.query)).map(snippetOut) }),
  );
  app.post(
    '/admin/crm/snippets',
    {
      config: ADMIN,
      schema: {
        operationId: 'createSnippet',
        tags,
        body: SnippetInput,
        response: { 201: SnippetDto },
      },
    },
    async (request, reply) =>
      reply.code(201).send(snippetOut(await crm.saveSnippet(null, request.body))),
  );
  app.put(
    '/admin/crm/snippets/:id',
    {
      config: ADMIN,
      schema: {
        operationId: 'updateSnippet',
        tags,
        params: z.object({ id: z.string().regex(/^snp_[0-9A-HJKMNP-TV-Z]{26}$/) }),
        body: SnippetInput,
        response: { 200: SnippetDto },
      },
    },
    async (request) => snippetOut(await crm.saveSnippet(request.params.id, request.body)),
  );

  registerWebhooks(app, crm);

  app.get(
    '/admin/crm/pipeline',
    {
      config: READ,
      schema: {
        operationId: 'leadPipeline',
        tags,
        response: { 200: z.object({ stages: z.record(z.string(), z.number().int()) }) },
      },
    },
    async () => ({ stages: await crm.pipeline() }),
  );

  const AgentDto = z.object({
    userId: UserId,
    name: z.string().trim().min(2).max(120),
    active: z.boolean(),
    cities: z.array(z.string().trim().min(2).max(80)).max(20),
  });
  app.get(
    '/admin/crm/agents',
    {
      config: READ,
      schema: {
        operationId: 'listAgents',
        tags,
        response: { 200: z.object({ agents: z.array(AgentDto) }) },
      },
    },
    async () => ({
      agents: (await crm.agents()).map(({ userId, name, active, cities }) => ({
        userId,
        name,
        active,
        cities,
      })),
    }),
  );
  app.put(
    '/admin/crm/agents',
    {
      config: ADMIN,
      schema: { operationId: 'saveAgent', tags, body: AgentDto, response: { 200: AgentDto } },
    },
    async (request) => {
      const row = await crm.setAgent(request.body);
      if (!row) throw new AppError('CONFLICT', 409, 'The agent could not be saved.');
      return { userId: row.userId, name: row.name, active: row.active, cities: row.cities };
    },
  );
}

/** §11: ad lead forms and tracked calls, each signed over the exact bytes by its provider. */
function registerWebhooks(app: ZodApp, crm: CrmService): void {
  const hooks = [
    {
      path: '/v1/webhooks/lead-ads/:provider',
      operationId: 'receiveLeadAdsWebhook',
      providers: crm.providers.leadAds as ProviderSet<WebhookProvider<unknown>>,
      apply: (name: string, item: unknown) =>
        crm.adLead(name, item as Parameters<CrmService['adLead']>[1]).then(() => true),
    },
    {
      path: '/v1/webhooks/calls/:provider',
      operationId: 'receiveCallWebhook',
      providers: crm.providers.calls as ProviderSet<WebhookProvider<unknown>>,
      apply: (name: string, item: unknown) =>
        crm.callRecord(name, item as Parameters<CrmService['callRecord']>[1]),
    },
  ];
  void app.register(async (scope) => {
    scope.removeContentTypeParser(['application/json', 'text/plain']);
    scope.addContentTypeParser(
      ['application/json', 'text/plain'],
      { parseAs: 'string', bodyLimit: MAX_WEBHOOK_BYTES },
      (_request, body, done) => done(null, body),
    );
    for (const hook of hooks) {
      (scope as ZodApp).post(
        hook.path,
        {
          config: { auth: { public: true } },
          schema: {
            operationId: hook.operationId,
            tags: ['webhooks'],
            params: z.object({ provider: z.string().regex(/^[a-z0-9-]{2,30}$/) }),
            response: { 200: z.object({ received: z.literal(true), applied: z.number().int() }) },
          },
        },
        async (request) => {
          // §8: the instance the path names (or the default by its name), with its own secret.
          const provider = hook.providers.webhook(request.params.provider)?.provider;
          if (!provider) throw new AppError('NOT_FOUND', 404, 'No such provider.');
          const raw = String(request.body ?? '');
          if (!provider.verify(raw, request.headers)) {
            throw new AppError('WEBHOOK_SIGNATURE_INVALID', 401, 'The signature check failed.');
          }
          let items: unknown[];
          try {
            items = provider.parse(raw);
          } catch {
            throw new AppError('WEBHOOK_INVALID', 400, 'The webhook body is not valid.');
          }
          let applied = 0;
          for (const item of items) {
            try {
              if (await hook.apply(provider.name, item)) applied += 1;
            } catch (error) {
              // One bad number does not hold back the rest of the batch.
              if (!(error instanceof AppError) || error.code !== 'PHONE_INVALID') throw error;
            }
          }
          return { received: true as const, applied };
        },
      );
    }
  });
}
