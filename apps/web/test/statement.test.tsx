// The customer's statement (TF-UI-11): each line names what it paid for in words and leads to its
// page when there is one; the totals; refunds said as refunds; a table for wide screens and a
// record per line for a phone; nothing to show and Payments down, each said in words.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { served } from './default-edition';

type StatementView = import('../src/lib/account/types').StatementView;
type StatementLineView = import('../src/lib/account/types').StatementLineView;

const money = (amountPaise: string) => ({ amountPaise, currency: 'INR' as const });

const line = (over: Partial<StatementLineView> & Pick<StatementLineView, 'id' | 'subject'>) =>
  ({
    kind: 'payment',
    at: '2026-10-20T06:30:00.000Z',
    amount: money('1000000'),
    status: 'held',
    custody: 'pa',
    refundKind: null,
    holdId: over.id,
    ...over,
  }) as StatementLineView;

const LINES: StatementLineView[] = [
  line({
    id: 'rfd_1',
    kind: 'refund',
    status: 'completed',
    refundKind: 'hold',
    holdId: 'hld_3',
    amount: money('118000'),
    subject: { kind: 'quick_job', jobId: 'qjb_1', serviceCode: 'plumbing', packageName: 'Tap fix' },
  }),
  line({
    id: 'hld_1',
    custody: 'escrow_bank',
    subject: {
      kind: 'milestone',
      projectId: 'prj_1',
      serviceCode: 'kitchen',
      milestone: 'Handover',
    },
  }),
  line({
    id: 'hld_2',
    subject: { kind: 'inspection', projectId: 'prj_1', serviceCode: 'kitchen' },
  }),
  line({
    id: 'hld_3',
    status: 'refunded',
    subject: { kind: 'quick_job', jobId: 'qjb_1', serviceCode: 'plumbing', packageName: 'Tap fix' },
  }),
  line({
    id: 'hld_4',
    status: 'released',
    subject: {
      kind: 'order',
      orderId: 'mto_1',
      checkoutId: null,
      projectId: 'prj_1',
      serviceCode: 'kitchen',
    },
  }),
  line({
    id: 'hld_5',
    subject: {
      kind: 'order',
      orderId: 'mto_2',
      checkoutId: 'cco_1',
      projectId: null,
      serviceCode: null,
    },
  }),
  line({
    id: 'hld_6',
    subject: { kind: 'enquiry_booking', enquiryId: 'enq_1', serviceCode: 'venue_hire' },
  }),
  line({ id: 'hld_7', subject: { kind: 'other', purpose: 'payment_link' } }),
  line({
    id: 'rfd_2',
    kind: 'refund',
    status: 'requested',
    refundKind: 'excess_payment',
    custody: null,
    amount: money('50'),
    subject: { kind: 'other', purpose: null },
  }),
];

const answer: { data: StatementView | undefined } = { data: undefined };

vi.mock('../src/lib/account/session', () => ({
  requireCustomer: async () => ({ token: 'tok_1', userId: 'usr_1', displayName: 'Asha' }),
  coreApi: () => ({
    GET: async () => ({
      data: answer.data,
      response: { status: answer.data ? 200 : 503 },
    }),
  }),
}));
vi.mock('../src/lib/account/services', () => ({
  serviceNames: async () =>
    new Map([
      ['kitchen', 'Kitchen remodel'],
      ['plumbing', 'Plumbing'],
    ]),
}));

const { default: StatementPage } = await import('../src/app/account/(signed-in)/statement/page');
const { statementRows, subjectHref, subjectTitle } = await import('../src/lib/account/statement');
const { translator } = await import('../src/i18n/catalogue');
const { day } = await import('../src/lib/account/format');
const { accountStatement } = await import('../src/i18n/messages/account-statement');

const t = translator('en', accountStatement);
const names = new Map([['kitchen', 'Kitchen remodel']]);
const page = async () => renderToStaticMarkup(await StatementPage());

describe('the statement’s lines in words (TF-UI-11)', () => {
  it('names what each line paid for, falling back to the service’s code', () => {
    expect(LINES.map((l) => subjectTitle(l.subject, names, t))).toEqual([
      'Tap fix (Plumbing)',
      'Kitchen remodel: Handover',
      'Site inspection, Kitchen remodel',
      'Tap fix (Plumbing)',
      'Materials for Kitchen remodel',
      'Shop order',
      'Booking: Venue hire',
      'A payment link',
      'A payment',
    ]);
  });

  it('leads to the project, job, order or enquiry, and nowhere for the rest', () => {
    expect(LINES.map((l) => subjectHref(l.subject))).toEqual([
      '/account/jobs/qjb_1',
      '/account/projects/prj_1',
      '/account/projects/prj_1',
      '/account/jobs/qjb_1',
      '/account/materials-orders/mto_1',
      '/account/orders/cco_1',
      '/account/enquiries/enq_1',
      null,
      null,
    ]);
    // An order whose project is not named: the order, leading nowhere.
    const bare = {
      kind: 'order' as const,
      orderId: 'mto_3',
      checkoutId: null,
      projectId: null,
      serviceCode: null,
    };
    expect(subjectHref(bare)).toBeNull();
    expect(subjectTitle(bare, names, t)).toBe('An order');
    // Ids go into a path encoded, whatever they hold.
    const odd = {
      kind: 'quick_job' as const,
      jobId: 'qjb_1/../x?y',
      serviceCode: 'p',
      packageName: 'P',
    };
    expect(subjectHref(odd)).toBe('/account/jobs/qjb_1%2F..%2Fx%3Fy');
  });

  it('says the kind, amount, state and what is unusual about each line', () => {
    const rows = statementRows(LINES, names, t);
    expect(rows[0]).toMatchObject({
      kind: 'Refund',
      isRefund: true,
      amount: '₹1,180',
      status: { label: 'Completed', tone: 'success' },
      notes: [],
      reference: 'rfd_1',
      date: day('2026-10-20T06:30:00.000Z'),
    });
    expect(rows[1]).toMatchObject({
      kind: 'Paid',
      amount: '₹10,000',
      status: { label: 'Held safely', tone: 'brand' },
      notes: ['In the escrow bank account'],
    });
    expect(rows[3]?.status).toEqual({ label: 'Refunded', tone: 'neutral' });
    expect(rows[8]).toMatchObject({
      amount: '₹0.50',
      status: { label: 'Asked for', tone: 'info' },
      notes: ['An extra payment returned'],
    });
    const platform = line({
      id: 'rfd_9',
      kind: 'refund',
      refundKind: 'platform',
      subject: { kind: 'other', purpose: 'order' },
    });
    expect(statementRows([platform], names, t)[0]).toMatchObject({
      title: 'An order',
      notes: ['Refunded by us'],
    });
  });
});

describe('the statement page (TF-UI-11)', () => {
  it('shows the totals, then every line as a table and as records for a phone', async () => {
    answer.data = {
      held: money('2500000'),
      refunding: money('5000'),
      lines: LINES,
      truncated: false,
    };
    const html = await page();
    expect(html).not.toContain('Only your most recent payments');
    expect(html).toContain('Your payments');
    expect(html).toMatch(/data-slot="statement-held"[\s\S]*?₹25,000/);
    expect(html).toMatch(/data-slot="statement-refunding"[\s\S]*?₹50/);
    // One record and one table row per line, refunds marked as refunds.
    expect(html.match(/data-slot="statement-line"/g)).toHaveLength(LINES.length);
    expect(html.match(/data-slot="statement-row"/g)).toHaveLength(LINES.length);
    expect(html.match(/data-kind="refund"/g)).toHaveLength(4);
    // A line links to its project or order where the default edition has the page.
    for (const href of ['/account/projects/prj_1', '/account/orders/cco_1']) {
      expect(html.includes(`href="${href}"`)).toBe(served(href));
    }
    expect(html).toContain('Kitchen remodel: Handover');
    expect(html).toContain('Ref. hld_1');
    expect(html).toContain('<caption');
  });

  it('says when only the most recent lines are shown', async () => {
    answer.data = { held: money('0'), refunding: money('0'), lines: LINES, truncated: true };
    const html = await page();
    expect(html).toContain('Only your most recent payments and refunds are shown here.');
    expect(html.match(/data-slot="statement-line"/g)).toHaveLength(LINES.length);
  });

  it('says there is nothing yet', async () => {
    answer.data = { held: money('0'), refunding: money('0'), lines: [], truncated: false };
    const html = await page();
    expect(html).toContain('No transactions in this statement.');
    expect(html).not.toContain('data-slot="statement-line"');
  });

  it('says so when Payments cannot be reached', async () => {
    answer.data = undefined;
    const html = await page();
    expect(html).toContain('role="alert"');
    expect(html).toContain('We could not load your statement just now.');
  });
});
