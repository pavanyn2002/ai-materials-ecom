// The POS's routes (docs/design/seller-pos.md §4): every one org-scoped to the seller (P9); the
// counter takes `org:pos:sell` (owners and members), setting up takes `org:pos:manage` (owners).
import { requirePrincipal } from '@platform/authz';
import { IsoDate, type FastifyRequest, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { PosBills } from './bills';
import type { PosDevices } from './devices';
import {
  BillDetailDto,
  BillDto,
  billOut,
  BillParams,
  BlockDto,
  blockOut,
  BlockParams,
  DayEndDto,
  dayEndOut,
  DeviceDetailDto,
  DeviceDto,
  deviceOut,
  DeviceParams,
  GstReportDto,
  gstOut,
  headingOut,
  Id,
  ItemDto,
  itemOut,
  locationOut,
  Month,
  OrgParams,
  PosDto,
  ReturnBody,
  ReturnDto,
  returnOut,
  SettingsBody,
  SettingsDto,
  SettleBody,
  SyncBody,
  SyncResultDto,
} from './dto';
import type { Actor, PosPorts } from './ports';
import type { PosReports } from './reports';

const SELL = { auth: { permission: 'org:pos:sell', orgScoped: true } } as const;
const MANAGE = { auth: { permission: 'org:pos:manage', orgScoped: true } } as const;
const tags = ['pos'];

export interface PosRouteDeps {
  devices: PosDevices;
  bills: PosBills;
  reports: PosReports;
  ports: PosPorts;
  clock: { now(): Date };
}

const actorOf = (request: FastifyRequest): Actor => {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 403, 'The counter is for people.');
  return { type: 'user', id: principal.userId, requestId: request.id };
};

export function registerPosRoutes(app: ZodApp, deps: PosRouteDeps): void {
  const { devices, bills, reports, ports } = deps;
  const detail = async (orgId: string, deviceId: string) => {
    const { device, blocks } = await devices.get(orgId, deviceId);
    return {
      ...deviceOut(device, blocks),
      location: locationOut(await ports.location(orgId, device.locationId)),
    };
  };

  app.get(
    '/v1/orgs/:orgId/pos',
    {
      config: SELL,
      schema: { operationId: 'sellerPos', tags, params: OrgParams, response: { 200: PosDto } },
    },
    async (request) => {
      const { orgId } = request.params;
      const [settings, heading, list] = await Promise.all([
        devices.settingsOf(orgId),
        ports.seller(orgId),
        devices.list(orgId),
      ]);
      return {
        settings,
        heading: headingOut(heading),
        devices: list.map(({ device, blocks }) => deviceOut(device, blocks)),
      };
    },
  );

  app.put(
    '/v1/orgs/:orgId/pos/settings',
    {
      config: MANAGE,
      schema: {
        operationId: 'savePosSettings',
        tags,
        params: OrgParams,
        body: SettingsBody,
        response: { 200: SettingsDto },
      },
    },
    async (request) => devices.saveSettings(request.params.orgId, request.body, actorOf(request)),
  );

  app.post(
    '/v1/orgs/:orgId/pos/devices',
    {
      config: MANAGE,
      schema: {
        operationId: 'registerPosDevice',
        tags,
        params: OrgParams,
        body: z.object({ locationId: Id('slo'), name: z.string().max(60) }),
        response: { 201: DeviceDetailDto },
      },
    },
    async (request, reply) => {
      const device = await devices.register(request.params.orgId, request.body, actorOf(request));
      return reply.code(201).send(await detail(request.params.orgId, device.id));
    },
  );

  app.get(
    '/v1/orgs/:orgId/pos/devices/:deviceId',
    {
      config: SELL,
      schema: {
        operationId: 'posDevice',
        tags,
        params: DeviceParams,
        response: { 200: DeviceDetailDto },
      },
    },
    async (request) => detail(request.params.orgId, request.params.deviceId),
  );

  app.post(
    '/v1/orgs/:orgId/pos/devices/:deviceId/retire',
    {
      config: MANAGE,
      schema: {
        operationId: 'retirePosDevice',
        tags,
        params: DeviceParams,
        response: { 200: DeviceDto },
      },
    },
    async (request) => {
      const { orgId, deviceId } = request.params;
      await devices.retire(orgId, deviceId, actorOf(request));
      const { device, blocks } = await devices.get(orgId, deviceId);
      return deviceOut(device, blocks);
    },
  );

  app.post(
    '/v1/orgs/:orgId/pos/devices/:deviceId/blocks',
    {
      config: SELL,
      schema: {
        operationId: 'drawPosBlock',
        tags,
        params: DeviceParams,
        response: { 201: BlockDto },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          blockOut(
            await devices.draw(request.params.orgId, request.params.deviceId, actorOf(request)),
          ),
        ),
  );

  app.post(
    '/v1/orgs/:orgId/pos/blocks/:blockId/close',
    {
      config: MANAGE,
      schema: {
        operationId: 'closePosBlock',
        tags,
        params: BlockParams,
        response: { 200: BlockDto },
      },
    },
    async (request) => {
      const block = await devices.close(
        request.params.orgId,
        request.params.blockId,
        actorOf(request),
      );
      const [view] = await devices.withProgress([block]);
      return blockOut(view!);
    },
  );

  app.get(
    '/v1/orgs/:orgId/pos/catalogue',
    {
      config: SELL,
      schema: {
        operationId: 'posCatalogue',
        tags,
        params: OrgParams,
        querystring: z.object({ locationId: Id('slo') }),
        response: { 200: z.object({ at: z.iso.datetime(), items: z.array(ItemDto) }) },
      },
    },
    async (request) => {
      const { orgId } = request.params;
      const location = await ports.location(orgId, request.query.locationId);
      if (!location) throw new AppError('LOCATION_NOT_FOUND', 404, 'No such location.');
      const at = deps.clock.now();
      return {
        at: at.toISOString(),
        items: (await ports.items(orgId, location.id, at)).map(itemOut),
      };
    },
  );

  app.post(
    '/v1/orgs/:orgId/pos/devices/:deviceId/sync',
    {
      config: SELL,
      schema: {
        operationId: 'syncPosBills',
        tags,
        params: DeviceParams,
        body: SyncBody,
        response: { 200: z.object({ results: z.array(SyncResultDto), device: DeviceDto }) },
      },
    },
    async (request) => {
      const { orgId, deviceId } = request.params;
      const synced = await bills.sync(
        orgId,
        deviceId,
        request.body.bills.map((b) => ({ ...b, customer: b.customer ?? {} })),
        actorOf(request),
      );
      return {
        results: synced.results.map((r) => ({
          clientId: r.clientId,
          number: r.number,
          outcome: r.outcome,
          billId: 'billId' in r ? r.billId : null,
          code: 'code' in r ? r.code : null,
          message: 'message' in r ? r.message : null,
        })),
        device: deviceOut(synced.device, synced.blocks),
      };
    },
  );

  app.get(
    '/v1/orgs/:orgId/pos/bills',
    {
      config: SELL,
      schema: {
        operationId: 'posBills',
        tags,
        params: OrgParams,
        querystring: z.object({
          date: IsoDate.optional(),
          locationId: Id('slo').optional(),
          number: z.string().max(20).optional(),
        }),
        response: { 200: z.object({ bills: z.array(BillDto) }) },
      },
    },
    async (request) => {
      if (!request.query.date && !request.query.number) {
        throw new AppError('VALIDATION_FAILED', 400, 'Choose a day or a bill number.');
      }
      return { bills: (await bills.list(request.params.orgId, request.query)).map(billOut) };
    },
  );

  app.get(
    '/v1/orgs/:orgId/pos/bills/:billId',
    {
      config: SELL,
      schema: {
        operationId: 'posBill',
        tags,
        params: BillParams,
        response: { 200: BillDetailDto },
      },
    },
    async (request) => {
      const { bill, returns } = await reports.bill(request.params.orgId, request.params.billId);
      return { ...billOut(bill), returns: returns.map(returnOut) };
    },
  );

  app.post(
    '/v1/orgs/:orgId/pos/bills/:billId/returns',
    {
      config: SELL,
      schema: {
        operationId: 'returnPosBill',
        tags,
        params: BillParams,
        body: ReturnBody,
        response: { 201: z.object({ bill: BillDto, return: ReturnDto }) },
      },
    },
    async (request, reply) => {
      const done = await bills.returnGoods(
        request.params.orgId,
        request.params.billId,
        request.body,
        actorOf(request),
      );
      return reply.code(201).send({ bill: billOut(done.bill), return: returnOut(done.return) });
    },
  );

  app.post(
    '/v1/orgs/:orgId/pos/bills/:billId/credit/settle',
    {
      config: SELL,
      schema: {
        operationId: 'settlePosCredit',
        tags,
        params: BillParams,
        body: SettleBody,
        response: { 200: BillDto },
      },
    },
    async (request) =>
      billOut(
        await bills.settleCredit(
          request.params.orgId,
          request.params.billId,
          request.body,
          actorOf(request),
        ),
      ),
  );

  app.get(
    '/v1/orgs/:orgId/pos/credit',
    {
      config: SELL,
      schema: {
        operationId: 'posCreditBook',
        tags,
        params: OrgParams,
        response: { 200: z.object({ bills: z.array(BillDto) }) },
      },
    },
    async (request) => ({ bills: (await bills.credit(request.params.orgId)).map(billOut) }),
  );

  app.get(
    '/v1/orgs/:orgId/pos/day-end',
    {
      config: SELL,
      schema: {
        operationId: 'posDayEnd',
        tags,
        params: OrgParams,
        querystring: z.object({ date: IsoDate, locationId: Id('slo').optional() }),
        response: { 200: DayEndDto },
      },
    },
    async (request) =>
      dayEndOut(
        await reports.dayEnd(request.params.orgId, request.query.date, request.query.locationId),
      ),
  );

  app.get(
    '/v1/orgs/:orgId/pos/gst-report',
    {
      config: MANAGE,
      schema: {
        operationId: 'posGstReport',
        tags,
        params: OrgParams,
        querystring: z.object({ month: Month }),
        response: { 200: GstReportDto },
      },
    },
    async (request) => gstOut(await reports.gst(request.params.orgId, request.query.month)),
  );
}
