// Invoice discounting in Ops (docs/design/lender-financing.md §6, §8; TX-05 screens): the business
// looked up safely by its ID, the states and the lender's decline in words, the open total, a
// revocation the lender is not yet told of, and the page (read only with
// `finance:reconciliation:read`, the lookup form before a business is named, no form that changes
// anything). The session, core-api and the redirect are faked.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AcrossDetail, AcrossRow, BusinessDiscounting } from '../src/lib/invoice-discounting';

const ORG = 'org_0123456789ABCDEFGHJKMNPQRS';
const api = { GET: vi.fn() };
const permissions = { list: ['finance:reconciliation:read'] };

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('../src/lib/server', () => ({
  coreApi: () => api,
  requireStaff: async () => ({
    token: 'tok',
    userId: 'usr_1',
    displayName: null,
    roles: ['finance'],
    permissions: permissions.list,
  }),
  can: (staff: { permissions: string[] }, p: string) => staff.permissions.includes(p),
}));

const lib = await import('../src/lib/invoice-discounting');
const { MODULES } = await import('../src/modules');
const { default: DiscountingPage } =
  await import('../src/app/(shell)/finance/invoice-discounting/page');
const { default: RequestPage } =
  await import('../src/app/(shell)/finance/invoice-discounting/requests/[id]/page');

const consent: BusinessDiscounting['consents'][number] = {
  id: 'fcn_0123456789ABCDEFGHJKMNPQRS',
  lender: 'mock',
  orderId: 'mto_0123456789ABCDEFGHJKMNPQRS',
  fields: ['phone', 'invoice', 'release', 'business_tenure', 'status_updates'],
  version: 'lsp-invoice-consent-v1',
  givenAt: '2026-11-26T06:00:00.000Z',
  expiresAt: '2027-05-25T06:00:00.000Z',
  revokedAt: null,
  lenderNotifiedAt: null,
  state: 'standing',
};

const request = (
  over: Partial<BusinessDiscounting['requests'][number]> = {},
): BusinessDiscounting['requests'][number] => ({
  id: 'fir_0123456789ABCDEFGHJKMNPQRS',
  orderId: 'mto_0123456789ABCDEFGHJKMNPQRS',
  status: 'disbursed',
  invoiceNumber: 'SP/26-27/0001',
  invoicePaise: '2000000',
  expectedReleaseAt: '2026-12-05T06:00:00.000Z',
  lender: 'mock',
  consentId: consent.id,
  hasOffer: false,
  offerExpiresAt: null,
  declineReason: null,
  kfsAcceptedAt: '2026-11-26T07:00:00.000Z',
  disbursedAt: '2026-11-27T07:00:00.000Z',
  coolingOffEndsAt: null,
  closedAt: null,
  createdAt: '2026-11-26T06:00:00.000Z',
  updatedAt: '2026-11-27T07:00:00.000Z',
  ...over,
});

const page = (org?: string, more: Record<string, string> = {}) =>
  DiscountingPage({
    searchParams: Promise.resolve({ ...(org === undefined ? {} : { org }), ...more }),
  });

beforeEach(() => {
  api.GET.mockReset();
  permissions.list = ['finance:reconciliation:read'];
});

describe('the rules', () => {
  it('takes a well-formed business ID only', () => {
    expect(lib.orgOf(` ${ORG} `)).toBe(ORG);
    expect(lib.orgOf('org_x')).toBeNull();
    expect(lib.orgOf(undefined)).toBeNull();
    expect(lib.pageFor(ORG)).toBe(`/finance/invoice-discounting?org=${ORG}`);
  });

  it('says a decline as the lender’s and adds what is open', () => {
    expect(lib.declineLine(request({ status: 'declined', declineReason: 'Over limit' }))).toBe(
      'The lender (mock) declined: Over limit',
    );
    expect(lib.declineLine(request({ status: 'declined' }))).toBe('The lender (mock) declined.');
    expect(lib.declineLine(request())).toBeNull();
    expect(
      lib.openPaise([request(), request({ status: 'closed' }), request({ status: 'submitted' })]),
    ).toBe(4_000_000n);
  });

  it('knows a revocation the lender is not yet told of, and what a consent shares', () => {
    expect(
      lib.lenderUntold({ revokedAt: '2026-11-27T00:00:00.000Z', lenderNotifiedAt: null }),
    ).toBe(true);
    expect(lib.lenderUntold(consent)).toBe(false);
    expect(lib.fieldsLine(consent.fields)).toBe(
      'phone, invoice, release day, tenure, status updates',
    );
    expect(Object.keys(lib.REQUEST_STATE)).toHaveLength(8);
    expect(lib.CONSENT_STATE.ended.text).toBe('Ended');
  });

  it('is in Finance’s navigation for whom may read reconciliation', () => {
    expect(MODULES.find((m) => m.key === 'invoice-discounting')).toMatchObject({
      href: '/finance/invoice-discounting',
      section: 'Finance',
      permission: 'finance:reconciliation:read',
    });
  });
});

describe('the page', () => {
  it('shows the lookup before a business is named, and never reads a malformed one', async () => {
    api.GET.mockResolvedValue({ data: { requests: [], next: null } });
    const html = renderToStaticMarkup(await page());
    expect(html).toContain('name="org"');
    expect(html).toContain('Type a business’s ID');
    renderToStaticMarkup(await page('org_bad'));
    // FG-11: with no business named, every business's list is read instead.
    expect(api.GET.mock.calls.map((c) => c[0])).toEqual([
      '/admin/invoice-discounting/requests',
      '/admin/invoice-discounting/requests',
    ]);
  });

  it('reads a business’s requests and consents, with nothing to change', async () => {
    api.GET.mockResolvedValue({
      data: {
        requests: [
          request(),
          request({
            id: 'fir_0123456789ABCDEFGHJKMNPQ02',
            status: 'declined',
            declineReason: 'Over our limit',
            disbursedAt: null,
          }),
        ],
        consents: [
          consent,
          {
            ...consent,
            id: 'fcn_0123456789ABCDEFGHJKMNPQ02',
            state: 'revoked',
            revokedAt: '2026-11-27T00:00:00.000Z',
          },
        ],
        // TP-09: a contractor's advance on a milestone, read beside the invoices.
        milestoneRequests: [
          {
            id: 'fir_0123456789ABCDEFGHJKMNPQ03',
            milestoneId: 'pms_0123456789ABCDEFGHJKMNPQRS',
            consentId: 'fcn_0123456789ABCDEFGHJKMNPQ03',
            status: 'disbursed',
            label: 'Milestone 2: Tiling',
            amountPaise: '20000000',
            expectedReleaseAt: '2026-12-02T06:00:00.000Z',
            lender: 'mock',
            declineReason: null,
            disbursedAt: '2026-11-26T06:00:00.000Z',
            closedAt: null,
            createdAt: '2026-11-25T06:00:00.000Z',
            consentState: 'standing',
          },
        ],
      },
    });
    const html = renderToStaticMarkup(await page(ORG));
    expect(api.GET).toHaveBeenCalledWith('/admin/orgs/{orgId}/invoice-discounting', {
      params: { path: { orgId: ORG } },
    });
    expect(html).toContain('Paid by the lender');
    expect(html).toContain('The lender (mock) declined: Over our limit');
    expect(html).toContain('₹20,000');
    expect(html).toContain('The lender is not yet told; retried.');
    expect(html).toContain(`href="/marketplace/suppliers/${ORG}"`);
    expect(html).toContain('Milestone 2: Tiling');
    expect(html).toContain('data-slot="milestone-request"');
    expect(html).not.toContain('method="post"');
    expect((html.match(/<form/g) ?? []).length).toBe(1);
  });

  it('says when it did not load, and is not found without the permission', async () => {
    api.GET.mockResolvedValue({ data: undefined, error: { error: { code: 'X' } } });
    expect(renderToStaticMarkup(await page(ORG))).toContain('It did not load');
    permissions.list = ['commerce:read'];
    await expect(page(ORG)).rejects.toThrow('not found');
  });
});

// ---- FG-11: every business's requests, and one in full ----

const REQ = 'fir_0123456789ABCDEFGHJKMNPQRS';
const across = (over: Partial<AcrossRow> = {}): AcrossRow => ({
  id: REQ,
  orgId: ORG,
  subjectKind: 'order',
  orderId: 'mto_0123456789ABCDEFGHJKMNPQRS',
  milestoneId: null,
  status: 'approved',
  label: 'SP/26-27/0001',
  amountPaise: '2000000',
  expectedReleaseAt: '2026-12-05T06:00:00.000Z',
  lender: 'mock',
  declineReason: null,
  consentId: consent.id,
  consentState: 'standing',
  kfsAcceptedAt: null,
  disbursedAt: null,
  closedAt: null,
  createdAt: '2026-11-26T06:00:00.000Z',
  updatedAt: '2026-11-26T06:00:00.000Z',
  ...over,
});
const { orderId: subjectId, ...consentRest } = consent;
const detail = (over: Partial<AcrossDetail> = {}): AcrossDetail => ({
  ...across(),
  consent: { ...consentRest, subjectId, fields: [...consent.fields] },
  kfs: {
    version: 'mock-kfs-v1',
    lender: 'Mock Finance Ltd',
    invoicePaise: '2000000',
    advancePaise: '1800000',
    discountChargePaise: '30000',
    processingFeePaise: '5000',
    processingFeeGstPaise: '900',
    aprBps: 1850,
    repayOn: '2026-12-05',
    withRecourse: true,
    coolingOffDays: 3,
    grievanceOfficer: 'Grievance Officer, Mock Finance',
  },
  kfsShownAt: '2026-11-26T06:30:00.000Z',
  kfsVersion: null,
  offerExpiresAt: '2026-11-29T06:00:00.000Z',
  sharedState: 'held',
  sharedAt: '2026-11-26T07:00:00.000Z',
  ...over,
});

describe('across businesses (FG-11): the rules', () => {
  it('reads the filters from the URL and keeps them in every link', () => {
    expect(lib.filterOf({ status: 'declined', kind: 'milestone' })).toEqual({
      status: 'declined',
      kind: 'milestone',
    });
    expect(lib.filterOf({ status: 'nonsense', kind: 'x' })).toEqual({});
    expect(lib.listHref({})).toBe('/finance/invoice-discounting');
    expect(lib.listHref({ status: 'approved', kind: 'order' }, REQ)).toBe(
      `/finance/invoice-discounting?status=approved&kind=order&before=${REQ}`,
    );
    expect(lib.listHref({}, 'fir_bad')).toBe('/finance/invoice-discounting');
    const tabs = lib.stateTabs({ kind: 'milestone', status: 'closed' });
    expect(tabs[0]).toEqual({
      key: 'all',
      label: 'All',
      href: '/finance/invoice-discounting?kind=milestone',
    });
    expect(tabs.find((t) => t.key === 'approved')?.label).toBe('Lender offered');
    expect(tabs).toHaveLength(9);
  });

  it('names what a request is on, the payment state sent and the lender’s rate', () => {
    expect(lib.subjectOf(across())).toEqual({
      label: 'Invoice',
      id: 'mto_0123456789ABCDEFGHJKMNPQRS',
      href: '/marketplace/orders/mto_0123456789ABCDEFGHJKMNPQRS',
    });
    expect(
      lib.subjectOf(across({ subjectKind: 'milestone', orderId: null, milestoneId: 'pms_1' })),
    ).toEqual({ label: 'Milestone', id: 'pms_1', href: null });
    expect(lib.sharedLine({ sharedState: null, sharedAt: null }, () => 'x')).toBe(
      'Nothing sent yet',
    );
    expect(lib.sharedLine({ sharedState: 'released_to_seller', sharedAt: 'a' }, () => 'then')).toBe(
      'released to seller, then',
    );
    expect(lib.sharedLine({ sharedState: 'held', sharedAt: null }, () => 'then')).toBe('held');
    expect(lib.aprText(1850)).toBe('18.50% a year');
    expect(lib.requestPage(REQ)).toBe(`/finance/invoice-discounting/requests/${REQ}`);
  });
});

describe('across businesses (FG-11): the screens', () => {
  it('lists every business’s requests with their filters and the next page', async () => {
    api.GET.mockResolvedValue({
      data: {
        requests: [
          across(),
          across({
            id: 'fir_0123456789ABCDEFGHJKMNPQ02',
            subjectKind: 'milestone',
            orderId: null,
            milestoneId: 'pms_0123456789ABCDEFGHJKMNPQRS',
            label: 'Milestone 2: Tiling',
            consentState: 'revoked',
          }),
        ],
        next: 'fir_0123456789ABCDEFGHJKMNPQ02',
      },
    });
    const html = renderToStaticMarkup(
      await page(undefined, { status: 'approved', kind: 'order', before: REQ }),
    );
    expect(api.GET).toHaveBeenCalledWith('/admin/invoice-discounting/requests', {
      params: { query: { status: 'approved', kind: 'order', before: REQ } },
    });
    expect(html).toContain(`href="/finance/invoice-discounting/requests/${REQ}"`);
    expect(html).toContain(`href="/finance/invoice-discounting?org=${ORG}"`);
    expect(html).toContain('Milestone 2: Tiling');
    expect(html).toContain('Consent revoked');
    expect(html).toContain('Older');
    expect(html).toContain('Newest');
    expect(html).not.toContain('method="post"');
  });

  it('says when the list is empty or did not load', async () => {
    api.GET.mockResolvedValue({ data: { requests: [], next: null } });
    expect(renderToStaticMarkup(await page())).toContain('No request is in this view.');
    api.GET.mockRejectedValue(new Error('down'));
    expect(renderToStaticMarkup(await page())).toContain('It did not load');
  });

  it('reads one request with its consent and the lender’s terms, read only', async () => {
    api.GET.mockResolvedValue({ data: detail(), response: { status: 200 } });
    const html = renderToStaticMarkup(await RequestPage({ params: Promise.resolve({ id: REQ }) }));
    expect(api.GET).toHaveBeenCalledWith('/admin/invoice-discounting/requests/{requestId}', {
      params: { path: { requestId: REQ } },
    });
    expect(html).toContain('Mock Finance Ltd’s key fact statement');
    expect(html).toContain('18.50% a year');
    expect(html).toContain('With recourse to the business');
    expect(html).toContain('Offer open until');
    expect(html).toContain('In force');
    expect(html).not.toContain('<form');
  });

  it('is not found for a malformed id, a missing request or without the permission', async () => {
    await expect(RequestPage({ params: Promise.resolve({ id: 'fir_bad' }) })).rejects.toThrow(
      'not found',
    );
    api.GET.mockResolvedValue({ response: { status: 404 } });
    await expect(RequestPage({ params: Promise.resolve({ id: REQ }) })).rejects.toThrow(
      'not found',
    );
    api.GET.mockResolvedValue({ response: { status: 500 } });
    expect(
      renderToStaticMarkup(await RequestPage({ params: Promise.resolve({ id: REQ }) })),
    ).toContain('It did not load');
    permissions.list = ['commerce:read'];
    await expect(RequestPage({ params: Promise.resolve({ id: REQ }) })).rejects.toThrow(
      'not found',
    );
  });
});
