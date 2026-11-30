// Quick jobs for the customer (public-site.md §3, W3, W4): the booking's steps from its URL, the
// times by IST day, what the job page offers in each state, the money in words, the free
// cancellation window, and the booking screens as they render. The job page's own screens are in
// job-view.test.tsx.
import { brand as shippedBrand } from '@brand/config';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/actions/jobs', () => {
  const action = async () => undefined;
  return {
    approveJob: action,
    bookJob: action,
    cancelJob: action,
    chooseSite: action,
    holdPrice: action,
    payJob: action,
    raiseJobIssue: action,
  };
});

const jobs = await import('../src/lib/account/jobs');
const steps = await import('../src/components/account/booking-steps');
const { pricedService, professional } = await import('../src/lib/structured-data');
type Job = import('../src/lib/account/jobs').Job;

const ULID = '0'.repeat(26);
const START = '2026-10-20T04:30:00.000Z'; // 10:00 IST

function job(overrides: Partial<Job> = {}): Job {
  return {
    id: `qjb_${ULID}`,
    status: 'paid',
    serviceCode: 'tiling',
    packageName: 'Tile repair',
    quantity: '1',
    unit: 'nos',
    startsAt: START,
    endsAt: '2026-10-20T06:30:00.000Z',
    minutes: 120,
    installation: null,
    amc: null,
    city: 'Bengaluru',
    pincode: '560038',
    money: {
      amountPaise: '106200',
      gstPaise: '16200',
      taxablePaise: '90000',
      feePaise: '0',
      feeGstPaise: '0',
      totalPaise: '106200',
    },
    issue: null,
    completedAt: null,
    autoReleaseAt: null,
    releasedAt: null,
    cancelReason: null,
    createdAt: '2026-10-15T04:30:00.000Z',
    cancelCutoffMinutes: 240,
    addressId: `adr_${ULID}`,
    notes: 'Ring twice',
    vendor: null,
    proofPhotos: [],
    ...overrides,
  };
}

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);

describe('the booking’s steps (W4)', () => {
  it('reads the step from ids in the URL, and nothing else', () => {
    expect(
      jobs.bookingStep({ package: 'tile-repair', city: 'Bengaluru', quantity: '12.5' }),
    ).toEqual({
      step: 'price',
      slug: 'tile-repair',
      city: 'Bengaluru',
      quantity: '12.5',
    });
    expect(
      jobs.bookingStep({ package: 'tile-repair', city: 'Bengaluru', quantity: 'x' }),
    ).toMatchObject({
      quantity: undefined,
    });
    expect(jobs.bookingStep({ quote: `pkq_${ULID}` })).toEqual({
      step: 'site',
      quoteId: `pkq_${ULID}`,
    });
    expect(jobs.bookingStep({ quote: `pkq_${ULID}`, address: `adr_${ULID}` })).toEqual({
      step: 'time',
      quoteId: `pkq_${ULID}`,
      addressId: `adr_${ULID}`,
    });
    expect(jobs.bookingStep({ quote: `pkq_${ULID}`, address: 'adr_x' }).step).toBe('site');
    expect(jobs.bookingStep({ quote: 'pkq_<x>' }).step).toBe('none');
    expect(jobs.bookingStep({ package: '../x', city: 'Bengaluru' }).step).toBe('none');
    expect(jobs.bookingStep({}).step).toBe('none');
  });

  it('comes back to the same step after signing in', () => {
    expect(
      jobs.stepPath({ step: 'price', slug: 'tile-repair', city: 'Bengaluru', quantity: '2' }),
    ).toBe('/account/jobs/new?package=tile-repair&city=Bengaluru&quantity=2');
    expect(
      jobs.stepPath({ step: 'price', slug: 'tile-repair', city: 'Bengaluru', quantity: undefined }),
    ).toBe('/account/jobs/new?package=tile-repair&city=Bengaluru');
    expect(jobs.stepPath({ step: 'site', quoteId: 'pkq_1' })).toBe('/account/jobs/new?quote=pkq_1');
    expect(jobs.stepPath({ step: 'time', quoteId: 'pkq_1', addressId: 'adr_1' })).toBe(
      '/account/jobs/new?quote=pkq_1&address=adr_1',
    );
    expect(jobs.stepPath({ step: 'none' })).toBe('/account/jobs/new');
  });

  it('reads the frozen quote’s facts', () => {
    const snapshot = {
      packageName: 'Tile repair',
      serviceCode: 'tiling',
      city: 'Bengaluru',
      quantity: '1',
      unit: 'nos',
      totals: { gstPaise: '16200', totalPaise: '106200' },
      lines: [],
    };
    expect(jobs.quoteSnapshot(snapshot)?.packageName).toBe('Tile repair');
    expect(jobs.quoteSnapshot({})).toBeNull();
  });

  it('lays free times out by their day in IST', () => {
    const days = jobs.slotDays([
      '2026-10-20T18:45:00.000Z', // 00:15 IST on the 21st
      '2026-10-20T04:30:00.000Z',
      '2026-10-20T05:00:00.000Z',
    ]);
    expect(days.map((d) => [d.date, d.times.length])).toEqual([
      ['2026-10-20', 2],
      ['2026-10-21', 1],
    ]);
    expect(days[0]?.label).toMatch(/Tue.*20 Oct/);
    expect(days[0]?.times[0]?.label).toMatch(/10:00\s?am/i);
    expect(
      jobs.slotDays(['2026-10-20T04:30:00.000Z', '2026-10-20T05:00:00.000Z'], 1)[0]?.times,
    ).toHaveLength(1);
  });
});

describe('what the job page offers', () => {
  it('cancels free only for a paid job, until 4 hours before the start', () => {
    const before = new Date('2026-10-20T00:30:00.000Z');
    const late = new Date('2026-10-20T00:31:00.000Z');
    expect(jobs.cancelBy(job())?.toISOString()).toBe('2026-10-20T00:30:00.000Z');
    expect(jobs.canCancel(job(), before)).toBe(true);
    expect(jobs.canCancel(job(), late)).toBe(false);
    expect(jobs.canCancel(job({ status: 'accepted' }), before)).toBe(true);
    expect(jobs.canCancel(job({ status: 'pending_payment' }), before)).toBe(false);
    expect(jobs.canCancel(job({ status: 'completed' }), before)).toBe(false);
  });

  it('counts from the cutoff the job was booked under, as core-api enforces it (C3)', () => {
    // The setting is 4 hours now; this job was booked when it was 6.
    const booked = job({ cancelCutoffMinutes: 360 });
    expect(jobs.cancelBy(booked)?.toISOString()).toBe('2026-10-19T22:30:00.000Z');
    expect(jobs.canCancel(booked, new Date('2026-10-19T22:31:00.000Z'))).toBe(false);
  });

  it('says where the money is in every state', () => {
    const vendor = { orgId: `org_${ULID}`, name: 'Asha Tiles' };
    const say = (o: Partial<Job>) => jobs.jobMoneySentence(job(o), 'en');
    expect(say({ status: 'pending_payment' })).toBe(
      '₹1,062 to pay. The time is held for you for 30 minutes.',
    );
    expect(say({ status: 'paid' })).toContain('goes to the professional only when you approve');
    expect(say({ status: 'accepted', vendor })).toContain('goes to Asha Tiles');
    expect(say({ status: 'completed', vendor, autoReleaseAt: '2026-10-23T06:30:00.000Z' })).toMatch(
      /if you do nothing it goes on 23 Oct/,
    );
    expect(say({ status: 'completed' })).toBe(
      '₹1,062 held. Approve and it goes to the professional.',
    );
    expect(say({ status: 'issue' })).toContain('while we look into your issue');
    expect(say({ status: 'approved', vendor })).toBe('₹1,062 approved, on its way to Asha Tiles.');
    expect(say({ status: 'released', vendor, releasedAt: '2026-10-21T06:30:00.000Z' })).toMatch(
      /paid to Asha Tiles on 21 Oct/,
    );
    expect(say({ status: 'released' })).toBe('₹1,062 paid to the professional.');
    expect(say({ status: 'settling', vendor })).toBe(
      'Settled in part: some of your money is on its way back to the way you paid, the rest goes to Asha Tiles.',
    );
    expect(say({ status: 'refunding' })).toContain('being refunded');
    expect(say({ status: 'refunded' })).toContain('refunded to the way you paid');
    expect(say({ status: 'cancelled' })).toBe('Nothing was paid for this booking.');
  });

  it('says only the work’s share goes to the professional when a platform fee is paid', () => {
    const vendor = { orgId: `org_${ULID}`, name: 'Asha Tiles' };
    const money = { ...job().money, feePaise: '5000', feeGstPaise: '900', totalPaise: '112100' };
    const say = (o: Partial<Job>) => jobs.jobMoneySentence(job({ money, vendor, ...o }), 'en');
    expect(jobs.workPaise(job({ money }))).toBe(106200n);
    expect(say({ status: 'paid' })).toBe(
      '₹1,121 held for this job. ₹1,062 of it goes to Asha Tiles only when you approve the work.',
    );
    expect(say({ status: 'completed' })).toBe(
      '₹1,121 held. Approve and ₹1,062 of it goes to Asha Tiles.',
    );
    expect(say({ status: 'approved' })).toBe('₹1,062 approved, on its way to Asha Tiles.');
    expect(say({ status: 'released' })).toBe('₹1,062 paid to Asha Tiles.');
  });

  it('moves the money track and knows what settles elsewhere', () => {
    expect(jobs.jobMoneyStep('pending_payment')).toBe(0);
    expect(jobs.jobMoneyStep('issue')).toBe(2);
    expect(jobs.jobMoneyStep('released')).toBe(3);
    expect(jobs.jobMoneyStep('refunded')).toBe(0);
    expect(jobs.settling('pending_payment')).toBe(true);
    expect(jobs.settling('approved')).toBe(true);
    expect(jobs.settling('accepted')).toBe(false);
    expect(jobs.jobMoneyStep('settling')).toBe(2);
    expect(jobs.settling('settling')).toBe(true);
    expect(jobs.jobStatus('settling', 'en')).toEqual({ label: 'Settled in part', tone: 'safe' });
    expect(Object.keys(jobs.JOB_TONE)).toHaveLength(13);
  });
});

describe('the booking screens', () => {
  const offer = {
    slug: 'floor-tiling',
    serviceCode: 'tiling',
    name: 'Floor tiling',
    summary: 'Labour only',
    tier: null,
    kind: 'measured' as const,
    unit: 'sqft',
    minQuantity: '50',
    maxQuantity: '500',
    jobMinutes: 240,
    perUnitPaise: '5310',
    fromTotalPaise: '265500',
  };
  const preview = {
    packageName: 'Floor tiling',
    city: 'Bengaluru',
    quantity: '100',
    unit: 'sqft',
    lines: [],
    sacRateBps: 1800,
    totals: { taxablePaise: '450000', gstPaise: '81000', totalPaise: '531000' },
  };

  it('marks the current step on the rail', () => {
    const rail = html(<steps.BookingRail current={1} />);
    expect(rail).toMatch(/data-state="done".*✓.*Price/);
    expect(rail).toMatch(/data-state="current" aria-current="step".*Site/);
  });

  it('holds a measured price with its quantity, and a fixed one with its own', () => {
    const measured = html(
      <steps.PriceStep
        offer={offer}
        city="Bengaluru"
        quantity="100"
        preview={{ ok: true, preview }}
      />,
    );
    expect(measured).toContain('₹5,310');
    expect(measured).toContain('for 100 sq ft');
    expect(measured).toContain('takes 4 hours');
    expect(measured).toContain('How much (sq ft)');
    const fixed = html(
      <steps.PriceStep
        offer={{ ...offer, kind: 'fixed', unit: 'nos', jobMinutes: null }}
        city="Bengaluru"
        quantity="1"
        preview={{ ok: false, error: 'PACKAGE_NOT_OFFERED' }}
      />,
    );
    expect(fixed).toContain('type="hidden" name="quantity" value="1"');
    expect(fixed).toContain('not offered in that city');
  });

  it('shows the frozen quote, the customer’s sites and the free times', () => {
    const snapshot = {
      packageName: 'Floor tiling',
      serviceCode: 'tiling',
      city: 'Bengaluru',
      quantity: '100',
      unit: 'sqft',
      totals: { gstPaise: '81000', totalPaise: '531000' },
    };
    expect(
      html(<steps.QuoteSummary quote={snapshot} validUntil="2026-10-30T00:00:00.000Z" />),
    ).toMatch(/100 sq ft.*₹5,310.*30 Oct 2026/);
    expect(
      html(
        <steps.QuoteSummary
          quote={{ ...snapshot, unit: 'nos', quantity: '1' }}
          validUntil="2026-10-30T00:00:00.000Z"
        />,
      ),
    ).not.toContain('piece');
    // Measured work sold by the piece says how many.
    expect(
      html(
        <steps.QuoteSummary
          quote={{ ...snapshot, unit: 'nos' }}
          validUntil="2026-10-30T00:00:00.000Z"
        />,
      ),
    ).toContain('· 100 pieces');
    const site = html(
      <steps.SiteStep
        quoteId="pkq_1"
        addresses={[
          { id: `adr_${ULID}`, line1: '7, 2nd Main', city: 'Bengaluru', pincode: '560038' },
        ]}
      />,
    );
    expect(site).toContain('7, 2nd Main, Bengaluru 560038');
    expect(site).toContain('Or a new address');
    expect(html(<steps.SiteStep quoteId="pkq_1" addresses={[]} />)).toContain(
      'type="hidden" name="addressId" value="new"',
    );
    const times = html(
      <steps.TimeStep
        quoteId="pkq_1"
        addressId="adr_1"
        minutes={120}
        days={jobs.slotDays([START, '2026-10-21T04:30:00.000Z'])}
      />,
    );
    expect(times.match(/name="startsAt"/g)).toHaveLength(2);
    expect(times).toContain('checked=""');
    expect(times).toContain('Book and pay');
    // CP7: the summary shows every amount booking charges, and the time step asks its total.
    const charge = {
      amountPaise: '531000',
      gstPaise: '81000',
      taxablePaise: '450000',
      feePaise: '5000',
      feeGstPaise: '900',
      totalPaise: '536900',
    };
    const lines = html(
      <steps.QuoteSummary
        quote={snapshot}
        validUntil="2026-10-30T00:00:00.000Z"
        charge={charge}
        brand={shippedBrand}
      />,
    );
    expect(lines).toContain('The work, with GST</dt><dd>₹5,310');
    expect(lines).toContain(`${shippedBrand.names.product}’s platform fee</dt><dd>₹50`);
    expect(lines).toContain('GST on the platform fee</dt><dd>₹9');
    expect(lines).toContain('Total to pay</dt><dd>₹5,369');
    const priced = html(
      <steps.TimeStep
        quoteId="pkq_1"
        addressId="adr_1"
        minutes={120}
        days={jobs.slotDays([START])}
        totalPaise={charge.totalPaise}
      />,
    );
    expect(priced).toContain('You pay ₹5,369 now into a hold, as shown line by line above.');
    expect(times).not.toContain('platform fee if one applies');
    expect(
      html(<steps.TimeStep quoteId="pkq_1" addressId="adr_1" minutes={120} days={[]} />),
    ).toContain('No free times');
  });
});

describe('structured data for jobs and professionals', () => {
  it('prices a job exactly, in rupees', () => {
    const data = pricedService('https://brand.example', {
      name: 'Tile repair',
      summary: 'Up to 20 sq ft',
      path: '/quick-jobs/tile-repair',
      city: 'Bengaluru',
      pricePaise: '106205',
    });
    expect(data).toMatchObject({
      '@type': 'Service',
      offers: { price: '1062.05', priceCurrency: 'INR' },
    });
  });

  it('describes a professional with their trades and a photo when there is one', () => {
    const data = professional('https://brand.example', {
      name: 'Asha Tiles',
      about: '',
      path: '/pros/asha-tiles',
      trades: ['Tiling'],
      image: 'https://m/1',
    });
    expect(data).toMatchObject({
      '@type': 'HomeAndConstructionBusiness',
      knowsAbout: ['Tiling'],
      image: ['https://m/1'],
    });
    expect((data as { description?: string }).description).toBeUndefined();
    expect(
      professional('https://brand.example', { name: 'A', about: 'B', path: '/p', trades: [] }),
    ).not.toHaveProperty('image');
  });

  it('claims a rating only from published reviews', () => {
    const base = { name: 'A', about: 'B', path: '/p', trades: [] };
    expect(
      professional('https://brand.example', { ...base, reviews: { count: 12, average: 4.7 } }),
    ).toMatchObject({
      aggregateRating: {
        '@type': 'AggregateRating',
        ratingValue: 4.7,
        reviewCount: 12,
        bestRating: 5,
        worstRating: 1,
      },
    });
    expect(
      professional('https://brand.example', { ...base, reviews: { count: 0, average: null } }),
    ).not.toHaveProperty('aggregateRating');
  });
});
