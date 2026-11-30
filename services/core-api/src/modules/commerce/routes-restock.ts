// Restock suggestions' and draft purchases' routes (docs/design/restock-suggestions.md §4;
// plan TD-22): the seller's own. Reads take `org:orders:read` (members see what to order and
// what was drafted); starting, editing and moving a draft take `org:offers:manage`, as every
// other stock decision of the seller (R11). Every route is scoped to the organisation in its
// path; another seller's offer or draft is absent (404). Nothing here buys or moves anything.
import { idempotent } from '@platform/db-kit';
import {
  IdempotencyHeaders,
  idempotencyKeyOf,
  type FastifyRequest,
  type ZodApp,
} from '@platform/http';
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import { actorOf, Id } from './dto';
import { MAX_STOCK } from './offer-rules';
import type { Restock } from './restock';
import {
  LINES_MAX,
  NOTE_MAX,
  REFERENCE_MAX,
  RESTOCK_STATUSES,
  RESTOCK_VERDICTS,
  SUPPLIER_NAME_MAX,
} from './restock-rules';
import { RESTOCK_WRITES_PER_HOUR } from './restock-settings';
import type { RestockDraft } from './schema-restock';

const ORG_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const ORG_OFFERS = { auth: { permission: 'org:offers:manage', orgScoped: true } } as const;
const tags = ['offers'];

const OrgParams = z.object({ orgId: Id('org') });
const DraftParams = OrgParams.extend({ draftId: Id('rsd') });
const SuggestionsQuery = z.object({ locationId: Id('slo').optional() });

const LineBody = z.object({ offerId: Id('cpi'), quantity: z.number().int().min(1).max(MAX_STOCK) });
const Words = {
  /** Whom the supplier orders from, in its own words. */
  supplierName: z.string().max(SUPPLIER_NAME_MAX).nullish(),
  /** Its own reference: a purchase order number. */
  reference: z.string().max(REFERENCE_MAX).nullish(),
  note: z.string().max(NOTE_MAX).nullish(),
};
const StartBody = z.object({ lines: z.array(LineBody).min(1).max(LINES_MAX), ...Words });
const EditBody = StartBody.extend({
  /** The draft's version as the person saw it. */
  version: z.number().int().min(1),
});
const PlaceBody = z.object({ reference: Words.reference });

const Units = z.number().int();
/** RS1: every figure a suggestion was computed from. */
const BasisDto = z.object({
  windowDays: Units,
  leadTimeDays: Units,
  safetyDays: Units,
  coverDays: Units,
  historyDays: Units,
  daysCounted: Units,
  sold: Units,
  returned: Units,
  netSold: Units,
  saleDays: Units,
  /** R5: the day left out of the rate. */
  oneOff: z.object({ day: z.string(), units: Units }).nullable(),
  previousNetSold: Units,
  onHand: Units,
  held: Units,
  available: Units,
  inTransit: Units,
  placed: Units,
  position: Units,
  safetyStock: Units,
  reorderPoint: Units,
  orderUpTo: Units,
  daysOfStock: Units.nullable(),
});
const SuggestionDto = z.object({
  offerId: z.string(),
  variantId: z.string(),
  locationId: z.string().nullable(),
  /** The product and its address by name. */
  title: z.string(),
  sku: z.string(),
  locationCode: z.string().nullable(),
  verdict: z.enum(RESTOCK_VERDICTS),
  /** Units to order now; 0 unless the verdict is `order`. */
  suggested: Units,
  /** R4: units of it on drafts not yet placed. */
  drafted: Units,
  basis: BasisDto,
});
const SuggestionsDto = z.object({
  /** R10: whether anything is suggested and drafts may be started. */
  enabled: z.boolean(),
  windowDays: Units,
  leadTimeDays: Units,
  safetyDays: Units,
  coverDays: Units,
  minHistoryDays: Units,
  minSaleDays: Units,
  oneOffSharePct: Units,
  placedCountsDays: Units,
  openDraftsMax: Units,
  /** R12: the supplier has more tracked offers than were weighed. */
  truncated: z.boolean(),
  suggestions: z.array(SuggestionDto),
});

const Step = z.object({ by: z.string(), at: z.string() });
export const RestockDraftDto = z.object({
  id: z.string(),
  status: z.enum(RESTOCK_STATUSES),
  supplierName: z.string().nullable(),
  reference: z.string().nullable(),
  note: z.string().nullable(),
  lines: z.array(
    z.object({
      offerId: z.string(),
      variantId: z.string(),
      /** As they were named when the line was added. */
      title: z.string(),
      sku: z.string(),
      locationCode: z.string().nullable(),
      /** The person's units. */
      quantity: Units,
      /** RS5: what was suggested when the line was added, and from which figures. */
      verdict: z.enum(RESTOCK_VERDICTS),
      suggested: Units,
      basis: BasisDto,
    }),
  ),
  createdBy: z.string(),
  createdAt: z.string(),
  placed: Step.nullable(),
  closed: Step.nullable(),
  discarded: Step.nullable(),
  version: Units,
});
const DraftsDto = z.object({ drafts: z.array(RestockDraftDto) });

const iso = (at: Date) => at.toISOString();
const stepOut = (by: string | null, at: Date | null) => (by && at ? { by, at: iso(at) } : null);

export function restockDraftOut(row: RestockDraft): z.infer<typeof RestockDraftDto> {
  return {
    id: row.id,
    status: row.status,
    supplierName: row.supplierName,
    reference: row.reference,
    note: row.note,
    lines: row.lines,
    createdBy: row.createdBy,
    createdAt: iso(row.createdAt),
    placed: stepOut(row.placedBy, row.placedAt),
    closed: stepOut(row.closedBy, row.closedAt),
    discarded: stepOut(row.discardedBy, row.discardedAt),
    version: row.version,
  };
}

export interface RestockRouteDeps {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  restock: Restock;
}

export function registerRestockRoutes(app: ZodApp, deps: RestockRouteDeps): void {
  const { db, clock, settings, restock } = deps;
  /** A person's draft changes an hour, in force at the request. */
  const rateLimit = {
    max: () => settings.at(RESTOCK_WRITES_PER_HOUR),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `restock:${principal.userId}` : request.ip;
    },
  };

  app.get(
    '/v1/orgs/:orgId/restock/suggestions',
    {
      config: ORG_READ,
      schema: {
        operationId: 'sellerRestockSuggestions',
        tags,
        params: OrgParams,
        querystring: SuggestionsQuery,
        response: { 200: SuggestionsDto },
      },
    },
    async (request) => {
      const { orgId } = request.params;
      const at = clock.now();
      return {
        ...restock.terms(orgId, at),
        ...(await restock.suggestions(orgId, request.query, at)),
      };
    },
  );

  app.get(
    '/v1/orgs/:orgId/restock/drafts',
    {
      config: ORG_READ,
      schema: {
        operationId: 'sellerRestockDrafts',
        tags,
        params: OrgParams,
        response: { 200: DraftsDto },
      },
    },
    async (request) => ({
      drafts: (await restock.drafts(request.params.orgId)).map(restockDraftOut),
    }),
  );

  app.post(
    '/v1/orgs/:orgId/restock/drafts',
    {
      config: { ...ORG_OFFERS, rateLimit },
      schema: {
        operationId: 'startRestockDraft',
        tags,
        headers: IdempotencyHeaders,
        params: OrgParams,
        /**
         * R8: 409 `RESTOCK_OFF`, `RESTOCK_DRAFTS_FULL`, `STOCK_UNTRACKED`; 422 `RESTOCK_DRAFT_INVALID`,
         * `IDEMPOTENCY_KEY_REQUIRED`; 404 another seller's offer.
         */
        body: StartBody,
        response: { 201: RestockDraftDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const { orgId } = request.params;
      const key = idempotencyKeyOf(request);
      if (!key) {
        throw new AppError(
          'IDEMPOTENCY_KEY_REQUIRED',
          422,
          'Send an Idempotency-Key header: a retry must not start the draft twice.',
        );
      }
      const result = await idempotent(
        db,
        { scope: `startRestockDraft:${orgId}`, key, request: request.body, clock },
        async (tx) => ({
          status: 201,
          body: restockDraftOut(await restock.startIn(tx, orgId, request.body, actor)),
        }),
      );
      return reply.code(201).send(result.body);
    },
  );

  app.put(
    '/v1/orgs/:orgId/restock/drafts/:draftId',
    {
      config: { ...ORG_OFFERS, rateLimit },
      schema: {
        operationId: 'editRestockDraft',
        tags,
        params: DraftParams,
        /**
         * R8: 409 `RESTOCK_DRAFT_DONE`, `RESTOCK_DRAFT_CHANGED`; 422 `RESTOCK_DRAFT_INVALID`.
         */
        body: EditBody,
        response: { 200: RestockDraftDto },
      },
    },
    async (request) => {
      const { orgId, draftId } = request.params;
      return restockDraftOut(await restock.edit(orgId, draftId, request.body, actorOf(request)));
    },
  );

  app.post(
    '/v1/orgs/:orgId/restock/drafts/:draftId/place',
    {
      config: { ...ORG_OFFERS, rateLimit },
      schema: {
        operationId: 'placeRestockDraft',
        tags,
        params: DraftParams,
        /** R9: the person ordered it themselves. 409 `RESTOCK_DRAFT_DONE`. */
        body: PlaceBody,
        response: { 200: RestockDraftDto },
      },
    },
    async (request) => {
      const { orgId, draftId } = request.params;
      return restockDraftOut(
        await restock.place(orgId, draftId, actorOf(request), request.body.reference),
      );
    },
  );

  app.post(
    '/v1/orgs/:orgId/restock/drafts/:draftId/close',
    {
      config: { ...ORG_OFFERS, rateLimit },
      schema: {
        operationId: 'closeRestockDraft',
        tags,
        params: DraftParams,
        /** R9: 409 `RESTOCK_DRAFT_DONE`. */
        response: { 200: RestockDraftDto },
      },
    },
    async (request) => {
      const { orgId, draftId } = request.params;
      return restockDraftOut(await restock.close(orgId, draftId, actorOf(request)));
    },
  );

  app.post(
    '/v1/orgs/:orgId/restock/drafts/:draftId/discard',
    {
      config: { ...ORG_OFFERS, rateLimit },
      schema: {
        operationId: 'discardRestockDraft',
        tags,
        params: DraftParams,
        /** R9: 409 `RESTOCK_DRAFT_DONE`. */
        response: { 200: RestockDraftDto },
      },
    },
    async (request) => {
      const { orgId, draftId } = request.params;
      return restockDraftOut(await restock.discard(orgId, draftId, actorOf(request)));
    },
  );
}
