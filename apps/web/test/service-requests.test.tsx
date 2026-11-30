// Service requests from the warranty wallet (docs/design/warranties.md §3, §4; R2-41): what a
// request filed now would be, each state in words by route, the steps open in each state, the ask
// form's checks, and the forms as they render: claim or paid, a product claim's photo, hidden
// while a request is live, and the detail's actions by state.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  AskForService,
  RequestList,
  type AskProps,
} from '../src/components/account/service-request-form';
import {
  RepairPackages,
  RepairTime,
  RequestActions,
  type RequestActionsProps,
} from '../src/components/account/service-request-steps';
import type { SlotDay } from '../src/lib/account/jobs';
import {
  canAsk,
  fileErrorCode,
  filingLine,
  filingRoute,
  isLive,
  liveRequest,
  parseRequestForm,
  repairStep,
  REQUEST_ID,
  requestPath,
  requestStatus,
  requestSteps,
  routeLine,
  type RequestSummary,
} from '../src/lib/account/service-requests';
import type { Offer } from '../src/lib/estimate';

const ULID = '01M4T000000000000000000001';
const SRQ = `srq_${ULID}`;
const WTY = `wty_${ULID}`;
const MED = `med_${ULID}`;
const MED2 = 'med_01M4T000000000000000000002';
const noop = async () => undefined;

const summary = (over: Partial<RequestSummary> = {}): RequestSummary => ({
  id: SRQ,
  warrantyId: WTY,
  title: 'Bathroom waterproofing',
  warrantyKind: 'service',
  route: 'vendor',
  status: 'open',
  visitStartsAt: null,
  respondBy: '2026-10-24T06:00:00.000Z',
  resolveBy: '2026-10-30T06:00:00.000Z',
  createdAt: '2026-10-23T06:00:00.000Z',
  updatedAt: '2026-10-23T06:00:00.000Z',
  ...over,
});

const form = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    for (const one of Array.isArray(v) ? v : [v]) f.append(k, one);
  }
  return f;
};

describe('what a request is', () => {
  it('is a claim while covered: the vendor for work, the seller for goods; else paid', () => {
    expect(filingRoute({ kind: 'service', covered: true, status: 'active' })).toBe('vendor');
    expect(filingRoute({ kind: 'product', covered: true, status: 'active' })).toBe('seller');
    expect(filingRoute({ kind: 'service', covered: false, status: 'expired' })).toBe('paid');
    expect(filingRoute({ kind: 'product', covered: false, status: 'active' })).toBe('paid');
    expect(filingLine('vendor', 'Asha Builders', 'en')).toMatch(/free claim to Asha Builders/);
    expect(filingLine('seller', null, 'en')).toMatch(/the seller, who collects the item/);
    expect(filingLine('paid', null, 'en')).toMatch(/paid work/);
    expect(routeLine('paid', 'X', 'en')).toBe('Paid repair');
    expect(routeLine('seller', 'Tiles Co', 'en')).toBe('Free claim to Tiles Co');
  });

  it('says each state in words by its route', () => {
    expect(requestStatus({ route: 'vendor', status: 'open' }, 'en').label).toBe(
      'Waiting for a revisit time',
    );
    expect(requestStatus({ route: 'seller', status: 'open' }, 'en').label).toBe('With the seller');
    expect(requestStatus({ route: 'paid', status: 'open' }, 'en')).toEqual({
      label: 'Waiting for you to book',
      tone: 'waiting',
    });
    expect(requestStatus({ route: 'vendor', status: 'in_progress' }, 'en').label).toBe(
      'Revisit booked',
    );
    expect(requestStatus({ route: 'seller', status: 'in_progress' }, 'en').label).toBe(
      'Replacement under way',
    );
    expect(requestStatus({ route: 'paid', status: 'in_progress' }, 'en').label).toBe(
      'Repair booked',
    );
    expect(requestStatus({ route: 'seller', status: 'declined' }, 'en').tone).toBe('problem');
    expect(requestStatus({ route: 'vendor', status: 'done' }, 'en').label).toBe('Fixed? Tell us');
    expect(requestStatus({ route: 'vendor', status: 'resolved' }, 'en').tone).toBe('done');
    expect(requestStatus({ route: 'vendor', status: 'closed' }, 'en').label).toBe('Closed');
    expect(requestStatus({ route: 'paid', status: 'withdrawn' }, 'en').label).toBe('Withdrawn');
  });

  it('holds the warranty while live (W5), and the form is offered only then not', () => {
    expect(isLive('open')).toBe(true);
    expect(isLive('done')).toBe(true);
    expect(isLive('declined')).toBe(true);
    expect(isLive('resolved')).toBe(false);
    expect(isLive('withdrawn')).toBe(false);
    const ended = summary({ status: 'resolved' });
    const live = summary({ id: 'srq_01M4T000000000000000000002', status: 'in_progress' });
    expect(liveRequest([ended, live])?.id).toBe(live.id);
    expect(canAsk({ status: 'active' }, [ended])).toBe(true);
    expect(canAsk({ status: 'active' }, [ended, live])).toBe(false);
    expect(canAsk({ status: 'expired' }, [])).toBe(true);
    expect(canAsk({ status: 'void' }, [])).toBe(false);
  });

  it('opens each step only in its state (§3)', () => {
    expect(requestSteps({ route: 'vendor', status: 'open' })).toEqual({
      bookVisit: true,
      confirm: false,
      withdraw: true,
      bookRepair: false,
    });
    expect(requestSteps({ route: 'seller', status: 'open' })).toEqual({
      bookVisit: false,
      confirm: false,
      withdraw: true,
      bookRepair: false,
    });
    expect(requestSteps({ route: 'paid', status: 'open' })).toEqual({
      bookVisit: false,
      confirm: false,
      withdraw: true,
      bookRepair: true,
    });
    expect(requestSteps({ route: 'vendor', status: 'done' })).toEqual({
      bookVisit: false,
      confirm: true,
      withdraw: false,
      bookRepair: false,
    });
    expect(requestSteps({ route: 'seller', status: 'declined' }).withdraw).toBe(true);
    for (const status of ['in_progress', 'resolved', 'closed', 'withdrawn'] as const) {
      expect(Object.values(requestSteps({ route: 'paid', status })).some(Boolean)).toBe(false);
    }
  });

  it('knows its ids, paths and the void refusal’s words', () => {
    expect(REQUEST_ID.test(SRQ)).toBe(true);
    expect(REQUEST_ID.test('srq_1')).toBe(false);
    expect(requestPath(SRQ)).toBe(`/account/service-requests/${SRQ}`);
    expect(fileErrorCode('WARRANTY_VOID')).toBe('request_void');
    expect(fileErrorCode('REQUEST_OPEN')).toBe('REQUEST_OPEN');
    expect(repairStep({ quote: `pkq_${ULID}` })).toEqual({ quoteId: `pkq_${ULID}` });
    expect(repairStep({ quote: '../x' })).toEqual({});
  });
});

describe('the ask form’s checks', () => {
  it('takes 3 to 2,000 characters and up to 6 media ids, each once', () => {
    expect(parseRequestForm(form({ description: ' ok ' }), 'vendor')).toEqual({
      ok: false,
      error: 'request_text',
    });
    expect(parseRequestForm(form({ description: 'x'.repeat(2001) }), 'paid')).toEqual({
      ok: false,
      error: 'request_text',
    });
    expect(
      parseRequestForm(form({ description: 'Damp patch', photoIds: [MED, MED] }), 'paid'),
    ).toEqual({ ok: true, value: { description: 'Damp patch', photoIds: [MED] } });
    expect(parseRequestForm(form({ description: 'Damp', photoIds: ['../etc'] }), 'paid')).toEqual({
      ok: false,
      error: 'request_photos',
    });
    const seven = Array.from({ length: 7 }, (_, i) => `med_01M4T00000000000000000000${i}`);
    expect(parseRequestForm(form({ description: 'Damp', photoIds: seven }), 'paid')).toEqual({
      ok: false,
      error: 'request_photos',
    });
  });

  it('needs a photo on a claim on goods', () => {
    expect(parseRequestForm(form({ description: 'Cracked tile' }), 'seller')).toEqual({
      ok: false,
      error: 'request_photo_needed',
    });
    expect(
      parseRequestForm(form({ description: 'Cracked tile', photoIds: MED2 }), 'seller').ok,
    ).toBe(true);
  });

  it('sends a revisit time only on a claim on work', () => {
    const at = '2026-10-25T04:30:00.000Z';
    expect(parseRequestForm(form({ description: 'Leak', startsAt: at }), 'vendor')).toEqual({
      ok: true,
      value: { description: 'Leak', photoIds: [], startsAt: at },
    });
    expect(parseRequestForm(form({ description: 'Leak', startsAt: '' }), 'vendor')).toEqual({
      ok: true,
      value: { description: 'Leak', photoIds: [] },
    });
    expect(parseRequestForm(form({ description: 'Leak', startsAt: at }), 'paid')).toEqual({
      ok: true,
      value: { description: 'Leak', photoIds: [] },
    });
    expect(parseRequestForm(form({ description: 'Leak', startsAt: 'soon' }), 'vendor')).toEqual({
      ok: false,
      error: 'slot',
    });
  });
});

const ask = (over: Partial<AskProps> = {}) =>
  renderToStaticMarkup(
    <AskForService
      warranty={{ id: WTY, kind: 'service', covered: true, status: 'active' }}
      partyName="Asha Builders"
      requests={[]}
      slots={{ calendar: true, starts: ['2026-10-25T04:30:00.000Z'] }}
      action={noop}
      {...over}
    />,
  );

describe('the ask form', () => {
  it('offers a free claim to the contractor with an optional revisit time', () => {
    const html = ask();
    expect(html).toContain('data-route="vendor"');
    expect(html).toContain('free claim to Asha Builders');
    expect(html).toContain('Let the contractor book a time with me');
    expect(html).toContain('value="2026-10-25T04:30:00.000Z"');
    expect(html).toContain('name="description"');
    expect(html).toContain('Send the claim');
  });

  it('leaves the time to the contractor without a calendar or free times', () => {
    for (const slots of [{ calendar: false, starts: [] }, { calendar: true, starts: [] }, null]) {
      const html = ask({ slots });
      expect(html).toContain('The contractor will book a time');
      expect(html).not.toContain('name="startsAt"');
    }
  });

  it('asks a product claim for at least one photo, and no time', () => {
    const html = ask({ warranty: { id: WTY, kind: 'product', covered: true, status: 'active' } });
    expect(html).toContain('data-route="seller"');
    expect(html).toContain('Photos of what is wrong (1 to 6)');
    expect(html).not.toContain('name="startsAt"');
  });

  it('says paid work when not covered', () => {
    const html = ask({
      warranty: { id: WTY, kind: 'service', covered: false, status: 'expired' },
    });
    expect(html).toContain('data-route="paid"');
    expect(html).toContain('paid work');
    expect(html).toContain('optional, up to 6');
    expect(html).toContain('Send, then book');
    expect(html).not.toContain('name="startsAt"');
  });

  it('is hidden while a request is live, linking to it, and on a void warranty', () => {
    const live = ask({ requests: [summary({ status: 'done' })] });
    expect(live).not.toContain('name="description"');
    expect(live).toContain(`href="/account/service-requests/${SRQ}"`);
    const ended = ask({ requests: [summary({ status: 'withdrawn' })] });
    expect(ended).toContain('name="description"');
    const voided = ask({ warranty: { id: WTY, kind: 'service', covered: false, status: 'void' } });
    expect(voided).not.toContain('name="description"');
    expect(voided).toContain('no longer applies');
  });

  it('lists requests with their state in words', () => {
    const html = renderToStaticMarkup(
      <RequestList requests={[summary({ route: 'paid', status: 'in_progress' })]} />,
    );
    expect(html).toContain('Bathroom waterproofing');
    expect(html).toContain('Paid repair');
    expect(html).toContain('Repair booked');
    expect(html).toContain('data-tone="safe"');
  });
});

const DAYS: SlotDay[] = [
  {
    date: '2026-10-25',
    label: 'Sun 25 Oct',
    times: [{ at: '2026-10-25T04:30:00.000Z', label: '10:00 am' }],
  },
];

const steps = (request: Partial<RequestActionsProps['request']>, revisitDays = DAYS) =>
  renderToStaticMarkup(
    <RequestActions
      request={{ id: SRQ, route: 'vendor', status: 'open', respondBy: null, ...request }}
      revisitDays={revisitDays}
      actions={{ bookRevisit: noop, confirmFix: noop, reportNotFixed: noop, withdraw: noop }}
      repair={<p>REPAIR-STEP</p>}
    />,
  );

describe('the request’s actions by state', () => {
  it('books an open claim’s revisit from the free times, or says who books it', () => {
    const html = steps({});
    expect(html).toContain('Book the revisit');
    expect(html).toContain('value="2026-10-25T04:30:00.000Z"');
    expect(html).toContain('Withdraw the request');
    expect(html).not.toContain('REPAIR-STEP');
    const none = steps({ respondBy: '2026-10-24T06:00:00.000Z' }, []);
    expect(none).toContain('The contractor books the revisit');
    expect(none).not.toContain('Book the revisit');
  });

  it('asks whether a done revisit fixed it, and offers no withdraw', () => {
    const html = steps({ status: 'done' });
    expect(html).toContain('It’s fixed');
    expect(html).toContain('Not fixed');
    expect(html).toContain('name="note"');
    expect(html).not.toContain('Withdraw the request');
  });

  it('lets a declined claim be withdrawn, and books paid work while open', () => {
    const declined = steps({ route: 'seller', status: 'declined' });
    expect(declined).toContain('Withdraw the request');
    expect(declined).not.toContain('Book the revisit');
    const paid = steps({ route: 'paid', status: 'open' });
    expect(paid).toContain('REPAIR-STEP');
    expect(paid).toContain('Withdraw the request');
    expect(steps({ route: 'paid', status: 'in_progress' })).toBe('');
    expect(steps({ route: 'seller', status: 'open' })).toContain('Withdraw the request');
  });

  it('prices a paid repair’s job, then books its time', () => {
    const offer: Offer = {
      slug: 'tap-repair',
      serviceCode: 'plumbing',
      name: 'Tap repair',
      summary: 'One tap',
      tier: null,
      kind: 'fixed',
      unit: 'nos',
      minQuantity: '1',
      maxQuantity: '1',
      jobMinutes: 60,
      perUnitPaise: '49900',
      fromTotalPaise: '49900',
    };
    const packages = renderToStaticMarkup(
      <RepairPackages requestId={SRQ} city="Bengaluru" offers={[offer]} action={noop} />,
    );
    expect(packages).toContain('Tap repair');
    expect(packages).toContain('name="slug" value="tap-repair"');
    expect(packages).toContain('name="city" value="Bengaluru"');
    expect(packages).toContain('name="attempt"');
    const none = renderToStaticMarkup(
      <RepairPackages requestId={SRQ} city="Mysuru" offers={[]} action={noop} />,
    );
    expect(none).toContain('No job to book online here yet');
    const time = renderToStaticMarkup(
      <RepairTime
        requestId={SRQ}
        quoteId={`pkq_${ULID}`}
        summary={null}
        days={DAYS}
        minutes={60}
        action={noop}
      />,
    );
    expect(time).toContain('Book and pay');
    expect(time).toContain(`name="quote" value="pkq_${ULID}"`);
    const noTimes = renderToStaticMarkup(
      <RepairTime
        requestId={SRQ}
        quoteId={`pkq_${ULID}`}
        summary={null}
        days={[]}
        minutes={60}
        action={noop}
      />,
    );
    expect(noTimes).toContain('No free times yet');
    expect(noTimes).not.toContain('Book and pay');
  });
});
