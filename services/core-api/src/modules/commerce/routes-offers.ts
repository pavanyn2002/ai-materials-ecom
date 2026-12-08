// Offers, locations and stock routes (docs/design/offers.md §4): the seller's own (what Seller Hub,
// R1-30, builds on) and Ops' on any seller's behalf (O9). Reads take `org:orders:read` as the price
// list's did; changes take `org:offers:manage` (Q9). A seller's reasoned stock adjustments and its
// connectors' last runs (§3.1, TD-08a) are the seller's own.
import { idempotent, storedResult } from '@platform/db-kit';
import { IdempotencyHeaders, idempotencyKeyOf, type ZodApp } from '@platform/http';
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { z } from 'zod';
import { actorOf, Id } from './dto';
import type { Locations } from './locations';
import {
  AdjustmentBody,
  LocationChangeBody,
  LocationDto,
  locationOut,
  MovementDto,
  movementOut,
  NewLocationBody,
  OfferBody,
  OfferDto,
  offersOut,
  offerViews,
  shownOf,
  staleOut,
  StaleTermDto,
  StockSyncDto,
  stockSyncOut,
  SyncBody,
  SyncDto,
  termsOf,
} from './offer-dto';
import { OFFERS_SHOWN, type Offers } from './offers';
import type { CommercePorts } from './ports';
import type { Offer } from './schema';
import type { Stock } from './stock';
import type { StockSyncs } from './stock-syncs';
import type { SettingsReader } from '../settings';

const ORG_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const ORG_OFFERS = { auth: { permission: 'org:offers:manage', orgScoped: true } } as const;
const READ = { auth: { permission: 'commerce:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'commerce:manage', kinds: ['staff'] } } as const;
const tags = ['offers'];

const OrgParams = z.object({ orgId: Id('org') });
const OrgLocationParams = OrgParams.extend({ locationId: Id('slo') });
const OrgOfferParams = OrgParams.extend({ offerId: Id('cpi') });
const OffersQuery = z.object({
  locationId: Id('slo').optional(),
  lowStock: z.enum(['true', 'false']).optional(),
});
const Seller = { sellerOrgId: Id('org') };

const SavedDto = z.object({
  offer: OfferDto,
  outcome: z.enum(['created', 'updated', 'unchanged']),
  /** §3.1 (TD-08a): a count older than the offer's stock, kept out; the rest was saved. */
  stale: z.array(StaleTermDto),
});
const OffersDto = z.object({ offers: z.array(OfferDto) });
/**
 * A seller's own offers by pages (offers.md §4): `cursor` is the `nextCursor` of the page before,
 * which is null on the last page, so a seller with more than one page's offers sees them all.
 */
const OffersPageQuery = OffersQuery.extend({
  cursor: z
    .string()
    .regex(/^[0-9]{1,7}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(OFFERS_SHOWN).optional(),
});
const OffersPageDto = OffersDto.extend({ nextCursor: z.string().nullable() });
const LocationsDto = z.object({ locations: z.array(LocationDto) });
const MovementsDto = z.object({ movements: z.array(MovementDto) });
/** §3.1: the adjustment's movement, and `stale_ignored` for a count older than the offer's. */
const AdjustedDto = z.object({
  offer: OfferDto,
  movement: MovementDto,
  outcome: z.enum(['applied', 'stale_ignored']),
});
const StockSyncsDto = z.object({ syncs: z.array(StockSyncDto) });

/** A date given in the request, as the services take it. */
const dateOf = (iso: string | undefined) => (iso === undefined ? undefined : new Date(iso));

export interface OfferRouteDeps {
  db: Db;
  offers: Offers;
  locations: Locations;
  stock: Stock;
  syncs: StockSyncs;
  ports: CommercePorts;
  clock: Clock;
  /** The stock freshness limits each offer is read under (§3.1, TD-08b). */
  settings: SettingsReader;
}

export function registerOfferRoutes(app: ZodApp, deps: OfferRouteDeps): void {
  const { offers, locations, stock } = deps;
  const out = (rows: readonly Offer[]) => offersOut(rows, deps);
  const one = async (row: Offer) => (await out([row]))[0]!;

  // The seller's own.
  app.get(
    '/v1/orgs/:orgId/locations',
    {
      config: ORG_READ,
      schema: {
        operationId: 'sellerLocations',
        tags,
        params: OrgParams,
        response: { 200: LocationsDto },
      },
    },
    async (request) => ({
      locations: (await locations.list(request.params.orgId)).map(locationOut),
    }),
  );

  app.post(
    '/v1/orgs/:orgId/locations',
    {
      config: ORG_OFFERS,
      schema: {
        operationId: 'createSellerLocation',
        tags,
        params: OrgParams,
        body: NewLocationBody,
        response: { 201: LocationDto },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          locationOut(await locations.create(request.params.orgId, request.body, actorOf(request))),
        ),
  );

  app.put(
    '/v1/orgs/:orgId/locations/:locationId',
    {
      config: ORG_OFFERS,
      schema: {
        operationId: 'updateSellerLocation',
        tags,
        params: OrgLocationParams,
        body: LocationChangeBody,
        response: { 200: LocationDto },
      },
    },
    async (request) =>
      locationOut(
        await locations.update(
          request.params.orgId,
          request.params.locationId,
          request.body,
          actorOf(request),
        ),
      ),
  );

  app.get(
    '/v1/orgs/:orgId/offers',
    {
      config: ORG_READ,
      schema: {
        operationId: 'sellerOffers',
        tags,
        params: OrgParams,
        querystring: OffersPageQuery,
        response: { 200: OffersPageDto },
      },
    },
    async (request) => {
      const offset = Number(request.query.cursor ?? 0);
      const size = request.query.limit ?? OFFERS_SHOWN;
      // One more than the page, to know whether another follows.
      const rows = await offers.list({
        sellerOrgId: request.params.orgId,
        locationId: request.query.locationId,
        lowStock: request.query.lowStock === 'true',
        offset,
        limit: size + 1,
      });
      return {
        offers: await out(rows.slice(0, size)),
        nextCursor: rows.length > size ? String(offset + size) : null,
      };
    },
  );

  app.put(
    '/v1/orgs/:orgId/offers',
    {
      config: ORG_OFFERS,
      schema: {
        operationId: 'saveSellerOffer',
        tags,
        params: OrgParams,
        body: OfferBody,
        response: { 200: SavedDto },
      },
    },
    async (request) => {
      const { variantId, locationId, stockShown, shownAt, ...terms } = request.body;
      const saved = await offers.save(
        request.params.orgId,
        { variantId, locationId, terms: termsOf(terms) },
        actorOf(request),
        shownOf({ stockShown, shownAt }),
      );
      return {
        offer: await one(saved.offer),
        outcome: saved.outcome,
        stale: saved.stale.map(staleOut),
      };
    },
  );

  app.post(
    '/v1/orgs/:orgId/offers/sync',
    {
      config: ORG_OFFERS,
      schema: {
        operationId: 'syncSellerOffers',
        tags,
        params: OrgParams,
        body: SyncBody,
        response: { 200: SyncDto },
      },
    },
    async (request) => ({
      results: await offers.sync(
        request.params.orgId,
        request.body.csv,
        request.body.dryRun,
        actorOf(request),
        dateOf(request.body.observedAt),
      ),
    }),
  );

  app.post(
    '/v1/orgs/:orgId/offers/:offerId/adjustments',
    {
      config: ORG_OFFERS,
      schema: {
        operationId: 'adjustSellerStock',
        tags,
        headers: IdempotencyHeaders,
        params: OrgOfferParams,
        /**
         * §3.1: 422 `ADJUSTMENT_INVALID`; 409 `STOCK_UNTRACKED`, `STOCK_BELOW_RESERVED`. A count
         * older than the offer's stock is recorded and answered `stale_ignored`.
         */
        body: AdjustmentBody,
        response: { 200: AdjustedDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const { orgId, offerId } = request.params;
      // A retried adjustment (a lost answer, a double tap) moves stock once (ADR-0023).
      const scope = `adjustSellerStock:${orgId}`;
      const key = idempotencyKeyOf(request);
      const ask = { offerId, ...request.body };
      const earlier = await storedResult<z.infer<typeof AdjustedDto>>(deps.db, {
        scope,
        key,
        request: ask,
      });
      if (earlier) return earlier.body;
      // Every read before the transaction (§3.1): it never waits on the pool holding a row lock.
      // Another seller's offer is absent here and again under the lock.
      const view = await offerViews([await offers.ofSeller(orgId, offerId)], deps);
      const adjustment = { ...request.body, observedAt: dateOf(request.body.observedAt) };
      const result = await idempotent(
        deps.db,
        { scope, key, request: ask, clock: deps.clock },
        async (tx) => {
          const done = await stock.adjustIn(tx, orgId, offerId, adjustment, actor);
          const body = {
            offer: view(done.offer),
            movement: movementOut(done.movement),
            outcome: done.outcome,
          };
          return { status: 200, body };
        },
      );
      return result.body;
    },
  );

  app.get(
    '/v1/orgs/:orgId/stock/syncs',
    {
      config: ORG_READ,
      schema: {
        operationId: 'sellerStockSyncs',
        tags,
        params: OrgParams,
        response: { 200: StockSyncsDto },
      },
    },
    async (request) => ({
      syncs: (await deps.syncs.list(request.params.orgId)).map(stockSyncOut),
    }),
  );

  app.get(
    '/v1/orgs/:orgId/offers/:offerId/movements',
    {
      config: ORG_READ,
      schema: {
        operationId: 'sellerOfferMovements',
        tags,
        params: OrgOfferParams,
        response: { 200: MovementsDto },
      },
    },
    async (request) => {
      const offer = await offers.ofSeller(request.params.orgId, request.params.offerId);
      return { movements: (await stock.movements(offer.id)).map(movementOut) };
    },
  );

  // Ops, for any seller.
  app.get(
    '/admin/commerce/locations',
    {
      config: READ,
      schema: {
        operationId: 'adminLocations',
        tags,
        querystring: z.object(Seller),
        response: { 200: LocationsDto },
      },
    },
    async (request) => ({
      locations: (await locations.list(request.query.sellerOrgId)).map(locationOut),
    }),
  );

  app.post(
    '/admin/commerce/locations',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminCreateLocation',
        tags,
        body: NewLocationBody.extend(Seller),
        response: { 201: LocationDto },
      },
    },
    async (request, reply) => {
      const { sellerOrgId, ...input } = request.body;
      return reply
        .code(201)
        .send(locationOut(await locations.create(sellerOrgId, input, actorOf(request))));
    },
  );

  app.put(
    '/admin/commerce/locations/:locationId',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminUpdateLocation',
        tags,
        params: z.object({ locationId: Id('slo') }),
        body: LocationChangeBody,
        response: { 200: LocationDto },
      },
    },
    async (request) => {
      const found = (await locations.byIds([request.params.locationId])).get(
        request.params.locationId,
      );
      if (!found) throw new AppError('LOCATION_NOT_FOUND', 404, 'No such location.');
      return locationOut(
        await locations.update(found.sellerOrgId, found.id, request.body, actorOf(request)),
      );
    },
  );

  app.get(
    '/admin/commerce/offers',
    {
      config: READ,
      schema: {
        operationId: 'adminOffers',
        tags,
        querystring: OffersQuery.extend({
          sellerOrgId: Id('org').optional(),
          /** Every seller's offers of a variant (Ops' product page, R1-48). */
          variantId: z
            .union([Id('var'), z.array(Id('var')).max(50)])
            .optional()
            .transform((v) => (v === undefined ? undefined : [v].flat())),
        }),
        response: { 200: OffersDto },
      },
    },
    async (request) => {
      const lowStock = request.query.lowStock === 'true';
      const variantIds = request.query.variantId;
      if (!request.query.sellerOrgId && !lowStock && !variantIds) {
        throw new AppError(
          'VALIDATION_FAILED',
          400,
          'Choose a seller, a variant, or the low-stock list.',
        );
      }
      return {
        offers: await out(
          await offers.list({
            sellerOrgId: request.query.sellerOrgId,
            locationId: request.query.locationId,
            lowStock,
            variantIds,
          }),
        ),
      };
    },
  );

  const OfferParams = z.object({ offerId: Id('cpi') });

  app.post(
    '/admin/commerce/offers/:offerId/block',
    {
      config: MANAGE,
      schema: {
        operationId: 'blockOffer',
        tags,
        params: OfferParams,
        /** M2: why it is taken down; the seller sees it. */
        body: z.object({ reason: z.string().trim().min(3).max(500) }),
        response: { 200: OfferDto },
      },
    },
    async (request) => {
      const row = await offers.block(request.params.offerId, request.body.reason, actorOf(request));
      return (await out([row]))[0]!;
    },
  );

  app.post(
    '/admin/commerce/offers/:offerId/unblock',
    {
      config: MANAGE,
      schema: {
        operationId: 'unblockOffer',
        tags,
        params: OfferParams,
        response: { 200: OfferDto },
      },
    },
    async (request) => {
      const row = await offers.block(request.params.offerId, null, actorOf(request));
      return (await out([row]))[0]!;
    },
  );

  app.put(
    '/admin/commerce/offers',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminSaveOffer',
        tags,
        body: OfferBody.extend(Seller),
        response: { 200: SavedDto },
      },
    },
    async (request) => {
      const { sellerOrgId, variantId, locationId, stockShown, shownAt, ...terms } = request.body;
      const saved = await offers.save(
        sellerOrgId,
        { variantId, locationId, terms: termsOf(terms) },
        actorOf(request),
        shownOf({ stockShown, shownAt }),
      );
      return {
        offer: await one(saved.offer),
        outcome: saved.outcome,
        stale: saved.stale.map(staleOut),
      };
    },
  );

  app.post(
    '/admin/commerce/offers/sync',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminSyncOffers',
        tags,
        body: SyncBody.extend(Seller),
        response: { 200: SyncDto },
      },
    },
    async (request) => ({
      results: await offers.sync(
        request.body.sellerOrgId,
        request.body.csv,
        request.body.dryRun,
        actorOf(request),
        dateOf(request.body.observedAt),
      ),
    }),
  );

  app.get(
    '/admin/commerce/offers/:offerId/movements',
    {
      config: READ,
      schema: {
        operationId: 'adminOfferMovements',
        tags,
        params: z.object({ offerId: Id('cpi') }),
        response: { 200: MovementsDto },
      },
    },
    async (request) => {
      const offer = await offers.get(request.params.offerId);
      return { movements: (await stock.movements(offer.id)).map(movementOut) };
    },
  );
}
