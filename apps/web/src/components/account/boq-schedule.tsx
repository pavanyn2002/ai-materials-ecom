// A business's BOQ need-by schedule (docs/design/need-by.md; plan TD-23): what the dates say
// today, the open alerts, each row with its need-by date (a field for those who prepare), its
// order-by date with the working back and the lead time's source, its risk and next action, and the
// history of moved dates. Server rendered; the form posts to the schedule's action. The dates are
// IST calendar dates from core-api, never worked out here.
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { saveSchedule } from '../../app/account/(signed-in)/boqs/[id]/schedule/actions';
import { MAX_SCHEDULE_REASON, RISK_TONE, type ScheduleRisk } from '../../lib/account/boq-schedule';
import { day } from '../../lib/account/format';
import { tradeBoqSchedule } from '../../i18n/messages/trade-boq-schedule';
import type { TranslatorOf } from '../../i18n/catalogue';
import { serverT } from '../../i18n/server';
import { CONTROL, cta, FIELD, HINT } from '../ds/styles';
import { Bullets, FORM, Muted, Panel, StatusBadge, TABLE, TableBox } from './ds';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P]['get'] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;
export type ScheduleView = Ok<'/v1/boqs/{id}/schedule'>;
type ScheduleRow = ScheduleView['rows'][number];
type ScheduleChange = ScheduleView['changes'][number];
export type OrgAlertView = Ok<'/v1/orgs/{orgId}/schedule-alerts'>['alerts'][number];
type Say = TranslatorOf<typeof tradeBoqSchedule>;

// i18n-ignore: class names
const DETAIL = 'text-ink-muted mt-1 block text-xs leading-relaxed';

const RISK_KEY = {
  overdue: 'riskOverdue',
  at_risk: 'riskAtRisk',
  lead_time_unknown: 'riskUnknown',
  on_track: 'riskOnTrack',
  no_date: 'riskNoDate',
  done: 'riskDone',
  not_needed: 'riskNotNeeded',
} as const satisfies Record<ScheduleRisk, string>;

function nextText(row: ScheduleRow, say: Say): string | null {
  switch (row.nextAction) {
    case 'set_need_by':
      return say('nextSetNeedBy');
    case 'choose_product':
      return say('nextChooseProduct');
    case 'find_seller':
      return say('nextFindSeller');
    case 'order_now':
      return say('nextOrderNow');
    case 'check_out':
      return say('nextCheckOut');
    case 'order_by':
      return row.orderBy ? say('nextOrderBy', { date: day(row.orderBy) }) : null;
    default:
      return null;
  }
}

function stockText(row: ScheduleRow, say: Say): string | null {
  const lead = row.lead;
  if (!lead) return null;
  if (lead.stockFreshness === 'confirmed' && lead.stockCountedOn) {
    return say('stockConfirmed', { date: day(lead.stockCountedOn) });
  }
  if (lead.stockFreshness === 'stale' && lead.stockCountedOn) {
    return say('stockStale', { date: day(lead.stockCountedOn) });
  }
  return lead.stockFreshness === 'untracked' ? null : say('stockUnconfirmed');
}

/** N3: the counts of rows by what their dates say today. */
export function ScheduleSummary({ view }: { view: ScheduleView }) {
  const say = serverT(tradeBoqSchedule);
  const { counts, buffers } = view;
  const lines = [
    counts.overdue > 0 ? say('countOverdue', { n: counts.overdue }) : null,
    counts.atRisk > 0 ? say('countAtRisk', { n: counts.atRisk }) : null,
    counts.leadTimeUnknown > 0 ? say('countUnknown', { n: counts.leadTimeUnknown }) : null,
    counts.onTrack > 0 ? say('countOnTrack', { n: counts.onTrack }) : null,
    counts.noDate > 0 ? say('countNoDate', { n: counts.noDate }) : null,
  ].filter((line): line is string => line !== null);
  return (
    <Panel id="schedule-summary" title={say('summaryLabel')} tone="raised">
      <Bullets items={lines} />
      <Muted>
        {say('buffers', {
          approval: buffers.approvalDays,
          unloading: buffers.unloadingDays,
          inspection: buffers.inspectionDays,
          atRisk: buffers.atRiskDays,
        })}
      </Muted>
    </Panel>
  );
}

/** N4: the BOQ's open alerts. */
export function ScheduleAlerts({ view }: { view: ScheduleView }) {
  const say = serverT(tradeBoqSchedule);
  if (view.alerts.length === 0) return null;
  return (
    <Panel id="schedule-alerts" title={say('alertsTitle')} lede={say('alertsLede')}>
      <ul aria-label={say('alertsTitle')} className="flex min-w-0 flex-col gap-2 text-sm">
        {view.alerts.map((a) => (
          <li key={a.id} data-kind={a.kind} className="text-ink">
            {a.kind === 'overdue'
              ? say('alertOverdue', { n: a.rowNo, date: day(a.orderBy ?? a.needBy) })
              : a.kind === 'at_risk'
                ? say('alertAtRisk', { n: a.rowNo, date: day(a.orderBy ?? a.needBy) })
                : say('alertUnknown', { n: a.rowNo })}
            <span className={DETAIL}>{say('raisedOn', { date: day(a.raisedOn) })}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function RowCells({ row, canPrepare }: { row: ScheduleRow; canPrepare: boolean }) {
  const say = serverT(tradeBoqSchedule);
  const next = nextText(row, say);
  const stock = stockText(row, say);
  const editable = canPrepare && row.state !== 'ordered';
  return (
    <tr data-risk={row.risk}>
      <th scope="row" className={cn(TABLE.rowHead, 'min-w-48')}>
        {row.rowNo}. {row.item}
        {row.size ? ` · ${row.size}` : ''}
        {row.quantity !== null ? (
          <span className={DETAIL}>{say('quantity', { n: row.quantity })}</span>
        ) : null}
      </th>
      <td className={cn(TABLE.td, 'min-w-40')}>
        {editable ? (
          <>
            <input type="hidden" name={`was:${row.rowNo}`} value={row.needBy ?? ''} />
            <input
              type="date"
              className={CONTROL}
              name={`needBy:${row.rowNo}`}
              defaultValue={row.needBy ?? ''}
              aria-label={say('needByFor', { n: row.rowNo })}
            />
          </>
        ) : row.needBy ? (
          day(row.needBy)
        ) : (
          '–'
        )}
      </td>
      <td className={cn(TABLE.td, 'min-w-48')}>
        {row.orderBy ? <span className="font-semibold">{day(row.orderBy)}</span> : '–'}
        {row.previousOrderBy ? (
          <span className={DETAIL}>{say('orderByWas', { date: day(row.previousOrderBy) })}</span>
        ) : null}
        {row.working ? (
          <span className={DETAIL}>
            {say('working', {
              approval: row.working.approvalDays,
              lead: row.working.leadDays,
              transit: row.working.transitDays,
              unloading: row.working.unloadingDays,
              inspection: row.working.inspectionDays,
              total: row.working.totalDays,
            })}
          </span>
        ) : null}
        {stock ? <span className={DETAIL}>{stock}</span> : null}
      </td>
      <td className={cn(TABLE.td, 'min-w-40')}>
        <StatusBadge label={say(RISK_KEY[row.risk])} tone={RISK_TONE[row.risk]} />
        {next ? <span className={DETAIL}>{next}</span> : null}
      </td>
    </tr>
  );
}

/** N1–N3: the rows with their dates; a form for those who prepare the business's purchases. */
export function ScheduleRows({
  view,
  canPrepare,
  defaultCity,
}: {
  view: ScheduleView;
  canPrepare: boolean;
  /** The visitor's city, when the schedule has none yet. */
  defaultCity: string;
}) {
  const say = serverT(tradeBoqSchedule);
  const table = (
    <TableBox label={say('rowsCaption')}>
      <table data-slot="boq-schedule" className={TABLE.table}>
        <caption className={TABLE.caption}>{say('rowsCaption')}</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              {say('colRow')}
            </th>
            <th scope="col" className={TABLE.th}>
              {say('colNeedBy')}
            </th>
            <th scope="col" className={TABLE.th}>
              {say('colOrderBy')}
            </th>
            <th scope="col" className={TABLE.th}>
              {say('colStatus')}
            </th>
          </tr>
        </thead>
        <tbody>
          {view.rows.map((row) => (
            <RowCells key={row.rowNo} row={row} canPrepare={canPrepare} />
          ))}
        </tbody>
      </table>
    </TableBox>
  );
  if (!canPrepare) {
    return (
      <Panel id="schedule-rows" title={say('rowsCaption')}>
        <Muted>{say('readOnly')}</Muted>
        {table}
      </Panel>
    );
  }
  return (
    <Panel id="schedule-rows" title={say('rowsCaption')}>
      <form action={saveSchedule} className={FORM}>
        <input type="hidden" name="boqId" value={view.boqId} />
        <input type="hidden" name="orgId" value={view.buyerOrgId} />
        {view.schedule ? (
          <input type="hidden" name="version" value={view.schedule.version} />
        ) : null}
        <label className={FIELD}>
          <span>{say('cityLabel')}</span>
          <input
            className={CONTROL}
            name="city"
            required
            minLength={2}
            maxLength={100}
            defaultValue={view.schedule?.city ?? defaultCity}
          />
          <span className={HINT}>{say('cityHint')}</span>
        </label>
        {table}
        <label className={FIELD}>
          <span>{say('reasonLabel')}</span>
          <input className={CONTROL} name="reason" maxLength={MAX_SCHEDULE_REASON} />
          <span className={HINT}>{say('reasonHint')}</span>
        </label>
        <button type="submit" className={`${cta('signal', 'md')} self-start`}>
          {say('save')}
        </button>
      </form>
    </Panel>
  );
}

function changeText(c: ScheduleChange, say: Say): string {
  const from = c.before ? day(c.before) : '';
  const to = c.after ? day(c.after) : '';
  if (c.kind === 'order_by') {
    return c.after
      ? say('historyOrderBy', {
          n: c.rowNo,
          from,
          to,
          before: c.daysBefore ?? 0,
          after: c.daysAfter ?? 0,
        })
      : say('historyOrderByLost', { n: c.rowNo, from });
  }
  if (!c.before) return say('historySet', { n: c.rowNo, to });
  if (!c.after) return say('historyCleared', { n: c.rowNo, from });
  return say('historyMoved', { n: c.rowNo, from, to });
}

/** N5: every date that moved, newest first, with the member's reason. */
export function ScheduleHistory({ view }: { view: ScheduleView }) {
  const say = serverT(tradeBoqSchedule);
  return (
    <Panel id="schedule-history" title={say('historyTitle')}>
      {view.changes.length === 0 ? (
        <Muted>{say('noHistory')}</Muted>
      ) : (
        <ul aria-label={say('historyTitle')} className="flex min-w-0 flex-col gap-2 text-sm">
          {view.changes.map((c, i) => (
            <li key={`${c.changedAt}-${c.rowNo}-${i}`} data-kind={c.kind} className="text-ink">
              {changeText(c, say)}
              <span className={DETAIL}>
                {say('historyAt', { date: day(c.changedAt) })}
                {c.reason ? ` · ${say('historyReason', { reason: c.reason })}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** N4: the business's open alerts across its BOQs, on its list of BOQs. */
export function OrgScheduleAlerts({
  alerts,
  href,
}: {
  alerts: readonly OrgAlertView[];
  href: (boqId: string) => string;
}) {
  const say = serverT(tradeBoqSchedule);
  if (alerts.length === 0) return null;
  return (
    <Panel id="schedule-alerts" title={say('listAlertsTitle')} lede={say('listAlertsLede')}>
      <ul aria-label={say('listAlertsTitle')} className="flex min-w-0 flex-col gap-2 text-sm">
        {alerts.map((a) => (
          <li key={a.id} data-kind={a.kind}>
            <Link
              href={href(a.boqId)}
              className="font-medium text-ink underline-offset-2 hover:underline"
            >
              {say('listAlert', { boq: a.boqName, n: a.rowNo, item: a.item ?? '' })}
            </Link>
            <span className={DETAIL}>
              {a.kind === 'lead_time_unknown'
                ? say('alertUnknown', { n: a.rowNo })
                : say(a.kind === 'overdue' ? 'alertOverdue' : 'alertAtRisk', {
                    n: a.rowNo,
                    date: day(a.orderBy ?? a.needBy),
                  })}
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
