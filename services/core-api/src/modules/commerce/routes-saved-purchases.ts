// A business's saved purchases over HTTP (docs/design/purchasing.md §7; plan TD-04): its
// members read them; those who prepare its purchases save their cart (or an earlier order, for
// another site), save it again, hand it on and withdraw it; those who place its purchases take one
// into their own cart or return it. Organisation-scoped: the session's active organisation only,
// so another business's purchase is never reached, by id or otherwise. A preparer never places:
// taking, and the checkout after it, need `org:purchases:place` (P5). Reading one, saving and
// taking weigh a buy box per line (P8), so a person's are limited together.
import { requirePrincipal } from '@platform/authz';
import { idempotent, storedResult } from '@platform/db-kit';
import {
  type FastifyRequest,
  IdempotencyHeaders,
  idempotencyKeyOf,
  type ZodApp,
} from '@platform/http';
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import { actorOf, Id, When } from './dto';
import { PublicOfferDto, publicOfferOut } from './offer-dto';
import { memberOrgIds } from './routes-marketplace';
import {
  LINE_CHANGES,
  MAX_SAVED_PURCHASE_NAME,
  MAX_SAVED_PURCHASE_NOTE,
  PRICE_CHANGES,
  ROW_PROBLEMS,
  SAVED_PURCHASE_ORIGINS,
  SAVED_PURCHASE_STATUSES,
} from './saved-purchase-rules';
import type { PurchaseDetail, PurchaseMember, SavedPurchases } from './saved-purchases';
import type { SavedPurchase } from './schema-saved-purchases';
import { SAVED_PURCHASE_READS } from './settings';

const READ = {
  auth: { permission: 'org:purchases:read', kinds: ['user'], orgScoped: true },
} as const;
const PREPARE = {
  auth: { permission: 'org:purchases:prepare', kinds: ['user'], orgScoped: true },
} as const;
const PLACE = {
  auth: { permission: 'org:purchases:place', kinds: ['user'], orgScoped: true },
} as const;
const tags = ['saved-purchases'];

const OrgParams = z.object({ orgId: Id('org') });
const PurchaseParams = OrgParams.extend({ purchaseId: Id('spu') });
const Note = z.string().trim().min(1).max(MAX_SAVED_PURCHASE_NOTE);
/** The revision the member saw: a change made on an older one is refused (409). */
const Revision = z.number().int().min(1);

const PurchaseDto = z.object({
  id: z.string(),
  name: z.string(),
  status: z.enum(SAVED_PURCHASE_STATUSES),
  /** Saved from its preparer's cart, or from an earlier order of the business (a reorder). */
  origin: z.enum(SAVED_PURCHASE_ORIGINS),
  originCheckoutId: z.string().nullable(),
  /** The business's site it is for; null when it names none. */
  procurementContextId: z.string().nullable(),
  /** Where its lines are priced when its site has no address. */
  city: z.string(),
  pincode: z.string().nullable(),
  revision: z.number().int(),
  /** The member who prepared it. */
  preparedBy: z.string(),
  handedAt: When.nullable(),
  /** The member who took or returned it, and when. */
  decidedBy: z.string().nullable(),
  decidedAt: When.nullable(),
  returnNote: z.string().nullable(),
  createdAt: When,
  updatedAt: When,
});

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const purchaseOut = (p: SavedPurchase): z.infer<typeof PurchaseDto> => ({
  id: p.id,
  name: p.name,
  status: p.status,
  origin: p.origin,
  originCheckoutId: p.originCheckoutId,
  procurementContextId: p.procurementContextId,
  city: p.city,
  pincode: p.pincode,
  revision: p.revision,
  preparedBy: p.preparedBy,
  handedAt: iso(p.handedAt),
  decidedBy: p.decidedBy,
  decidedAt: iso(p.decidedAt),
  returnNote: p.returnNote,
  createdAt: p.createdAt.toISOString(),
  updatedAt: p.updatedAt.toISOString(),
});

const DetailDto = PurchaseDto.extend({
  /** The preparer's note with the latest revision, and when it was saved. */
  note: z.string().nullable(),
  savedAt: When,
  /** What the preparer changed since the revision before; none for the first. */
  changes: z.array(
    z.object({
      variantId: z.string(),
      /** The product's name; null for one the catalogue no longer has. */
      title: z.string().nullable(),
      change: z.enum(LINE_CHANGES),
      from: z.number().int().nullable(),
      to: z.number().int().nullable(),
    }),
  ),
  lines: z.array(
    z.object({
      variantId: z.string(),
      quantity: z.number().int(),
      /** Null for a product the catalogue no longer has. */
      title: z.string().nullable(),
      sku: z.string().nullable(),
      productSlug: z.string().nullable(),
      /** Per unit before GST at the site when saved (paise); shown beside the price now. */
      savedUnitPaise: z.string().nullable(),
      /** The offer it would take at the site now; null when none can serve it. */
      offer: PublicOfferDto.nullable(),
      /** The seller chosen cannot serve the site now: another's offer stands in. */
      sellerChanged: z.boolean(),
      /** Why nothing can be bought: the buy box's reason, or `not_offered`. */
      problem: z.string().nullable(),
      priceChange: z.enum(PRICE_CHANGES).nullable(),
      /** The business's BOQ rows it carries, each with why it could not come, if so. */
      rows: z.array(
        z.object({
          boqId: z.string(),
          rowNo: z.number().int(),
          quantity: z.number().int(),
          problem: z.enum(ROW_PROBLEMS).nullable(),
        }),
      ),
    }),
  ),
});

const detailOut = (d: PurchaseDetail): z.infer<typeof DetailDto> => ({
  ...purchaseOut(d.purchase),
  note: d.revision.note,
  savedAt: d.revision.savedAt.toISOString(),
  changes: d.changes,
  lines: d.lines.map(({ line, now, rows }) => ({
    variantId: line.variantId,
    quantity: line.quantity,
    title: now.variant?.title ?? null,
    sku: now.variant?.sku ?? null,
    productSlug: now.variant?.productSlug ?? null,
    savedUnitPaise: line.unitPaise,
    offer: now.offer ? publicOfferOut(now.offer, line.quantity) : null,
    sellerChanged: now.sellerChanged,
    problem: now.problem,
    priceChange: now.priceChange,
    rows,
  })),
});

const TakenDto = z.object({
  purchase: PurchaseDto,
  added: z.array(
    z.object({ variantId: z.string(), quantity: z.number().int(), sellerChanged: z.boolean() }),
  ),
  /** Lines not taken, each with its reason. */
  skipped: z.array(z.object({ variantId: z.string(), code: z.string() })),
  /** BOQ rows that did not come with their lines, each with its reason. */
  rows: z.array(
    z.object({ boqId: z.string(), rowNo: z.number().int(), code: z.enum(ROW_PROBLEMS) }),
  ),
});

/** Who acts, and whether their role in the active organisation places its purchases. */
function memberOf(request: FastifyRequest): PurchaseMember {
  return {
    id: actorOf(request).id,
    place: requirePrincipal(request).permissions.includes('org:purchases:place'),
  };
}

export function registerSavedPurchaseRoutes(
  app: ZodApp,
  deps: { db: Db; clock: Clock; purchases: SavedPurchases; settings: SettingsReader },
): void {
  const { db, clock, purchases, settings } = deps;
  /**
   * P8: a person's reads, saves and takes an hour, `commerce.purchases.reads_per_hour` in force
   * at the request: each asks the buy box for every line.
   */
  const pricedLimit = {
    max: () => settings.at(SAVED_PURCHASE_READS),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `purchases:${principal.userId}` : request.ip;
    },
  };

  app.get(
    '/v1/orgs/:orgId/saved-purchases',
    {
      config: READ,
      schema: {
        operationId: 'savedPurchases',
        tags,
        params: OrgParams,
        response: { 200: z.object({ purchases: z.array(PurchaseDto) }) },
      },
    },
    async (request) => ({
      purchases: (await purchases.list(request.params.orgId)).map(purchaseOut),
    }),
  );

  app.post(
    '/v1/orgs/:orgId/saved-purchases',
    {
      config: { ...PREPARE, rateLimit: pricedLimit },
      schema: {
        operationId: 'savePurchase',
        tags,
        params: OrgParams,
        headers: IdempotencyHeaders,
        /**
         * P7: the member's cart saved for the business, for one of its open sites when named; or
         * with `fromCheckoutId` (P8) a paid order of the business bought again for a site with an
         * address. Priced where it is delivered: the site's address, else `city`. 422
         * `CART_EMPTY`, `CONTEXT_INVALID`, `PLACE_REQUIRED`, `SITE_ADDRESS_REQUIRED`,
         * `PURCHASE_TOO_LARGE`, `NOTHING_TO_REORDER`; 404 for an order not the business's; 409
         * `PURCHASE_LIMIT`.
         */
        body: z.object({
          name: z.string().trim().min(1).max(MAX_SAVED_PURCHASE_NAME),
          contextId: Id('pcx').optional(),
          note: Note.optional(),
          city: z.string().trim().min(2).max(100).optional(),
          pincode: z
            .string()
            .regex(/^[1-9]\d{5}$/)
            .optional(),
          fromCheckoutId: Id('chk').optional(),
        }),
        response: { 201: PurchaseDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const { orgId } = request.params;
      const scope = `savePurchase:${orgId}:${actor.id}`;
      const key = idempotencyKeyOf(request);
      const replayed = await storedResult<z.infer<typeof PurchaseDto>>(db, {
        scope,
        key,
        request: request.body,
      });
      if (replayed) return reply.code(201).send(replayed.body);
      const prepared = await purchases.prepareSave(orgId, request.body, memberOf(request));
      const result = await idempotent(
        db,
        { scope, key, request: request.body, clock },
        async (tx) => ({
          status: 201,
          body: purchaseOut(await purchases.commitSave(tx, prepared, actor)),
        }),
      );
      return reply.code(201).send(result.body);
    },
  );

  app.get(
    '/v1/orgs/:orgId/saved-purchases/:purchaseId',
    {
      config: { ...READ, rateLimit: pricedLimit },
      schema: {
        operationId: 'savedPurchase',
        tags,
        params: PurchaseParams,
        response: { 200: DetailDto },
      },
    },
    async (request) => {
      const { orgId, purchaseId } = request.params;
      return detailOut(await purchases.detail(orgId, purchaseId, memberOf(request)));
    },
  );

  app.post(
    '/v1/orgs/:orgId/saved-purchases/:purchaseId/revisions',
    {
      config: { ...PREPARE, rateLimit: pricedLimit },
      schema: {
        operationId: 'revisePurchase',
        tags,
        params: PurchaseParams,
        headers: IdempotencyHeaders,
        /**
         * P7: its preparer's cart saved again as the next revision; a handoff of the one before
         * is undone. 403 `NOT_PREPARER`; 409 `PURCHASE_CHANGED`, `INVALID_TRANSITION` (taken or
         * withdrawn); 422 as when saving.
         */
        body: z.object({ revision: Revision, note: Note.optional() }),
        response: { 201: PurchaseDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const { orgId, purchaseId } = request.params;
      const scope = `revisePurchase:${purchaseId}:${actor.id}`;
      const key = idempotencyKeyOf(request);
      const replayed = await storedResult<z.infer<typeof PurchaseDto>>(db, {
        scope,
        key,
        request: request.body,
      });
      if (replayed) return reply.code(201).send(replayed.body);
      const prepared = await purchases.prepareRevision(
        orgId,
        purchaseId,
        request.body,
        memberOf(request),
      );
      const result = await idempotent(
        db,
        { scope, key, request: request.body, clock },
        async (tx) => ({
          status: 201,
          body: purchaseOut(await purchases.commitRevision(tx, prepared, actor)),
        }),
      );
      return reply.code(201).send(result.body);
    },
  );

  app.post(
    '/v1/orgs/:orgId/saved-purchases/:purchaseId/handoff',
    {
      config: PREPARE,
      schema: {
        operationId: 'handPurchaseOn',
        tags,
        params: PurchaseParams,
        /**
         * P7: its preparer hands the revision they see to those who place the business's
         * purchases. 403 `NOT_PREPARER`; 409 `PURCHASE_CHANGED`, `INVALID_TRANSITION`.
         */
        body: z.object({ revision: Revision }),
        response: { 200: PurchaseDto },
      },
    },
    async (request) => {
      const { orgId, purchaseId } = request.params;
      return purchaseOut(
        await purchases.handOn(
          orgId,
          purchaseId,
          request.body.revision,
          memberOf(request),
          actorOf(request),
        ),
      );
    },
  );

  app.post(
    '/v1/orgs/:orgId/saved-purchases/:purchaseId/take',
    {
      config: { ...PLACE, rateLimit: pricedLimit },
      schema: {
        operationId: 'takePurchase',
        tags,
        params: PurchaseParams,
        headers: IdempotencyHeaders,
        /**
         * P8, P9: the revision the member saw into their own cart, now bought for the business,
         * each line at the site's offer now with the BOQ rows it carries; lines and rows that
         * cannot come are named. 409 `PURCHASE_CHANGED`, `PURCHASE_NOT_HANDED`,
         * `NOTHING_TO_TAKE`; 422 `CONTEXT_INVALID`, `BUYER_NOT_VERIFIED`.
         */
        body: z.object({ revision: Revision }),
        response: { 200: TakenDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const member = memberOf(request);
      const { orgId, purchaseId } = request.params;
      const scope = `takePurchase:${purchaseId}:${actor.id}`;
      const key = idempotencyKeyOf(request);
      const replayed = await storedResult<z.infer<typeof TakenDto>>(db, {
        scope,
        key,
        request: request.body,
      });
      if (replayed) return replayed.body;
      const prepared = await purchases.prepareTake(
        orgId,
        purchaseId,
        request.body.revision,
        member,
        memberOrgIds(request),
      );
      const result = await idempotent(
        db,
        { scope, key, request: request.body, clock },
        async (tx) => {
          const taken = await purchases.commitTake(tx, prepared, member, actor);
          return { status: 200, body: { ...taken, purchase: purchaseOut(taken.purchase) } };
        },
      );
      return result.body;
    },
  );

  app.post(
    '/v1/orgs/:orgId/saved-purchases/:purchaseId/return',
    {
      config: PLACE,
      schema: {
        operationId: 'returnPurchase',
        tags,
        params: PurchaseParams,
        /**
         * P7: sent back to its preparer with why. 409 `PURCHASE_CHANGED`, `INVALID_TRANSITION`
         * (it is not handed on).
         */
        body: z.object({ revision: Revision, note: Note }),
        response: { 200: PurchaseDto },
      },
    },
    async (request) => {
      const { orgId, purchaseId } = request.params;
      return purchaseOut(
        await purchases.giveBack(orgId, purchaseId, request.body, actorOf(request)),
      );
    },
  );

  app.post(
    '/v1/orgs/:orgId/saved-purchases/:purchaseId/withdraw',
    {
      config: PREPARE,
      schema: {
        operationId: 'withdrawPurchase',
        tags,
        params: PurchaseParams,
        /**
         * P7: ended by its preparer, or by a member who places the business's purchases. 403
         * `NOT_PREPARER`; 409 `INVALID_TRANSITION` (it was taken).
         */
        response: { 200: PurchaseDto },
      },
    },
    async (request) => {
      const { orgId, purchaseId } = request.params;
      return purchaseOut(
        await purchases.withdraw(orgId, purchaseId, memberOf(request), actorOf(request)),
      );
    },
  );
}
