// Need-by schedules over HTTP (docs/design/need-by.md §4; plan TD-23): a business's members
// read its BOQ's schedule (order-by dates worked back from need-by dates, each part disclosed, the
// lead time's source, the risk and the next action, the history of moved dates, the open alerts);
// members who prepare its purchases set the city and the dates; and the business's open alerts
// across its BOQs, its workspace when a message did not reach anyone. A BOQ's access is B11's: any
// other buyer's BOQ is 404.
import type { ZodApp } from '@platform/http';
import { z } from 'zod';
import { BOQ_ROWS_CEILING } from './boq-rules';
import { actorOf, Id, When } from './dto';
import { withAccess } from './routes-boqs';
import type { JudgedRow } from './schedule-judge';
import {
  ALERT_KINDS,
  MAX_SCHEDULE_REASON,
  NEXT_ACTIONS,
  SCHEDULE_RISKS,
  SCHEDULE_STATES,
  type ScheduleRisk,
} from './schedule-rules';
import type { Schedules } from './schedules';
import { STOCK_FRESHNESS } from './stock-rules';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const READ = {
  auth: { permission: 'org:purchases:read', kinds: ['user'], orgScoped: true },
} as const;
const tags = ['boq-schedules'];
const Day = z.iso.date();

const BoqParams = z.object({ id: Id('boq') });

const WorkingDto = z.object({
  approvalDays: z.number().int(),
  leadDays: z.number().int(),
  transitDays: z.number().int(),
  unloadingDays: z.number().int(),
  inspectionDays: z.number().int(),
  totalDays: z.number().int(),
});

const LeadDto = z.object({
  /** The offer the lead time is read from: the buy box's winner for the row today. */
  offerId: z.string(),
  leadDays: z.number().int(),
  transitDays: z.number().int(),
  /** TD-08: shown, never a reservation; a stale count is confirmed by the seller on acceptance. */
  stockFreshness: z.enum(STOCK_FRESHNESS),
  stockCountedOn: Day.nullable(),
});

const RowDto = z.object({
  rowNo: z.number().int(),
  item: z.string(),
  size: z.string().nullable(),
  room: z.string().nullable(),
  /** The quantity it buys in the selling unit (B4); null while it waits for review. */
  quantity: z.number().int().nullable(),
  state: z.enum(SCHEDULE_STATES),
  needBy: Day.nullable(),
  /** The member responsible for the row: the one who set its date. */
  purchaserId: z.string().nullable(),
  orderBy: Day.nullable(),
  /** The order-by date last judged, when it has moved since (a lead time changed). */
  previousOrderBy: Day.nullable(),
  working: WorkingDto.nullable(),
  lead: LeadDto.nullable(),
  /** Why there is no lead time: no product chosen, or no seller delivering it to the city. */
  noLeadTime: z.enum(['not_matched', 'no_offer']).nullable(),
  risk: z.enum(SCHEDULE_RISKS),
  nextAction: z.enum(NEXT_ACTIONS),
});

const ChangeDto = z.object({
  rowNo: z.number().int(),
  /** `need_by`: a member's; `order_by`: found moved when judged, with its working days. */
  kind: z.enum(['need_by', 'order_by']),
  before: Day.nullable(),
  after: Day.nullable(),
  reason: z.string().nullable(),
  daysBefore: z.number().int().nullable(),
  daysAfter: z.number().int().nullable(),
  /** The member; null for the system's. */
  actorId: z.string().nullable(),
  changedAt: When,
});

const AlertDto = z.object({
  id: z.string(),
  rowNo: z.number().int(),
  kind: z.enum(ALERT_KINDS),
  needBy: Day,
  orderBy: Day.nullable(),
  raisedOn: Day,
});

const ScheduleDto = z.object({
  boqId: z.string(),
  name: z.string(),
  buyerOrgId: z.string(),
  procurementContextId: z.string().nullable(),
  /** The IST date the schedule is judged on. */
  today: Day,
  /** Null until a member sets the first dates. */
  schedule: z
    .object({
      city: z.string(),
      version: z.number().int(),
      updatedAt: When,
      checkedAt: When.nullable(),
    })
    .nullable(),
  /** The buffers in force, in working days (settings `commerce.schedule.*`). */
  buffers: z.object({
    approvalDays: z.number().int(),
    unloadingDays: z.number().int(),
    inspectionDays: z.number().int(),
    atRiskDays: z.number().int(),
  }),
  /** Rows by what their dates say today. */
  counts: z.object({
    overdue: z.number().int(),
    atRisk: z.number().int(),
    leadTimeUnknown: z.number().int(),
    onTrack: z.number().int(),
    noDate: z.number().int(),
  }),
  rows: z.array(RowDto),
  changes: z.array(ChangeDto),
  alerts: z.array(AlertDto),
});

const PLANNING: ReadonlySet<ScheduleRisk> = new Set(['overdue', 'at_risk', 'on_track']);

const rowOut = (r: JudgedRow): z.infer<typeof RowDto> => {
  const planned = r.need?.plannedOrderBy ?? null;
  return {
    rowNo: r.row.rowNo,
    item: r.row.item,
    size: r.row.size,
    room: r.row.room,
    quantity: r.row.match.status === 'matched' ? r.row.cartQuantity : null,
    state: r.state,
    needBy: r.need?.needBy ?? null,
    purchaserId: r.need?.purchaserId ?? null,
    orderBy: r.orderBy,
    previousOrderBy:
      PLANNING.has(r.risk) && planned !== null && planned !== r.orderBy ? planned : null,
    working: r.working,
    lead: typeof r.lead === 'object' ? r.lead : null,
    noLeadTime: typeof r.lead === 'string' && r.risk === 'lead_time_unknown' ? r.lead : null,
    risk: r.risk,
    nextAction: r.nextAction,
  };
};

const countOf = (rows: readonly JudgedRow[], risk: ScheduleRisk) =>
  rows.filter((r) => r.risk === risk).length;

type Read = Awaited<ReturnType<Schedules['view']>>;

const scheduleOut = ({
  boq,
  schedule,
  judged,
  changes,
  alerts,
}: Read): z.infer<typeof ScheduleDto> => ({
  boqId: boq.id,
  name: boq.name,
  buyerOrgId: boq.buyerOrgId!,
  procurementContextId: boq.procurementContextId,
  today: judged.today,
  schedule: schedule
    ? {
        city: schedule.city,
        version: schedule.version,
        updatedAt: schedule.updatedAt.toISOString(),
        checkedAt: schedule.checkedAt?.toISOString() ?? null,
      }
    : null,
  buffers: judged.buffers,
  counts: {
    overdue: countOf(judged.rows, 'overdue'),
    atRisk: countOf(judged.rows, 'at_risk'),
    leadTimeUnknown: countOf(judged.rows, 'lead_time_unknown'),
    onTrack: countOf(judged.rows, 'on_track'),
    noDate: countOf(judged.rows, 'no_date'),
  },
  rows: judged.rows.map(rowOut),
  changes: changes.map((c) => ({
    rowNo: c.rowNo,
    kind: c.kind,
    before: c.before,
    after: c.after,
    reason: c.reason,
    daysBefore: c.detail?.daysBefore ?? null,
    daysAfter: c.detail?.daysAfter ?? null,
    actorId: c.actorId,
    changedAt: c.changedAt.toISOString(),
  })),
  alerts: alerts.map((a) => ({
    id: a.id,
    rowNo: a.rowNo,
    kind: a.kind,
    needBy: a.needBy,
    orderBy: a.orderBy,
    raisedOn: a.raisedOn,
  })),
});

export function registerScheduleRoutes(app: ZodApp, schedules: Schedules) {
  app.get(
    '/v1/boqs/:id/schedule',
    {
      config: USER,
      schema: {
        operationId: 'boqSchedule',
        tags,
        params: BoqParams,
        /** N1–N4: a business's BOQ only (409 `SCHEDULE_FOR_BUSINESS` for a person's own). */
        response: { 200: ScheduleDto },
      },
    },
    async (request) =>
      withAccess(request, async (access) =>
        scheduleOut(await schedules.view(access, request.params.id)),
      ),
  );

  app.put(
    '/v1/boqs/:id/schedule',
    {
      config: USER,
      schema: {
        operationId: 'setBoqSchedule',
        tags,
        params: BoqParams,
        /**
         * N1, N5: the city the goods go to and the rows' need-by dates (a date from today to two
         * years ahead, or null to clear one); rows not named are left. A moved or cleared date
         * needs `reason`. 422 `SCHEDULE_INVALID`, `SCHEDULE_REASON_REQUIRED`; 409
         * `SCHEDULE_CHANGED` (`version` is not the schedule's), `SCHEDULE_FOR_BUSINESS`.
         */
        body: z.object({
          city: z.string().trim().min(2).max(100),
          rows: z
            .array(
              z.object({
                rowNo: z.number().int().min(1).max(BOQ_ROWS_CEILING),
                needBy: Day.nullable(),
              }),
            )
            .max(BOQ_ROWS_CEILING),
          reason: z.string().trim().max(MAX_SCHEDULE_REASON).optional(),
          version: z.number().int().min(1).optional(),
        }),
        response: { 200: ScheduleDto },
      },
    },
    async (request) =>
      withAccess(request, async (access) =>
        scheduleOut(await schedules.set(access, request.params.id, request.body, actorOf(request))),
      ),
  );

  app.get(
    '/v1/orgs/:orgId/schedule-alerts',
    {
      config: READ,
      schema: {
        operationId: 'scheduleAlerts',
        tags,
        params: z.object({ orgId: Id('org') }),
        /** N4: the business's open alerts across its BOQs, newest first (at most 200). */
        response: {
          200: z.object({
            alerts: z.array(
              AlertDto.extend({
                boqId: z.string(),
                boqName: z.string(),
                item: z.string().nullable(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => ({
      alerts: (await schedules.openAlerts(request.params.orgId)).map(
        ({ alert, boqName, item }) => ({
          id: alert.id,
          boqId: alert.boqId,
          boqName,
          item,
          rowNo: alert.rowNo,
          kind: alert.kind,
          needBy: alert.needBy,
          orderBy: alert.orderBy,
          raisedOn: alert.raisedOn,
        }),
      ),
    }),
  );
}
