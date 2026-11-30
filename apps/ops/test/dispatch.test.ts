// The dispatch board (ops-operations.md §3, quick-jobs.md Q5): flags at their boundaries, views,
// rows and the times Ops type.
import { describe, expect, it } from 'vitest';
import {
  byUrgency,
  canAssign,
  canCancel,
  canResolve,
  confirmable,
  dispatchFlags,
  DISPATCH_VIEWS,
  istToIso,
  jobRow,
  textOf,
  type AdminJob,
} from '../src/lib/dispatch';

const NOW = new Date('2026-10-16T06:00:00Z');
const at = (msFromNow: number) => new Date(NOW.getTime() + msFromNow).toISOString();
const HOUR = 3_600_000;

function job(over: Partial<AdminJob> = {}): AdminJob {
  return {
    id: `qjb_${'1'.repeat(26)}`,
    status: 'paid',
    serviceCode: 'plumbing',
    packageName: 'Tap replacement',
    quantity: '1',
    unit: 'tap',
    startsAt: at(72 * HOUR),
    endsAt: at(73 * HOUR),
    minutes: 60,
    installation: null,
    amc: null,
    city: 'Pune',
    pincode: '411001',
    money: {
      amountPaise: '100000',
      gstPaise: '18000',
      taxablePaise: '82000',
      feePaise: '0',
      feeGstPaise: '0',
      totalPaise: '118000',
    },
    issue: null,
    completedAt: null,
    autoReleaseAt: null,
    releasedAt: null,
    cancelReason: null,
    createdAt: at(-5 * HOUR),
    cancelCutoffMinutes: 240,
    addressId: 'adr_1',
    notes: null,
    vendor: { orgId: `org_${'2'.repeat(26)}`, name: 'Ace Plumbers' },
    proofPhotos: [],
    customerId: `usr_${'3'.repeat(26)}`,
    vendorOrgId: `org_${'2'.repeat(26)}`,
    bookingId: 'bkg_1',
    intentId: null,
    holdId: null,
    declinedBy: [],
    gstPayer: null,
    confirmedAt: null,
    confirmedBy: null,
    acceptedAt: null,
    cancelledBy: null,
    ...over,
  };
}

describe('dispatch flags', () => {
  it('flags a paid job not yet confirmed', () => {
    expect(dispatchFlags(job(), NOW)).toEqual(['unconfirmed']);
  });

  it('flags an assignment unanswered from exactly 2 hours after confirmation', () => {
    const assigned = (ms: number) => job({ status: 'assigned', confirmedAt: at(-ms) });
    expect(dispatchFlags(assigned(2 * HOUR - 1), NOW)).toEqual([]);
    expect(dispatchFlags(assigned(2 * HOUR), NOW)).toEqual(['unanswered']);
    expect(dispatchFlags(job({ status: 'assigned', confirmedAt: null }), NOW)).toEqual([]);
  });

  it('flags a job not accepted once the start is under 24 hours away', () => {
    expect(dispatchFlags(job({ status: 'assigned', confirmedAt: at(-HOUR), startsAt: at(24 * HOUR) }), NOW)).toEqual([]); // prettier-ignore
    expect(dispatchFlags(job({ status: 'assigned', confirmedAt: at(-HOUR), startsAt: at(24 * HOUR - 1) }), NOW)).toEqual(['starts_soon']); // prettier-ignore
    expect(dispatchFlags(job({ startsAt: at(-HOUR) }), NOW)).toEqual([
      'unconfirmed',
      'starts_soon',
    ]);
  });

  it('flags nothing once accepted, or for later states', () => {
    expect(dispatchFlags(job({ status: 'accepted', confirmedAt: at(-9 * HOUR), acceptedAt: at(-HOUR), startsAt: at(HOUR) }), NOW)).toEqual([]); // prettier-ignore
    expect(dispatchFlags(job({ status: 'issue', startsAt: at(-HOUR) }), NOW)).toEqual([]);
    expect(dispatchFlags(job({ status: 'completed', startsAt: at(-HOUR) }), NOW)).toEqual([]);
  });
});

describe('dispatch rows and views', () => {
  it('maps a job to a row with its flags in words', () => {
    const row = jobRow(job({ startsAt: at(HOUR) }), NOW);
    expect(row).toMatchObject({
      status: 'paid',
      statusLabel: 'Paid: to confirm',
      tone: 'warning',
      flags: ['unconfirmed', 'starts_soon'],
      flagText: 'Paid, not confirmed; Not accepted, starts within 24h',
      service: 'Tap replacement (1 tap)',
      place: 'Pune 411001',
      amount: '₹1,180.00',
      vendorName: 'Ace Plumbers',
      confirmed: null,
      age: '5h',
    });
    const accepted = jobRow(
      job({ status: 'accepted', vendor: null, confirmedAt: at(-HOUR), acceptedAt: at(0) }),
      NOW,
    );
    expect(accepted.flagText).toBe('');
    expect(accepted.vendorName).toBeNull();
    expect(accepted.confirmed).toMatch(/2026/);
    expect(accepted.accepted).toMatch(/2026/);
  });

  it('puts flagged rows first, then the soonest start', () => {
    const late = jobRow(job({ id: 'a', status: 'accepted', acceptedAt: at(0), startsAt: at(HOUR) }), NOW); // prettier-ignore
    const flagged = jobRow(job({ id: 'b', startsAt: at(48 * HOUR) }), NOW);
    const soon = jobRow(job({ id: 'c', status: 'accepted', acceptedAt: at(0), startsAt: at(0) }), NOW); // prettier-ignore
    expect([late, flagged, soon].sort(byUrgency).map((r) => r.id)).toEqual(['b', 'c', 'a']);
  });

  it('shows a split settling, and what a job holds with its platform fee', () => {
    const settling = jobRow(job({ status: 'settling' }), NOW);
    expect(settling).toMatchObject({ statusLabel: 'Settling in part', tone: 'warning' });
    expect(settling.heldPaise).toBe('100000');
    const view = (key: string) => DISPATCH_VIEWS.find((v) => v.key === key)!;
    expect(view('settling').matches(settling)).toBe(true);
    expect(view('issue').matches(settling)).toBe(false);
    expect(canResolve('settling')).toBe(false);
    const withFee = job({
      money: { ...job().money, feePaise: '5000', feeGstPaise: '900', totalPaise: '123900' },
    });
    expect(jobRow(withFee, NOW).heldPaise).toBe('105900');
  });

  it('sorts each row into its views', () => {
    const view = (key: string) => DISPATCH_VIEWS.find((v) => v.key === key)!;
    const paid = jobRow(job(), NOW);
    const issue = jobRow(job({ status: 'issue' }), NOW);
    expect(view('flagged').matches(paid)).toBe(true);
    expect(view('flagged').matches(issue)).toBe(false);
    expect(view('paid').matches(paid)).toBe(true);
    expect(view('issue').matches(issue)).toBe(true);
    expect(view('assigned').matches(paid)).toBe(false);
    expect(view('accepted').matches(paid)).toBe(false);
    expect(view('completed').matches(paid)).toBe(false);
    expect(view('open').matches(issue)).toBe(true);
  });

  it('knows what Ops may do in each state', () => {
    expect(canAssign('paid') && canAssign('assigned') && canAssign('accepted')).toBe(true);
    expect(canAssign('completed')).toBe(false);
    expect(canCancel('issue')).toBe(false);
    expect(canResolve('issue')).toBe(true);
    expect(canResolve('paid')).toBe(false);
    expect(confirmable({ status: 'paid', vendorOrgId: 'org_x' })).toBe(true);
    expect(confirmable({ status: 'paid', vendorOrgId: null })).toBe(false);
    expect(confirmable({ status: 'assigned', vendorOrgId: 'org_x' })).toBe(false);
  });
});

describe('typed values', () => {
  it('reads a time typed in India as an instant', () => {
    expect(istToIso('2026-10-20T10:30')).toBe('2026-10-20T05:00:00.000Z');
    expect(istToIso(' 2026-10-20T00:15 ')).toBe('2026-10-19T18:45:00.000Z');
    expect(istToIso('2026-10-20')).toBeNull();
    expect(istToIso('2026-13-40T99:99')).toBeNull();
    expect(istToIso('')).toBeNull();
  });

  it('takes a note only within its bounds', () => {
    expect(textOf('  ok then ', 3, 10)).toBe('ok then');
    expect(textOf('no', 3, 10)).toBeNull();
    expect(textOf('x'.repeat(11), 3, 10)).toBeNull();
  });
});
