// A business's BOQ schedule on the page (docs/design/need-by.md N1 to N5; plan TD-23): what the
// dates say today, the open alerts, each row's need-by field or date, its order-by date with the
// working back and the stock's freshness, its risk and next action, the history of moved dates,
// and the business's alerts across its BOQs. The dates are core-api's, shown as IST days.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { day } from '../src/lib/account/format';

vi.mock('../src/app/account/(signed-in)/boqs/[id]/schedule/actions', () => ({
  saveSchedule: async () => undefined,
}));

const { OrgScheduleAlerts, ScheduleAlerts, ScheduleHistory, ScheduleRows, ScheduleSummary } =
  await import('../src/components/account/boq-schedule');
type ScheduleView = import('../src/components/account/boq-schedule').ScheduleView;
type Row = ScheduleView['rows'][number];
type Change = ScheduleView['changes'][number];
type OrgAlert = import('../src/components/account/boq-schedule').OrgAlertView;

const BOQ = `boq_${'B'.repeat(26)}`;
const ORG = `org_${'T'.repeat(26)}`;
const NEED = '2026-12-20';
const ORDER_BY = '2026-12-01';
const WAS = '2026-11-28';
const COUNTED = '2026-11-20';

const row = (over: Partial<Row> = {}): Row => ({
  rowNo: 1,
  item: 'Vitrified floor tile',
  size: null,
  room: null,
  quantity: null,
  state: 'to_order',
  needBy: null,
  purchaserId: null,
  orderBy: null,
  previousOrderBy: null,
  working: null,
  lead: null,
  noLeadTime: null,
  risk: 'no_date',
  nextAction: 'none',
  ...over,
});
const lead = (over: Partial<NonNullable<Row['lead']>> = {}): NonNullable<Row['lead']> => ({
  offerId: 'off_1',
  leadDays: 5,
  transitDays: 2,
  stockFreshness: 'untracked',
  stockCountedOn: null,
  ...over,
});
const change = (over: Partial<Change> = {}): Change => ({
  rowNo: 1,
  kind: 'need_by',
  before: null,
  after: null,
  reason: null,
  daysBefore: null,
  daysAfter: null,
  actorId: null,
  changedAt: '2026-11-21T05:30:00.000Z',
  ...over,
});
const view = (over: Partial<ScheduleView> = {}): ScheduleView => ({
  boqId: BOQ,
  name: 'Villa 4',
  buyerOrgId: ORG,
  procurementContextId: null,
  today: '2026-11-24',
  schedule: null,
  buffers: { approvalDays: 2, unloadingDays: 1, inspectionDays: 1, atRiskDays: 3 },
  counts: { overdue: 0, atRisk: 0, leadTimeUnknown: 0, onTrack: 0, noDate: 0 },
  rows: [],
  changes: [],
  alerts: [],
  ...over,
});

describe('what the dates say today', () => {
  it('counts only the kinds of rows there are, and states the buffers in working days', () => {
    // Arrange
    const some = view({
      counts: { overdue: 1, atRisk: 0, leadTimeUnknown: 2, onTrack: 0, noDate: 3 },
    });
    const all = view({
      counts: { overdue: 2, atRisk: 1, leadTimeUnknown: 1, onTrack: 4, noDate: 1 },
    });

    // Act
    const html = renderToStaticMarkup(<ScheduleSummary view={some} />);
    const full = renderToStaticMarkup(<ScheduleSummary view={all} />);
    const none = renderToStaticMarkup(<ScheduleSummary view={view()} />);

    // Assert
    expect(html).toContain('What the dates say today');
    expect(html).toContain('1 row is past the order-by date');
    expect(html).toContain('2 rows without a known lead time');
    expect(html).toContain('3 rows without a need-by date');
    expect(html).not.toContain('to order within days');
    expect(html).not.toContain('on track');
    expect(html).toContain(
      'Working days allowed: 2 for approval, 1 for unloading and 1 for inspection. A row is at risk 3 working days before its order-by date.',
    );
    expect(full).toContain('2 rows are past the order-by date');
    expect(full).toContain('1 row to order within days');
    expect(full).toContain('4 rows on track');
    expect(none).not.toMatch(/past the order-by|within days|known lead time|on track|need-by/);
    expect(none).toContain('Working days allowed');
  });
});

describe('a BOQ’s open alerts', () => {
  it('are left out when there are none', () => {
    expect(renderToStaticMarkup(<ScheduleAlerts view={view()} />)).toBe('');
  });

  it('say each row’s kind with its order-by date, or its need-by date when none is known', () => {
    // Arrange
    const alerts: ScheduleView['alerts'] = [
      { id: 'a1', rowNo: 1, kind: 'overdue', needBy: NEED, orderBy: ORDER_BY, raisedOn: COUNTED },
      { id: 'a2', rowNo: 2, kind: 'at_risk', needBy: NEED, orderBy: null, raisedOn: COUNTED },
      {
        id: 'a3',
        rowNo: 3,
        kind: 'lead_time_unknown',
        needBy: NEED,
        orderBy: null,
        raisedOn: COUNTED,
      },
      { id: 'a4', rowNo: 4, kind: 'overdue', needBy: NEED, orderBy: null, raisedOn: COUNTED },
      { id: 'a5', rowNo: 5, kind: 'at_risk', needBy: NEED, orderBy: ORDER_BY, raisedOn: COUNTED },
    ];

    // Act
    const html = renderToStaticMarkup(<ScheduleAlerts view={view({ alerts })} />);

    // Assert
    expect(html).toContain('Rows the business was told about.');
    expect(html).toContain(`Row 1: past its order-by date of ${day(ORDER_BY)}`);
    expect(html).toContain(`Row 2: order by ${day(NEED)}`);
    expect(html).toContain('Row 3: no known lead time');
    expect(html).toContain(`Row 4: past its order-by date of ${day(NEED)}`);
    expect(html).toContain(`Row 5: order by ${day(ORDER_BY)}`);
    expect(html.match(new RegExp(`Raised ${day(COUNTED)}`, 'g'))).toHaveLength(5);
    expect(html).toContain('data-kind="lead_time_unknown"');
  });
});

describe('the rows', () => {
  const rows: Row[] = [
    row({
      rowNo: 1,
      size: '600x600',
      quantity: 40,
      needBy: NEED,
      orderBy: ORDER_BY,
      previousOrderBy: WAS,
      working: {
        approvalDays: 2,
        leadDays: 5,
        transitDays: 2,
        unloadingDays: 1,
        inspectionDays: 1,
        totalDays: 11,
      },
      lead: lead({ stockFreshness: 'confirmed', stockCountedOn: COUNTED }),
      risk: 'at_risk',
      nextAction: 'order_by',
    }),
    row({
      rowNo: 2,
      item: 'Cement 53 grade',
      lead: lead({ stockFreshness: 'stale', stockCountedOn: COUNTED }),
      risk: 'overdue',
      nextAction: 'order_now',
      needBy: NEED,
    }),
    row({
      rowNo: 3,
      item: 'River sand',
      lead: lead({ stockFreshness: 'unconfirmed' }),
      nextAction: 'set_need_by',
    }),
    row({
      rowNo: 4,
      item: 'Grout',
      lead: lead({ stockFreshness: 'confirmed' }),
      nextAction: 'choose_product',
      risk: 'lead_time_unknown',
    }),
    row({
      rowNo: 5,
      item: 'Wall putty',
      lead: lead({ stockFreshness: 'stale' }),
      nextAction: 'find_seller',
      risk: 'lead_time_unknown',
    }),
    row({ rowNo: 6, item: 'Primer', lead: lead(), nextAction: 'check_out', risk: 'on_track' }),
    row({
      rowNo: 7,
      item: 'Tile spacer',
      state: 'ordered',
      needBy: NEED,
      nextAction: 'order_by',
      risk: 'done',
    }),
    row({ rowNo: 8, item: 'Skirting', state: 'left_out', risk: 'not_needed' }),
  ];

  it('give those who prepare a date field per row not yet ordered, with what it was', () => {
    // Arrange
    const schedule = { city: 'Mysuru', version: 3, updatedAt: COUNTED, checkedAt: null };

    // Act
    const html = renderToStaticMarkup(
      <ScheduleRows view={view({ rows, schedule })} canPrepare defaultCity="Bengaluru" />,
    );

    // Assert
    expect(html).toContain(`name="boqId" value="${BOQ}"`);
    expect(html).toContain(`name="orgId" value="${ORG}"`);
    expect(html).toContain('name="version" value="3"');
    // The schedule's own city wins over the visitor's.
    expect(html).toContain('value="Mysuru"');
    expect(html).not.toContain('Bengaluru');
    expect(html).toContain(`name="was:1" value="${NEED}"`);
    expect(html).toContain(`name="needBy:1" value="${NEED}"`);
    expect(html).toContain('aria-label="Date row 1 is needed on site"');
    expect(html).toContain('name="was:3" value=""');
    // An ordered row's date is shown, not asked for.
    expect(html).not.toContain('name="needBy:7"');
    expect(html).toContain(day(NEED));
    expect(html).toContain('Save dates');
    expect(html).toContain('name="reason"');
    expect(html).not.toContain('You can see this schedule');
  });

  it('show each row’s order-by date worked back, its stock, risk and next action', () => {
    // Act
    const html = renderToStaticMarkup(
      <ScheduleRows view={view({ rows })} canPrepare={false} defaultCity="Bengaluru" />,
    );

    // Assert
    expect(html).toContain('1. Vitrified floor tile · 600x600');
    expect(html).toContain('40 to buy');
    expect(html).toContain(day(ORDER_BY));
    expect(html).toContain(`Was ${day(WAS)}`);
    expect(html).toContain(
      '2 approval + 5 lead + 2 transit + 1 unloading + 1 inspection = 11 working days',
    );
    expect(html).toContain(`Stock counted by the seller on ${day(COUNTED)}`);
    expect(html).toContain(
      `Stock last counted on ${day(COUNTED)}; the seller confirms it when accepting`,
    );
    // Confirmed or stale without a counting day, or never counted online, is "not counted".
    expect(html.match(/Stock not counted online/g)).toHaveLength(3);
    expect(html).toContain(`Order it by ${day(ORDER_BY)}.`);
    expect(html).toContain('Order it now, or move its need-by date.');
    expect(html).toContain('Set the date it is needed on site.');
    expect(html).toContain('Choose a product for this row on the BOQ.');
    expect(html).toContain('No seller delivers it to this city now');
    expect(html).toContain('It is in a cart: check out now.');
    for (const risk of [
      'Order soon',
      'Overdue',
      'No date',
      'Lead time unknown',
      'On track',
      'Ordered',
      'Left out',
    ]) {
      expect(html).toContain(risk);
    }
    expect(html).toContain('data-risk="not_needed"');
    // An ordered row with no order-by date says no next action, and no row is a field here.
    expect(html).not.toContain('Order it by –');
    expect(html).not.toContain('type="date"');
    expect(html).not.toContain('<form');
  });

  it('are read only for a member who does not prepare, with a dash for a date not set', () => {
    // Act
    const html = renderToStaticMarkup(
      <ScheduleRows view={view({ rows: [row()] })} canPrepare={false} defaultCity="Bengaluru" />,
    );

    // Assert
    expect(html).toContain(
      'You can see this schedule; the business’s owners and purchasers set its dates.',
    );
    expect(html.match(/<td[^>]*>–/g)).toHaveLength(2);
    expect(html).not.toContain('to buy');
    expect(html).not.toContain('Stock');
  });

  it('start a new schedule in the visitor’s city, with no version', () => {
    // Act
    const html = renderToStaticMarkup(
      <ScheduleRows view={view({ rows: [row()] })} canPrepare defaultCity="Bengaluru" />,
    );

    // Assert
    expect(html).toContain('value="Bengaluru"');
    expect(html).not.toContain('name="version"');
    expect(html).toContain('name="needBy:1" value=""');
  });
});

describe('the history of moved dates', () => {
  it('says there is none yet', () => {
    expect(renderToStaticMarkup(<ScheduleHistory view={view()} />)).toContain('No dates set yet.');
  });

  it('says each date set, moved, cleared, or worked again from a new lead time, with its reason', () => {
    // Arrange
    const changes: Change[] = [
      change({ rowNo: 1, after: NEED, reason: 'Slab poured early' }),
      change({ rowNo: 2, before: WAS, after: NEED }),
      change({ rowNo: 3, before: WAS }),
      change({
        rowNo: 4,
        kind: 'order_by',
        before: WAS,
        after: ORDER_BY,
        daysBefore: 7,
        daysAfter: 9,
      }),
      change({ rowNo: 5, kind: 'order_by', before: WAS, after: ORDER_BY }),
      change({ rowNo: 6, kind: 'order_by', before: WAS }),
      change({ rowNo: 7, kind: 'order_by' }),
    ];

    // Act
    const html = renderToStaticMarkup(<ScheduleHistory view={view({ changes })} />);

    // Assert
    expect(html).toContain(`Row 1: needed on site ${day(NEED)}`);
    expect(html).toContain(' · Reason: Slab poured early');
    expect(html).toContain(`Row 2: need-by date moved from ${day(WAS)} to ${day(NEED)}`);
    expect(html).toContain(`Row 3: need-by date cleared (it was ${day(WAS)})`);
    expect(html).toContain(
      `Row 4: order-by date moved from ${day(WAS)} to ${day(ORDER_BY)} as the lead time changed (7 to 9 working days)`,
    );
    expect(html).toContain('as the lead time changed (0 to 0 working days)');
    expect(html).toContain(`Row 6: order-by date no longer known (it was ${day(WAS)})`);
    expect(html).toContain('Row 7: order-by date no longer known (it was )');
    expect(html.match(/Reason:/g)).toHaveLength(1);
    expect(html).not.toContain('No dates set yet.');
  });
});

describe('the business’s alerts across its BOQs', () => {
  const alert = (over: Partial<OrgAlert>): OrgAlert => ({
    id: 'a1',
    rowNo: 1,
    kind: 'overdue',
    needBy: NEED,
    orderBy: ORDER_BY,
    raisedOn: COUNTED,
    boqId: BOQ,
    boqName: 'Villa 4',
    item: 'Vitrified floor tile',
    ...over,
  });

  it('are left out when there are none', () => {
    expect(renderToStaticMarkup(<OrgScheduleAlerts alerts={[]} href={(id) => id} />)).toBe('');
  });

  it('link each to its BOQ’s schedule and say what is due', () => {
    // Arrange
    const alerts = [
      alert({}),
      alert({ id: 'a2', rowNo: 2, kind: 'at_risk', orderBy: null, item: null }),
      alert({ id: 'a3', rowNo: 3, kind: 'lead_time_unknown' }),
    ];

    // Act
    const html = renderToStaticMarkup(
      <OrgScheduleAlerts alerts={alerts} href={(id) => `/account/boqs/${id}/schedule`} />,
    );

    // Assert
    expect(html).toContain('Rows to order');
    expect(html.match(new RegExp(`href="/account/boqs/${BOQ}/schedule"`, 'g'))).toHaveLength(3);
    expect(html).toContain('Villa 4, row 1: Vitrified floor tile');
    expect(html).toContain(`Row 1: past its order-by date of ${day(ORDER_BY)}`);
    expect(html).toContain('Villa 4, row 2: <');
    expect(html).toContain(`Row 2: order by ${day(NEED)}`);
    expect(html).toContain('Row 3: no known lead time');
  });
});
