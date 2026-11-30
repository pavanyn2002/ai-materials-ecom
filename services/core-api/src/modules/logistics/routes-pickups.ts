// Pickup codes and vehicle bands (docs/design/pickup-otp.md §4): the seller's staff enter the
// driver's code in Seller Hub, or ask the carrier for a new one; Ops do the same for a seller on
// the phone, and set the weight bands that pick the vehicle.
import type { ZodApp } from '@platform/http';
import type { Clock } from '@platform/kernel';
import { z } from 'zod';
import {
  actorOf,
  Id,
  PickupCodeBody,
  PickupDto,
  pickupOut,
  ShipmentDto,
  shipmentOut,
  VehicleBandsBody,
  VehicleBandsDto,
  VehicleClassDto,
} from './dto';
import { DEFAULT_VEHICLE_BANDS } from './pickup-rules';
import type { Pickups } from './pickups';
import { SHIPMENT_STATUSES } from './rules';
import type { Shipment } from './schema';
import { settingsActorOf } from '../settings';
import type { Settings } from './settings';

/** Any member of the seller: the person at the dock is often not the owner (Q2). */
const ORG_PICKUP = { auth: { permission: 'org:pickups:confirm', orgScoped: true } } as const;
const READ = { auth: { permission: 'logistics:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'logistics:manage', kinds: ['staff'] } } as const;
const tags = ['logistics'];

const OrgParams = z.object({ orgId: Id('org'), id: Id('shp') });
const Params = z.object({ id: Id('shp') });

/** What a seller sees of its own shipment's pickup. */
const SellerPickupDto = z.object({
  shipmentId: z.string(),
  status: z.enum(SHIPMENT_STATUSES),
  vehicleClass: VehicleClassDto.nullable(),
  pickupCode: PickupDto,
});

export function registerPickupRoutes(
  app: ZodApp,
  deps: { clock: Clock; pickups: Pickups; settings: Settings },
): void {
  const { clock, pickups, settings } = deps;
  const sellerOut = (s: Shipment) => ({
    shipmentId: s.id,
    status: s.status,
    vehicleClass: s.vehicleClass,
    pickupCode: pickupOut(s, clock.now()),
  });

  app.post(
    '/v1/orgs/:orgId/shipments/:id/pickup',
    {
      config: ORG_PICKUP,
      schema: {
        operationId: 'confirmSellerPickup',
        tags,
        params: OrgParams,
        body: PickupCodeBody,
        response: { 200: SellerPickupDto },
      },
    },
    async (request) => {
      const { orgId, id } = request.params;
      await pickups.ofSeller(orgId, id);
      return sellerOut(await pickups.confirm(id, request.body.code, actorOf(request)));
    },
  );

  app.post(
    '/v1/orgs/:orgId/shipments/:id/pickup-code',
    {
      config: ORG_PICKUP,
      schema: {
        operationId: 'reissueSellerPickupCode',
        tags,
        params: OrgParams,
        response: { 200: SellerPickupDto },
      },
    },
    async (request) => {
      const { orgId, id } = request.params;
      await pickups.ofSeller(orgId, id);
      return sellerOut(await pickups.reissue(id, actorOf(request)));
    },
  );

  app.post(
    '/admin/logistics/shipments/:id/pickup',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminConfirmPickup',
        tags,
        params: Params,
        body: PickupCodeBody,
        response: { 200: ShipmentDto },
      },
    },
    async (request) =>
      shipmentOut(
        await pickups.confirm(request.params.id, request.body.code, actorOf(request)),
        clock.now(),
      ),
  );

  app.post(
    '/admin/logistics/shipments/:id/pickup-code',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminReissuePickupCode',
        tags,
        params: Params,
        response: { 200: ShipmentDto },
      },
    },
    async (request) =>
      shipmentOut(await pickups.reissue(request.params.id, actorOf(request)), clock.now()),
  );

  const bandsOut = async (bands?: Awaited<ReturnType<Settings['vehicleBands']>>) => {
    const b = bands ?? (await settings.vehicleBands());
    return {
      twoWheelerMaxGrams: b.twoWheelerMaxGrams,
      threeWheelerMaxGrams: b.threeWheelerMaxGrams,
      isDefault: b.isDefault,
      defaults: DEFAULT_VEHICLE_BANDS,
      updatedAt: b.updatedAt?.toISOString() ?? null,
    };
  };

  app.get(
    '/admin/logistics/vehicle-bands',
    {
      config: READ,
      schema: {
        operationId: 'adminVehicleBands',
        tags,
        response: { 200: VehicleBandsDto },
      },
    },
    async () => bandsOut(),
  );

  app.put(
    '/admin/logistics/vehicle-bands',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminSetVehicleBands',
        tags,
        body: VehicleBandsBody,
        response: { 200: VehicleBandsDto },
      },
    },
    async (request) =>
      bandsOut(await settings.setVehicleBands(request.body, settingsActorOf(request))),
  );
}
