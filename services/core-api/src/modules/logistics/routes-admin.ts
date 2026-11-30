// Ops' logistics routes (docs/design/logistics.md §4): serviceability, shipments (the steps
// Commerce's wiring will take, so the plan's verify runs end to end on the mock), the poll for one
// shipment, the holiday list and parcel defaults.
import { IsoDate, type ZodApp } from '@platform/http';
import type { Clock } from '@platform/kernel';
import { z } from 'zod';
import {
  actorOf,
  BookBody,
  CreateBody,
  HolidayDto,
  Id,
  ParcelDefaultDto,
  ParcelSizeBody,
  Pincode,
  ShipmentDetailDto,
  ShipmentDto,
  shipmentDetailOut,
  shipmentOut,
  toInvoice,
} from './dto';
import type { LogisticsPorts } from './ports';
import type { Quotes } from './quotes';
import { SHIPMENT_STATUSES } from './rules';
import type { Settings } from './settings';
import type { Shipments } from './shipments';
import type { Tracking } from './tracking';
import { placeFilterOf } from '../cities';

const READ = { auth: { permission: 'logistics:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'logistics:manage', kinds: ['staff'] } } as const;
const tags = ['logistics'];
const Params = z.object({ id: Id('shp') });
const Reason = z.string().trim().min(3).max(500);

export interface AdminRouteDeps {
  clock: Clock;
  quotes: Quotes;
  shipments: Shipments;
  tracking: Tracking;
  settings: Settings;
  ports: LogisticsPorts;
}

export function registerLogisticsAdminRoutes(app: ZodApp, deps: AdminRouteDeps): void {
  const { clock, quotes, shipments, tracking, settings, ports } = deps;
  const detail = async (id: string) => {
    const shipment = await shipments.get(id);
    const [timeline, urls] = await Promise.all([
      shipments.timeline(id),
      ports.fileUrls(shipment.podPhotoIds),
    ]);
    return shipmentDetailOut(shipment, timeline, urls, clock.now());
  };

  app.get(
    '/admin/logistics/serviceability',
    {
      config: READ,
      schema: {
        operationId: 'adminLogisticsServiceability',
        tags,
        querystring: z.object({ pickupPincode: Pincode, deliveryPincode: Pincode }),
        response: {
          200: z.object({ serviceable: z.boolean(), transitDays: z.number().int().nullable() }),
        },
      },
    },
    async (request) =>
      quotes.serviceability(request.query.pickupPincode, request.query.deliveryPincode),
  );

  app.get(
    '/admin/logistics/shipments',
    {
      config: READ,
      schema: {
        operationId: 'adminShipments',
        tags,
        querystring: z.object({
          status: z.enum(SHIPMENT_STATUSES).optional(),
          referenceId: z.string().max(64).optional(),
        }),
        response: { 200: z.object({ shipments: z.array(ShipmentDto) }) },
      },
    },
    async (request) => ({
      shipments: (await shipments.list(request.query, placeFilterOf(request))).map((s) =>
        shipmentOut(s, clock.now()),
      ),
    }),
  );

  app.get(
    '/admin/logistics/shipments/:id',
    {
      config: READ,
      schema: {
        operationId: 'adminShipment',
        tags,
        params: Params,
        response: { 200: ShipmentDetailDto },
      },
    },
    async (request) => detail(request.params.id),
  );

  app.post(
    '/admin/logistics/shipments',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminCreateShipment',
        tags,
        body: CreateBody,
        response: { 200: ShipmentDetailDto },
      },
    },
    async (request) => {
      const body = request.body;
      const shipment = await shipments.create(
        {
          ...body,
          declaredValuePaise: BigInt(body.declaredValuePaise),
          leadDays: body.leadDays,
        },
        actorOf(request),
      );
      return detail(shipment.id);
    },
  );

  app.post(
    '/admin/logistics/shipments/:id/book',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminBookShipment',
        tags,
        params: Params,
        body: BookBody,
        response: { 200: ShipmentDetailDto },
      },
    },
    async (request) => {
      const { ewayBillNumber, invoice } = request.body;
      await shipments.book(
        request.params.id,
        { ewayBillNumber, invoice: invoice && toInvoice(invoice) },
        actorOf(request),
      );
      return detail(request.params.id);
    },
  );

  app.post(
    '/admin/logistics/shipments/:id/cancel',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminCancelShipment',
        tags,
        params: Params,
        body: z.object({ reason: Reason }),
        response: { 200: ShipmentDetailDto },
      },
    },
    async (request) => {
      await shipments.cancel(request.params.id, request.body.reason, actorOf(request));
      return detail(request.params.id);
    },
  );

  app.post(
    '/admin/logistics/shipments/:id/poll',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminPollShipment',
        tags,
        params: Params,
        response: { 200: ShipmentDetailDto },
      },
    },
    async (request) => {
      await tracking.poll(await shipments.get(request.params.id));
      return detail(request.params.id);
    },
  );

  app.get(
    '/admin/logistics/holidays',
    {
      config: READ,
      schema: {
        operationId: 'adminLogisticsHolidays',
        tags,
        querystring: z.object({ year: z.coerce.number().int().min(2020).max(2100) }),
        response: { 200: z.object({ holidays: z.array(HolidayDto) }) },
      },
    },
    async (request) => ({
      holidays: (await settings.holidays(request.query.year)).map((h) => ({
        date: h.date,
        name: h.name,
        updatedAt: h.updatedAt.toISOString(),
      })),
    }),
  );

  app.put(
    '/admin/logistics/holidays/:date',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminSetLogisticsHoliday',
        tags,
        params: z.object({ date: IsoDate }),
        body: z.object({ name: z.string().trim().min(2).max(100) }),
        response: { 200: HolidayDto },
      },
    },
    async (request) => {
      const h = await settings.setHoliday(request.params.date, request.body.name, actorOf(request));
      return { date: h.date, name: h.name, updatedAt: h.updatedAt.toISOString() };
    },
  );

  app.delete(
    '/admin/logistics/holidays/:date',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminRemoveLogisticsHoliday',
        tags,
        params: z.object({ date: IsoDate }),
        response: { 200: z.object({ removed: z.literal(true) }) },
      },
    },
    async (request) => {
      await settings.removeHoliday(request.params.date, actorOf(request));
      return { removed: true as const };
    },
  );

  app.get(
    '/admin/logistics/parcel-defaults',
    {
      config: READ,
      schema: {
        operationId: 'adminParcelDefaults',
        tags,
        response: { 200: z.object({ defaults: z.array(ParcelDefaultDto) }) },
      },
    },
    async () => ({
      defaults: (await settings.parcelDefaults()).map((d) => ({
        categoryId: d.categoryId,
        weightGrams: d.weightGrams,
        lengthMm: d.lengthMm,
        widthMm: d.widthMm,
        heightMm: d.heightMm,
        updatedAt: d.updatedAt.toISOString(),
      })),
    }),
  );

  app.put(
    '/admin/logistics/parcel-defaults/:categoryId',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminSetParcelDefault',
        tags,
        params: z.object({ categoryId: Id('cat') }),
        body: ParcelSizeBody,
        response: { 200: ParcelDefaultDto },
      },
    },
    async (request) => {
      const d = await settings.setParcelDefault(
        request.params.categoryId,
        request.body,
        actorOf(request),
      );
      return {
        categoryId: d.categoryId,
        weightGrams: d.weightGrams,
        lengthMm: d.lengthMm,
        widthMm: d.widthMm,
        heightMm: d.heightMm,
        updatedAt: d.updatedAt.toISOString(),
      };
    },
  );
}
