// Ops' order exception workspace over HTTP (docs/design/supplier-fulfilment.md §4, F7 to F10;
// plan TD-09). Staff with `commerce:read` see every open exception with its owner, next step,
// deadlines, escalation and history; those with `commerce:manage` take one, give it to another,
// and, as its owner, answer and close it. Staff scoped to cities see and act on theirs only
// (cities.md C7): another city's exception looks absent. Nothing here moves an order or restricts
// a supplier; the order's own routes and Network's do.
import { IsoDate, type FastifyRequest, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { placeAllowedOf, placeFilterOf } from '../cities';
import type { AiDrafts } from '../ai';
import type { SettingsReader } from '../settings';
import {
  ASSIST_EXCEPTION_SUMMARIES,
  ASSIST_NOTE_POINTS,
  ASSIST_NOTES_PER_HOUR,
} from './assist-settings';
import { exceptionFacts } from './exception-facts';
import { groundedNote, NoteDto, noteOut } from './grounded';
import { FORBIDDEN_IN_SUMMARIES } from './grounded-rules';
import { EXCEPTION_SUMMARY_PROMPT } from './note-prompts';
import { actorOf, Id, When } from './dto';
import {
  ESCALATION_REASONS,
  EVIDENCE_MAX,
  EVIDENCE_MIN,
  EXCEPTION_ACTIONS,
  EXCEPTION_SOURCES,
  NEXT_STEPS,
  ORDER_EXCEPTION_KINDS,
  RESOLUTIONS,
  reviewSuggested,
  STAFF_RESOLUTIONS,
} from './fulfilment-rules';
import { EXCEPTION_REVIEW_THRESHOLD } from './fulfilment-settings';
import { MarketplaceStatus } from './marketplace-dto';
import type { OrderExceptions } from './order-exceptions';
import type { MaterialsOrder } from './schema';
import type { OrderExceptionActionRow, OrderExceptionRow } from './schema-fulfilment';

const READ = { auth: { permission: 'commerce:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'commerce:manage', kinds: ['staff'] } } as const;
const tags = ['order-exceptions'];

const Params = z.object({ id: Id('oex') });
const UserId = z.string().regex(/^usr_[0-9A-Za-z]{1,40}$/);

const ExceptionDto = z.object({
  id: z.string(),
  orderId: z.string(),
  checkoutId: z.string().nullable(),
  sellerOrgId: z.string(),
  sellerName: z.string(),
  customerId: z.string(),
  orderStatus: MarketplaceStatus,
  promisedDate: IsoDate.nullable(),
  kind: z.enum(ORDER_EXCEPTION_KINDS),
  occurrence: z.number().int(),
  source: z.enum(EXCEPTION_SOURCES),
  status: z.enum(['open', 'resolved']),
  since: When,
  openedAt: When,
  shipmentId: z.string().nullable(),
  /** The carrier's or the supplier's words about it. */
  note: z.string().nullable(),
  /** The staff member accountable; null until someone takes it. */
  ownerId: z.string().nullable(),
  assignedAt: When.nullable(),
  nextStep: z.enum(NEXT_STEPS),
  nextStepNote: z.string().nullable(),
  nextStepDue: When.nullable(),
  respondedAt: When.nullable(),
  respondBy: When,
  resolveBy: When,
  /** 0: in time; 1: its response deadline was missed; 2: its resolve deadline too. */
  escalationLevel: z.number().int(),
  escalatedAt: When.nullable(),
  escalationReason: z.enum(ESCALATION_REASONS).nullable(),
  /** Whether the buyer was told, and when Communications reported that undelivered. */
  buyerNotified: z.boolean(),
  noticeFailedAt: When.nullable(),
  resolution: z.enum(RESOLUTIONS).nullable(),
  evidence: z.string().nullable(),
  resolvedBy: z.string().nullable(),
  resolvedAt: When.nullable(),
  /** The supplier's own failings in the review window, and whether they reach the threshold. */
  sellerFaults: z.number().int(),
  sellerReviewSuggested: z.boolean(),
});
const ActionDto = z.object({
  seq: z.number().int(),
  action: z.enum(EXCEPTION_ACTIONS),
  actorType: z.enum(['user', 'staff', 'service', 'system']),
  actorId: z.string().nullable(),
  detail: z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
  at: When,
});
const DetailDto = ExceptionDto.extend({ actions: z.array(ActionDto) });

const iso = (d: Date | null) => d?.toISOString() ?? null;

const actionOut = (row: OrderExceptionActionRow): z.infer<typeof ActionDto> => ({
  seq: row.seq,
  action: row.action,
  actorType: row.actorType,
  actorId: row.actorId,
  detail: row.detail,
  at: row.at.toISOString(),
});

export function registerOrderExceptionRoutes(
  app: ZodApp,
  deps: {
    orderExceptions: OrderExceptions;
    /** Sellers' names, for the board. */
    names: (orgIds: readonly string[]) => Promise<Map<string, string>>;
    settings: SettingsReader;
    /** The AI gateway for the exception's summary (TD-20); unset answers `disabled`. */
    ai?: AiDrafts | undefined;
  },
): void {
  const { orderExceptions, names, settings } = deps;

  const out = (
    e: OrderExceptionRow,
    order: MaterialsOrder,
    nameOf: ReadonlyMap<string, string>,
    faultsOf: ReadonlyMap<string, number>,
  ): z.infer<typeof ExceptionDto> => {
    const faults = faultsOf.get(e.sellerOrgId) ?? 0;
    return {
      id: e.id,
      orderId: e.orderId,
      checkoutId: order.checkoutId,
      sellerOrgId: e.sellerOrgId,
      sellerName: nameOf.get(e.sellerOrgId) ?? 'The seller',
      customerId: order.customerId,
      orderStatus: order.status as z.infer<typeof MarketplaceStatus>,
      promisedDate: order.promisedDate,
      kind: e.kind,
      occurrence: e.occurrence,
      source: e.source,
      status: e.status,
      since: e.since.toISOString(),
      openedAt: e.openedAt.toISOString(),
      shipmentId: e.shipmentId,
      note: e.note,
      ownerId: e.ownerId,
      assignedAt: iso(e.assignedAt),
      nextStep: e.nextStep,
      nextStepNote: e.nextStepNote,
      nextStepDue: iso(e.nextStepDue),
      respondedAt: iso(e.respondedAt),
      respondBy: e.respondBy.toISOString(),
      resolveBy: e.resolveBy.toISOString(),
      escalationLevel: e.escalationLevel,
      escalatedAt: iso(e.escalatedAt),
      escalationReason: e.escalationReason,
      buyerNotified: e.noticeEventId !== null,
      noticeFailedAt: iso(e.noticeFailedAt),
      resolution: e.resolution,
      evidence: e.evidence,
      resolvedBy: e.resolvedBy,
      resolvedAt: iso(e.resolvedAt),
      sellerFaults: faults,
      sellerReviewSuggested: reviewSuggested(faults, settings.at(EXCEPTION_REVIEW_THRESHOLD)),
    };
  };

  /** One exception the caller may see: another city's looks absent (cities.md C7). */
  async function visible(request: FastifyRequest, id: string) {
    const found = await orderExceptions.get(id);
    const mine = placeAllowedOf(request);
    if (mine && !mine(found.order)) throw new AppError('NOT_FOUND', 404, 'No such exception.');
    return found;
  }
  async function detail(request: FastifyRequest, id: string): Promise<z.infer<typeof DetailDto>> {
    const found = await visible(request, id);
    const sellers = [found.exception.sellerOrgId];
    const [nameOf, faultsOf] = await Promise.all([names(sellers), orderExceptions.faults(sellers)]);
    return {
      ...out(found.exception, found.order, nameOf, faultsOf),
      actions: found.actions.map(actionOut),
    };
  }

  app.get(
    '/admin/order-exceptions',
    {
      config: READ,
      schema: {
        operationId: 'adminOrderExceptions',
        tags,
        querystring: z.object({
          status: z.enum(['open', 'resolved']).optional(),
          /** `mine`: the caller's; `unassigned`: nobody's yet. */
          owner: z.enum(['mine', 'unassigned']).optional(),
          escalated: z.enum(['true', 'false']).optional(),
          orderId: Id('mto').optional(),
          kind: z.enum(ORDER_EXCEPTION_KINDS).optional(),
        }),
        response: { 200: z.object({ exceptions: z.array(ExceptionDto) }) },
      },
    },
    async (request) => {
      const { escalated, ...query } = request.query;
      // Staff scoped to cities see only theirs (cities.md C7), in the query, before its limit.
      const rows = await orderExceptions.list(
        { ...query, escalated: escalated === undefined ? undefined : escalated === 'true' },
        actorOf(request).id,
        placeFilterOf(request),
      );
      const sellers = [...new Set(rows.map((r) => r.exception.sellerOrgId))];
      const [nameOf, faultsOf] = await Promise.all([
        names(sellers),
        orderExceptions.faults(sellers),
      ]);
      return { exceptions: rows.map((r) => out(r.exception, r.order, nameOf, faultsOf)) };
    },
  );

  app.post(
    '/admin/order-exceptions/:id/summary',
    {
      config: {
        ...READ,
        rateLimit: {
          max: () => settings.at(ASSIST_NOTES_PER_HOUR),
          timeWindow: '1 hour',
          keyGenerator: (request: FastifyRequest) => `notes:${actorOf(request).id}`,
        },
      },
      schema: {
        operationId: 'adminOrderExceptionSummary',
        tags,
        params: Params,
        /**
         * TD-20 (grounded-assistance.md §3.5): a summary written from the exception's own record,
         * each point citing it, or `{ draft: null, reason }`. For staff who may read the
         * exception (another city's looks absent); nothing is written.
         */
        response: { 200: NoteDto },
      },
    },
    async (request) => {
      const found = await visible(request, request.params.id);
      if (!settings.at(ASSIST_EXCEPTION_SUMMARIES)) {
        return noteOut({ ok: false, reason: 'disabled' });
      }
      const staff = actorOf(request);
      const note = await groundedNote(
        deps.ai,
        EXCEPTION_SUMMARY_PROMPT,
        exceptionFacts(found.exception, found.order, found.actions),
        {
          caller: { orgKey: 'staff', actorRef: staff.id, subjectRef: found.exception.id },
          maxPoints: settings.at(ASSIST_NOTE_POINTS),
          // §3.5: no fault, no instruction.
          forbidden: FORBIDDEN_IN_SUMMARIES,
          // A5: the call and the reason, never the text.
          onUngrounded: (callId, why, purpose) =>
            request.log.warn({ callId, why, purpose }, 'an AI note was not grounded'),
        },
      );
      return noteOut(note);
    },
  );

  app.get(
    '/admin/order-exceptions/:id',
    {
      config: READ,
      schema: {
        operationId: 'adminOrderException',
        tags,
        params: Params,
        response: { 200: DetailDto },
      },
    },
    async (request) => detail(request, request.params.id),
  );

  const step = <B extends z.ZodType>(
    path: string,
    operationId: string,
    body: B | undefined,
    run: (id: string, body: z.infer<B>, request: FastifyRequest) => Promise<unknown>,
  ) =>
    app.post(
      `/admin/order-exceptions/:id/${path}`,
      {
        config: MANAGE,
        schema: {
          operationId,
          tags,
          params: Params,
          ...(body ? { body } : {}),
          response: { 200: DetailDto },
        },
      },
      async (request) => {
        const { id } = request.params as { id: string };
        // The city check first: nothing is changed on an exception the caller may not see.
        await visible(request, id);
        await run(id, request.body as z.infer<B>, request);
        return detail(request, id);
      },
    );

  // F8: the caller takes it. Taking one that has an owner needs the reason.
  step(
    'take',
    'takeOrderException',
    z.object({ reason: z.string().trim().min(3).max(500).optional() }).optional(),
    (id, body, request) => {
      const actor = actorOf(request);
      return orderExceptions.assign(id, { ownerId: actor.id, reason: body?.reason }, actor);
    },
  );
  // F8: given to another member of staff; changing hands needs the reason.
  step(
    'assign',
    'assignOrderException',
    z.object({ ownerId: UserId, reason: z.string().trim().min(3).max(500).optional() }),
    (id, body, request) => orderExceptions.assign(id, body, actorOf(request)),
  );
  // F8: its owner's answer. 403 `NOT_EXCEPTION_OWNER` to anyone else.
  step(
    'respond',
    'respondOrderException',
    z.object({
      nextStep: z.enum(NEXT_STEPS),
      note: z.string().trim().min(3).max(500),
      dueAt: When.optional(),
    }),
    (id, body, request) =>
      orderExceptions.respond(
        id,
        {
          nextStep: body.nextStep,
          note: body.note,
          dueAt: body.dueAt ? new Date(body.dueAt) : undefined,
        },
        actorOf(request),
      ),
  );
  // F9: closed by its owner with how and the evidence in words.
  step(
    'resolve',
    'resolveOrderException',
    z.object({
      resolution: z.enum(STAFF_RESOLUTIONS as [string, ...string[]]),
      evidence: z.string().trim().min(EVIDENCE_MIN).max(EVIDENCE_MAX),
    }),
    (id, body, request) => orderExceptions.resolve(id, body, actorOf(request)),
  );
}
