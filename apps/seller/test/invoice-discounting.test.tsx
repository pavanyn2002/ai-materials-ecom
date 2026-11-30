// Invoice discounting in Seller Hub (docs/design/lender-financing.md §3 to §6, L1 to L8; TX-05
// screens): the words for each state and reason, whose decision a decline is (the lender's), the
// KFS's lines and charges, what an owner may do in each state, the forms read safely (the consent
// ticked to the version shown, the KFS accepted by its version), the pages (the overview with its
// eligible invoices, the consent page, a request with its offer, a member's view) and the actions
// sending each form to its route. The session, core-api and the redirect are faked.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  aprText,
  decisionLine,
  errorOf,
  isOpen,
  kfsCharges,
  kfsLines,
  lenderOf,
  noticeOf,
  ownerMoves,
  parseAccept,
  parseAsk,
  PROBLEM_TEXT,
  type Kfs,
  type Overview,
  type RequestDetail,
} from '../src/lib/invoice-discounting';

const fake = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  isOwner: true,
  org: 'org_0123456789ABCDEFGHJKMNPQRS',
}));

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('../src/lib/session', () => ({
  requireSeller: async () => ({ token: 't', org: { id: fake.org }, isOwner: fake.isOwner }),
  requireOwner: async (next: string) => {
    if (!fake.isOwner) throw new Error(`redirect ${next}?error=owners_only`);
    return { token: 't', org: { id: fake.org }, isOwner: true };
  },
  coreApi: () => ({ GET: fake.get, POST: fake.post }),
}));

const actions = await import('../src/app/(hub)/invoice-discounting/actions');
const { default: OverviewPage } = await import('../src/app/(hub)/invoice-discounting/page');
const { default: AskPage } =
  await import('../src/app/(hub)/invoice-discounting/ask/[orderId]/page');
const { default: RequestPage } = await import('../src/app/(hub)/invoice-discounting/[id]/page');

const ORDER = 'mto_0123456789ABCDEFGHJKMNPQRS';
const OTHER_ORDER = 'mto_0123456789ABCDEFGHJKMNPQ02';
const REQUEST = 'fir_0123456789ABCDEFGHJKMNPQRS';
const CONSENT = 'fcn_0123456789ABCDEFGHJKMNPQRS';
const LENDER = 'Mock Finance Ltd (NBFC)';

const kfs: Kfs = {
  version: 'mock-invoice-kfs-1',
  lender: LENDER,
  invoicePaise: '2000000',
  advancePaise: '1800000',
  discountChargePaise: '30000',
  processingFeePaise: '50000',
  processingFeeGstPaise: '9000',
  aprBps: 1800,
  repayOn: '2026-12-20',
  withRecourse: true,
  coolingOffDays: 1,
  grievanceOfficer: 'Grievance Officer, grievance@mockfinance.example',
};

const detail = (over: Partial<RequestDetail> = {}): RequestDetail => ({
  id: REQUEST,
  orderId: ORDER,
  status: 'approved',
  invoiceNumber: 'SP/26-27/0001',
  invoicePaise: '2000000',
  expectedReleaseAt: '2026-12-05T06:00:00.000Z',
  lender: 'mock',
  consent: {
    id: CONSENT,
    lender: 'mock',
    orderId: ORDER,
    fields: ['phone', 'invoice', 'release', 'business_tenure', 'status_updates'],
    version: 'lsp-invoice-consent-v1',
    givenAt: '2026-11-26T06:00:00.000Z',
    expiresAt: '2027-05-25T06:00:00.000Z',
    revokedAt: null,
    lenderNotifiedAt: null,
    state: 'standing',
  },
  hasOffer: true,
  offerExpiresAt: '2099-11-28T06:00:00.000Z',
  declineReason: null,
  kfsAcceptedAt: null,
  disbursedAt: null,
  coolingOffEndsAt: null,
  closedAt: null,
  createdAt: '2026-11-26T06:00:00.000Z',
  updatedAt: '2026-11-26T06:00:00.000Z',
  kfs,
  kfsShownAt: '2026-11-26T06:05:00.000Z',
  continueUrl: 'https://lender.example/journey/abc',
  ...over,
});

const overview = (over: Partial<Overview> = {}): Overview => ({
  offered: true,
  lender: LENDER,
  consent: {
    version: 'lsp-invoice-consent-v1',
    text: 'I ask the platform to send Mock Finance Ltd (NBFC), a regulated lender, my verified mobile number…',
    fields: ['phone', 'invoice', 'release', 'business_tenure', 'status_updates'],
    days: 180,
  },
  limits: {
    minInvoicePaise: '1000000',
    maxInvoicePaise: '500000000',
    maxOpenRequests: 20,
    maxOpenPaise: '1000000000',
    minDaysToRelease: 1,
  },
  invoices: [
    {
      orderId: ORDER,
      invoiceNumber: 'SP/26-27/0001',
      amountPaise: '2000000',
      releaseAt: '2026-12-05T06:00:00.000Z',
      eligible: true,
      problems: [],
    },
    {
      orderId: OTHER_ORDER,
      invoiceNumber: null,
      amountPaise: '500000',
      releaseAt: null,
      eligible: false,
      problems: ['INVOICE_NOT_ISSUED', 'INVOICE_AMOUNT'],
    },
  ],
  requests: [],
  ...over,
});

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
};

async function landed(run: Promise<unknown>): Promise<string> {
  try {
    await run;
  } catch (error) {
    return (error as Error).message;
  }
  return 'no redirect';
}

beforeEach(() => {
  fake.get.mockReset();
  fake.post.mockReset();
  fake.isOwner = true;
});

describe('the words', () => {
  it('names a decline as the lender’s, with its reason', () => {
    expect(decisionLine({ status: 'declined', declineReason: 'Over our limit' }, LENDER)).toBe(
      `${LENDER} declined: Over our limit`,
    );
    expect(decisionLine({ status: 'declined', declineReason: null }, LENDER)).toBe(
      `${LENDER} declined the request.`,
    );
    expect(decisionLine({ status: 'approved', declineReason: null }, LENDER)).toBeNull();
  });

  it('names the lender from its KFS, the configured one, or its key', () => {
    expect(lenderOf({ lender: 'mock', kfs }, 'Other')).toBe(LENDER);
    expect(lenderOf({ lender: 'mock', kfs: null }, 'Configured')).toBe('Configured');
    expect(lenderOf({ lender: 'mock' }, null)).toBe('mock');
  });

  it('adds the KFS charges in paise and says the APR and recourse', () => {
    expect(kfsCharges(kfs)).toBe(89_000n);
    expect(aprText(1800)).toBe('18%');
    expect(aprText(1250)).toBe('12.5%');
    const lines = Object.fromEntries(kfsLines(kfs).map((l) => [l.key, l.value]));
    expect(lines.advance).toBe('₹18,000');
    expect(lines.charges).toBe('₹890');
    expect(lines.recourse).toMatch(/With recourse/);
    expect(lines.cooling).toMatch(/^1 day /);
    const without = Object.fromEntries(
      kfsLines({ ...kfs, withRecourse: false, coolingOffDays: 3 }).map((l) => [l.key, l.value]),
    );
    expect(without.recourse).toMatch(/Without recourse/);
    expect(without.cooling).toMatch(/^3 days /);
  });

  it('knows open states, every reason, and says only codes it wrote', () => {
    expect(isOpen('disbursed')).toBe(true);
    expect(isOpen('closed')).toBe(false);
    expect(Object.keys(PROBLEM_TEXT)).toHaveLength(9);
    expect(noticeOf('revoked')).toMatch(/Consent revoked/);
    expect(noticeOf('toString')).toBeUndefined();
    expect(errorOf('FINANCING_UNAVAILABLE')).toMatch(/kept/);
    expect(errorOf('INVOICE_MATCH_HOLD')).toMatch(/Matching/);
    expect(errorOf('SOMETHING_NEW')).toBe('That did not work. Try again.');
    expect(errorOf(undefined)).toBeUndefined();
  });
});

describe('what an owner may do', () => {
  const at = new Date('2026-11-27T00:00:00.000Z');
  it('accepts a live offer, withdraws before the lender pays, revokes a standing consent', () => {
    expect(ownerMoves(detail(), true, at)).toEqual({ accept: true, withdraw: true, revoke: true });
    expect(
      ownerMoves(detail({ offerExpiresAt: '2026-11-26T00:00:00.000Z' }), true, at).accept,
    ).toBe(false);
    expect(ownerMoves(detail({ status: 'accepted' }), true, at)).toMatchObject({
      accept: false,
      withdraw: true,
    });
    expect(ownerMoves(detail({ status: 'disbursed' }), true, at).withdraw).toBe(false);
    const revoked = detail({ consent: { ...detail().consent, state: 'revoked' } });
    expect(ownerMoves(revoked, true, at).revoke).toBe(false);
    expect(Object.values(ownerMoves(detail(), false, at))).not.toContain(true);
  });
});

describe('the forms', () => {
  it('sends an ask only with the consent ticked, to the version shown', () => {
    const ask = { orderId: ORDER, consentVersion: 'lsp-invoice-consent-v1', consent: 'yes' };
    expect(parseAsk(form(ask))).toEqual({
      ok: true,
      value: { orderId: ORDER, consent: { accepted: true, version: 'lsp-invoice-consent-v1' } },
    });
    expect(parseAsk(form({ ...ask, consent: '' }))).toEqual({
      ok: false,
      error: 'consent_required',
    });
    expect(parseAsk(form({ ...ask, orderId: '../x' }))).toEqual({ ok: false, error: 'form' });
    expect(parseAsk(form({ ...ask, consentVersion: 'a b' }))).toEqual({ ok: false, error: 'form' });
  });

  it('accepts only with the KFS read, by its version', () => {
    const accept = { requestId: REQUEST, kfsVersion: 'mock-invoice-kfs-1', read: 'yes' };
    expect(parseAccept(form(accept))).toEqual({
      ok: true,
      value: { requestId: REQUEST, kfsVersion: 'mock-invoice-kfs-1' },
    });
    expect(parseAccept(form({ ...accept, read: '' }))).toEqual({ ok: false, error: 'kfs_unread' });
    expect(parseAccept(form({ ...accept, requestId: 'x' }))).toEqual({ ok: false, error: 'form' });
  });
});

describe('the pages', () => {
  it('lists the invoices with an ask on an eligible one and the reasons on another', async () => {
    fake.get.mockResolvedValue({ data: overview(), response: { status: 200 } });
    const html = renderToStaticMarkup(
      await OverviewPage({ searchParams: Promise.resolve({ notice: 'withdrawn' }) }),
    );
    expect(html).toContain(`href="/invoice-discounting/ask/${ORDER}"`);
    expect(html).not.toContain(`href="/invoice-discounting/ask/${OTHER_ORDER}"`);
    expect(html).toContain('Its invoice is not issued yet');
    expect(html).toContain('Withdrawn. The lender is told');
    expect(html).toContain('we do not lend, decide, hold or collect');
  });

  it('shows requests with the lender’s decline, and no ask for a member', async () => {
    fake.isOwner = false;
    const declined = { ...detail({ status: 'declined', declineReason: 'Over our limit' }) };
    const { kfs: _k, kfsShownAt: _s, continueUrl: _c, ...listed } = declined;
    fake.get.mockResolvedValue({
      data: overview({ requests: [{ ...listed, kfs: undefined } as never] }),
      response: { status: 200 },
    });
    const html = renderToStaticMarkup(await OverviewPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain(`href="/invoice-discounting/${REQUEST}"`);
    expect(html).toContain(`${LENDER} declined: Over our limit`);
    expect(html).not.toContain('/invoice-discounting/ask/');
  });

  it('says when it is not on offer, and when the money cannot be read', async () => {
    fake.get.mockResolvedValueOnce({
      data: overview({ offered: false }),
      response: { status: 200 },
    });
    const off = renderToStaticMarkup(await OverviewPage({ searchParams: Promise.resolve({}) }));
    expect(off).toContain('not on offer for your business yet');
    expect(off).not.toContain('/invoice-discounting/ask/');
    fake.get.mockResolvedValueOnce({ data: undefined, response: { status: 403 } });
    const forbidden = renderToStaticMarkup(
      await OverviewPage({ searchParams: Promise.resolve({}) }),
    );
    expect(forbidden).toContain('Only members who see your business’s money');
  });

  it('asks for the consent with every field, its text and its revocation', async () => {
    fake.get.mockResolvedValue({ data: overview(), response: { status: 200 } });
    const page = (orderId: string) =>
      AskPage({ params: Promise.resolve({ orderId }), searchParams: Promise.resolve({}) });
    const html = renderToStaticMarkup(await page(ORDER));
    expect(html).toContain('Your verified mobile number');
    expect(html).toContain('I ask the platform to send Mock Finance Ltd');
    expect(html).toContain('180 days');
    expect(html).toContain('revoke it at any time');
    expect(html).toContain('name="consent"');
    expect(html).toContain('value="lsp-invoice-consent-v1"');
    const blocked = renderToStaticMarkup(await page(OTHER_ORDER));
    expect(blocked).not.toContain('<form');
    expect(blocked).toContain('its invoice is not issued yet');
    fake.isOwner = false;
    expect(renderToStaticMarkup(await page(ORDER))).not.toContain('<form');
    await expect(page('mto_0123456789ABCDEFGHJKMNPQ99')).rejects.toThrow('not found');
    await expect(page('x')).rejects.toThrow('not found');
  });

  it('shows the lender’s KFS with the accept form, the lender’s journey and the consent', async () => {
    fake.get.mockImplementation(async (path: string) =>
      path.endsWith('{requestId}')
        ? { data: detail(), response: { status: 200 } }
        : { data: overview(), response: { status: 200 } },
    );
    const page = () =>
      RequestPage({ params: Promise.resolve({ id: REQUEST }), searchParams: Promise.resolve({}) });
    const html = renderToStaticMarkup(await page());
    expect(html).toContain('data-slot="discount-kfs"');
    expect(html).toContain('Advance the lender pays you');
    expect(html).toContain('₹18,000');
    expect(html).toContain('Accept the offer');
    expect(html).toContain('value="mock-invoice-kfs-1"');
    expect(html).toContain('href="https://lender.example/journey/abc"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('Revoke the consent');
    expect(html).toContain('Withdraw the request');
  });

  it('says what was paid and when it is repaid, with no withdrawal after the lender paid', async () => {
    fake.get.mockImplementation(async (path: string) =>
      path.endsWith('{requestId}')
        ? {
            data: detail({
              status: 'disbursed',
              kfsAcceptedAt: '2026-11-26T07:00:00.000Z',
              disbursedAt: '2026-11-27T07:00:00.000Z',
              coolingOffEndsAt: '2026-11-28T07:00:00.000Z',
              continueUrl: 'javascript:alert(1)',
            }),
            response: { status: 200 },
          }
        : { data: overview(), response: { status: 200 } },
    );
    const html = renderToStaticMarkup(
      await RequestPage({
        params: Promise.resolve({ id: REQUEST }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(html).toContain('Repay Mock Finance Ltd (NBFC) by');
    expect(html).toContain('we do not take it from your payout');
    expect(html).not.toContain('Withdraw the request');
    expect(html).not.toContain('Accept the offer');
    expect(html).not.toContain('alert(1)');
  });

  it('shows a member no request, and is not found for another business’s or a bad id', async () => {
    fake.isOwner = false;
    const member = renderToStaticMarkup(
      await RequestPage({
        params: Promise.resolve({ id: REQUEST }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(member).toContain('Only an owner');
    expect(fake.get).not.toHaveBeenCalled();
    fake.isOwner = true;
    fake.get.mockResolvedValue({ data: undefined, response: { status: 404 } });
    await expect(
      RequestPage({ params: Promise.resolve({ id: REQUEST }), searchParams: Promise.resolve({}) }),
    ).rejects.toThrow('not found');
    await expect(
      RequestPage({ params: Promise.resolve({ id: 'x' }), searchParams: Promise.resolve({}) }),
    ).rejects.toThrow('not found');
  });
});

describe('the actions', () => {
  const ASK = { orderId: ORDER, consentVersion: 'lsp-invoice-consent-v1', consent: 'yes' };

  it('asks with the consent and opens the request', async () => {
    fake.post.mockResolvedValue({ data: { id: REQUEST } });
    expect(await landed(actions.askForAdvance(form(ASK)))).toBe(
      `redirect /invoice-discounting/${REQUEST}?notice=asked`,
    );
    expect(fake.post).toHaveBeenCalledWith('/v1/orgs/{orgId}/invoice-discounting/requests', {
      params: { path: { orgId: fake.org } },
      body: { orderId: ORDER, consent: { accepted: true, version: 'lsp-invoice-consent-v1' } },
    });
  });

  it('sends nothing without the consent ticked, or for a member', async () => {
    expect(await landed(actions.askForAdvance(form({ ...ASK, consent: '' })))).toBe(
      `redirect /invoice-discounting/ask/${ORDER}?error=consent_required`,
    );
    expect(await landed(actions.askForAdvance(form({ ...ASK, orderId: 'x' })))).toBe(
      'redirect /invoice-discounting?error=form',
    );
    fake.isOwner = false;
    expect(await landed(actions.askForAdvance(form(ASK)))).toContain('error=owners_only');
    expect(fake.post).not.toHaveBeenCalled();
  });

  it('says core-api’s refusal on the ask page', async () => {
    fake.post.mockResolvedValue({ error: { error: { code: 'FINANCING_UNAVAILABLE' } } });
    expect(await landed(actions.askForAdvance(form(ASK)))).toBe(
      `redirect /invoice-discounting/ask/${ORDER}?error=FINANCING_UNAVAILABLE`,
    );
  });

  it('accepts by the KFS version read, and only with the box ticked', async () => {
    fake.post.mockResolvedValueOnce({ data: detail({ status: 'accepted' }) });
    const accept = { requestId: REQUEST, kfsVersion: 'mock-invoice-kfs-1', read: 'yes' };
    expect(await landed(actions.acceptOffer(form(accept)))).toBe(
      `redirect /invoice-discounting/${REQUEST}?notice=accepted`,
    );
    expect(fake.post).toHaveBeenCalledWith(
      '/v1/orgs/{orgId}/invoice-discounting/requests/{requestId}/accept',
      {
        params: { path: { orgId: fake.org, requestId: REQUEST } },
        body: { kfsVersion: 'mock-invoice-kfs-1' },
      },
    );
    expect(await landed(actions.acceptOffer(form({ ...accept, read: '' })))).toBe(
      `redirect /invoice-discounting/${REQUEST}?error=kfs_unread`,
    );
    fake.post.mockResolvedValueOnce({ error: { error: { code: 'KFS_CHANGED' } } });
    expect(await landed(actions.acceptOffer(form(accept)))).toBe(
      `redirect /invoice-discounting/${REQUEST}?error=KFS_CHANGED`,
    );
    expect(await landed(actions.acceptOffer(form({ ...accept, requestId: 'x' })))).toBe(
      'redirect /invoice-discounting?error=form',
    );
  });

  it('withdraws a request and revokes a consent', async () => {
    fake.post.mockResolvedValue({ data: {} });
    expect(await landed(actions.withdrawRequest(form({ requestId: REQUEST })))).toBe(
      `redirect /invoice-discounting/${REQUEST}?notice=withdrawn`,
    );
    expect(
      await landed(actions.revokeConsent(form({ consentId: CONSENT, requestId: REQUEST }))),
    ).toBe(`redirect /invoice-discounting/${REQUEST}?notice=revoked`);
    expect(fake.post).toHaveBeenLastCalledWith(
      '/v1/orgs/{orgId}/invoice-discounting/consents/{consentId}/revoke',
      { params: { path: { orgId: fake.org, consentId: CONSENT } } },
    );
    expect(await landed(actions.withdrawRequest(form({ requestId: 'x' })))).toBe(
      'redirect /invoice-discounting?error=form',
    );
    expect(await landed(actions.revokeConsent(form({ consentId: 'x', requestId: REQUEST })))).toBe(
      `redirect /invoice-discounting/${REQUEST}?error=form`,
    );
    fake.post.mockResolvedValue({ error: { error: { code: 'INVALID_TRANSITION' } } });
    expect(await landed(actions.withdrawRequest(form({ requestId: REQUEST })))).toBe(
      `redirect /invoice-discounting/${REQUEST}?error=INVALID_TRANSITION`,
    );
  });
});
