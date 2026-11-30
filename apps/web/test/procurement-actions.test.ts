// The buyer's procurement screens' server actions (procurement-screens.md, FS-02): each acts for
// the business in its form, calls the route the screen gap left uncalled with the body core-api or
// Identity takes, and comes back to its page with a code. A supplier's document recorded, read,
// confirmed and withdrawn (TD-15); a receipt corrected and a specification request withdrawn
// (TD-10); an agreement's next version (TD-27); an RFQ's bids sent for approval (TD-05); and a
// business's addresses added, changed and archived (TD-01/TD-04).
import { beforeEach, describe, expect, it, vi } from 'vitest';

class Redirect extends Error {
  constructor(readonly url: string) {
    super(`redirect ${url}`);
  }
}

const api = { GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() };
const people = { GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() };
const acting = { value: { id: 'x', role: 'owner' } as { id: string; role: string } | null };
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Redirect(url);
  },
}));
vi.mock('../src/lib/account/session', () => ({
  requireCustomer: async () => ({ token: 'token' }),
  coreApi: () => api,
  identity: () => people,
}));
vi.mock('../src/app/account/(signed-in)/boqs/org', () => ({
  boqOrgsOf: async () => ({ orgs: [], acting: acting.value }),
}));

const docs = await import('../src/app/account/(signed-in)/purchases/documents/actions');
const receiving = await import('../src/app/account/(signed-in)/orders/receiving-actions');
const specs = await import('../src/app/account/(signed-in)/purchases/specs/actions');
const suppliers = await import('../src/app/account/(signed-in)/purchases/suppliers/actions');
const rfqs = await import('../src/app/account/(signed-in)/rfqs/actions');
const addresses = await import('../src/app/account/(signed-in)/purchases/addresses/actions');

const ULID = '01M4T000000000000000000001';
const ORG = `org_${ULID}`;
const ORDER = `mto_${ULID}`;
const SDC = `sdc_${ULID}`;
const MED = `med_${ULID}`;
const GRN = `grn_${ULID}`;
const SPE = `spe_${ULID}`;
const RAG = `rag_${ULID}`;
const RFQ = `rfq_${ULID}`;
const RFB = `rfb_${ULID}`;
const ADR = `adr_${ULID}`;
const CPI = `cpi_${ULID}`;
const ATTEMPT = '6f1c2f0e-4b7a-4d55-9a51-0c6d5e2b9a10';
const MATCHING = `/account/purchases/matching/${ORDER}?for=${ORG}`;
const QUOTES = `/account/purchases/quotations?for=${ORG}`;

const form = (values: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) {
    for (const one of Array.isArray(v) ? v : [v]) f.append(k, one);
  }
  return f;
};
async function redirected(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    if (error instanceof Redirect) return error.url;
    throw error;
  }
  throw new Error('expected a redirect');
}
const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const refused = (code: string, status = 409) => ({
  data: undefined,
  error: { error: { code } },
  response: { ok: false, status },
});

beforeEach(() => {
  for (const fn of [...Object.values(api), ...Object.values(people)]) fn.mockReset();
  acting.value = { id: ORG, role: 'owner' };
});

describe('a supplier’s document (TD-15)', () => {
  const INVOICE = {
    orgId: ORG,
    orderId: ORDER,
    attempt: ATTEMPT,
    kind: 'invoice',
    number: 'INV-42',
    issuedOn: '2026-11-20',
    fileId: MED,
    'quantity-1': '10',
    'taxable-1': '1000',
    'rate-1': '18',
    'gst-1': '180',
    total: '1180',
  };

  it('records an order’s invoice once and confirms it when ticked as checked', async () => {
    api.GET.mockResolvedValue(ok({ lines: [{ lineNo: 1, description: 'Tile' }] }));
    api.POST.mockResolvedValueOnce(ok({ id: SDC, version: 1 })).mockResolvedValueOnce(ok({}));
    const url = await redirected(() =>
      docs.recordSupplierDocument(form({ ...INVOICE, checked: 'on' })),
    );
    expect(url).toBe(`${MATCHING}&documents=confirmed#match-documents`);
    expect(api.POST).toHaveBeenNthCalledWith(1, '/v1/orgs/{orgId}/matching/{orderId}/documents', {
      params: { path: { orgId: ORG, orderId: ORDER }, header: { 'idempotency-key': ATTEMPT } },
      body: expect.objectContaining({
        kind: 'invoice',
        totalPaise: '118000',
        lines: [expect.objectContaining({ lineNo: 1, taxablePaise: '100000', gstRateBps: 1800 })],
      }),
    });
    expect(api.POST).toHaveBeenNthCalledWith(
      2,
      '/v1/orgs/{orgId}/matching/{orderId}/documents/{documentId}/confirm',
      { params: { path: { orgId: ORG, orderId: ORDER, documentId: SDC } }, body: { version: 1 } },
    );
  });

  it('keeps a quotation as a draft unless ticked, and says a refusal in words', async () => {
    const quote = {
      orgId: ORG,
      attempt: ATTEMPT,
      number: 'Q-1',
      issuedOn: '2026-11-18',
      fileId: MED,
      'description-1': 'Tile adhesive',
      'quantity-1': '20',
      'taxable-1': '6000',
      'rate-1': '18',
      'gst-1': '1080',
      total: '7080',
    };
    api.POST.mockResolvedValueOnce(ok({ id: SDC, version: 1 }));
    expect(await redirected(() => docs.recordSupplierDocument(form(quote)))).toBe(
      `${QUOTES}&documents=recorded#quotations`,
    );
    expect(api.POST.mock.calls[0]![0]).toBe('/v1/orgs/{orgId}/quotations');
    expect(api.GET).not.toHaveBeenCalled();
    api.POST.mockResolvedValueOnce(refused('DOCUMENT_TOTAL', 422));
    expect(await redirected(() => docs.recordSupplierDocument(form(quote)))).toBe(
      `${QUOTES}&error=DOCUMENT_TOTAL#quotations`,
    );
  });

  it('sends nothing for a form that cannot be, a missing key, or a business not theirs', async () => {
    api.GET.mockResolvedValue(ok({ lines: [{ lineNo: 1, description: 'Tile' }] }));
    expect(
      await redirected(() => docs.recordSupplierDocument(form({ ...INVOICE, total: 'x' }))),
    ).toBe(`${MATCHING}&error=document_form#match-documents`);
    expect(
      await redirected(() => docs.recordSupplierDocument(form({ ...INVOICE, attempt: '' }))),
    ).toBe(`${MATCHING}&error=document_form#match-documents`);
    acting.value = null;
    expect(await redirected(() => docs.recordSupplierDocument(form(INVOICE)))).toBe(
      '/account/boqs',
    );
    expect(api.POST).not.toHaveBeenCalled();
  });

  it('confirms a draft on the version shown only when ticked, and withdraws with a reason', async () => {
    const shown = { orgId: ORG, orderId: ORDER, documentId: SDC, version: '2' };
    expect(await redirected(() => docs.confirmSupplierDocument(form(shown)))).toBe(
      `${MATCHING}&error=document_check#match-documents`,
    );
    api.POST.mockResolvedValue(ok({}));
    expect(
      await redirected(() => docs.confirmSupplierDocument(form({ ...shown, checked: 'on' }))),
    ).toBe(`${MATCHING}&documents=confirmed#match-documents`);
    expect(api.POST).toHaveBeenLastCalledWith(
      '/v1/orgs/{orgId}/matching/{orderId}/documents/{documentId}/confirm',
      { params: { path: { orgId: ORG, orderId: ORDER, documentId: SDC } }, body: { version: 2 } },
    );
    expect(
      await redirected(() => docs.withdrawSupplierDocument(form({ ...shown, reason: 'no' }))),
    ).toBe(`${MATCHING}&error=document_reason#match-documents`);
    expect(
      await redirected(() =>
        docs.withdrawSupplierDocument(
          form({ orgId: ORG, documentId: SDC, version: '1', reason: 'Wrong rate' }),
        ),
      ),
    ).toBe(`${QUOTES}&documents=withdrawn#quotations`);
    expect(api.POST).toHaveBeenLastCalledWith('/v1/orgs/{orgId}/quotations/{documentId}/withdraw', {
      params: { path: { orgId: ORG, documentId: SDC } },
      body: { version: 1, reason: 'Wrong rate' },
    });
  });

  it('reads the file into a draft, or says why there is none', async () => {
    const start = { fileId: null, extractionId: null, draft: null, message: null };
    const read = form({ orgId: ORG, orderId: ORDER, fileId: MED, kind: 'credit_note' });
    api.POST.mockResolvedValueOnce(ok({ draft: null, reason: 'quota' }));
    expect(await docs.readSupplierDocument(start, read)).toMatchObject({
      fileId: MED,
      draft: null,
      message: 'noDraftQuota',
    });
    expect(api.POST).toHaveBeenLastCalledWith(
      '/v1/orgs/{orgId}/matching/{orderId}/documents/extract',
      {
        params: { path: { orgId: ORG, orderId: ORDER } },
        body: { fileId: MED, kind: 'credit_note' },
      },
    );
    api.POST.mockResolvedValueOnce(refused('PHOTO_NOT_READY'));
    expect((await docs.readSupplierDocument(start, read)).message).toBe('readWaiting');
    const draft = { number: { value: 'INV-42' } };
    api.POST.mockResolvedValueOnce(ok({ draft: { extractionId: 'dex_1', draft }, meta: {} }));
    expect(await docs.readSupplierDocument(start, read)).toEqual({
      fileId: MED,
      extractionId: 'dex_1',
      draft,
      message: null,
    });
    expect(
      (await docs.readSupplierDocument(start, form({ orgId: ORG, fileId: 'nope' }))).message,
    ).toBe('uploadFirst');
  });
});

describe('a receipt corrected (TD-10, R4)', () => {
  const CORRECTION = {
    orgId: ORG,
    orderId: ORDER,
    receiptId: GRN,
    idempotencyKey: ATTEMPT,
    lineNos: '1',
    receivedAt: '2026-11-20T14:30',
    'line-1-counted': '40',
    'line-1-damaged': '2',
    reason: 'Two boxes were cracked',
  };
  const PAGE = `/account/purchases/receiving/${ORDER}?for=${ORG}`;

  it('sends the receipt as it should have been, with why, as a new version', async () => {
    api.POST.mockResolvedValue(ok({}));
    expect(await redirected(() => receiving.correctReceipt(form(CORRECTION)))).toBe(
      `${PAGE}&receiving=corrected#receiving`,
    );
    expect(api.POST).toHaveBeenCalledWith(
      '/v1/orgs/{orgId}/receiving/{orderId}/receipts/{receiptId}/corrections',
      {
        params: {
          path: { orgId: ORG, orderId: ORDER, receiptId: GRN },
          header: { 'idempotency-key': ATTEMPT },
        },
        body: {
          receivedAt: '2026-11-20T09:00:00.000Z',
          lines: [{ lineNo: 1, counted: 40, accepted: 38, damaged: 2, rejected: 0, held: 0 }],
          reason: 'Two boxes were cracked',
        },
      },
    );
  });

  it('corrects a person’s own order on its page, and says each refusal', async () => {
    const CHK = `chk_${ULID}`;
    const own = { ...CORRECTION, orgId: '', checkoutId: CHK };
    api.POST.mockResolvedValue(refused('RECEIPT_SUPERSEDED'));
    expect(await redirected(() => receiving.correctReceipt(form(own)))).toBe(
      `/account/orders/${CHK}?receiving=superseded#receiving-${ORDER}`,
    );
    expect(api.POST.mock.calls[0]![0]).toBe(
      '/v1/checkouts/{id}/orders/{orderId}/receipts/{receiptId}/corrections',
    );
    api.POST.mockResolvedValue(refused('HELD_DECIDED', 422));
    expect(await redirected(() => receiving.correctReceipt(form(CORRECTION)))).toBe(
      `${PAGE}&receiving=heldDecided#receiving`,
    );
    expect(
      await redirected(() => receiving.correctReceipt(form({ ...CORRECTION, reason: 'x' }))),
    ).toBe(`${PAGE}&receiving=reason#receiving`);
  });
});

describe('a specification request withdrawn (TD-10, R9)', () => {
  it('withdraws it for the business and comes back to it', async () => {
    api.POST.mockResolvedValue(ok({ id: SPE, status: 'withdrawn' }));
    expect(await redirected(() => specs.withdrawSpec(form({ orgId: ORG, approvalId: SPE })))).toBe(
      `/account/purchases/specs?for=${ORG}&spec=withdrawn#${SPE}`,
    );
    expect(api.POST).toHaveBeenCalledWith('/v1/orgs/{orgId}/spec-approvals/{approvalId}/withdraw', {
      params: { path: { orgId: ORG, approvalId: SPE } },
    });
    api.POST.mockResolvedValue(refused('SPEC_DECIDED'));
    expect(await redirected(() => specs.withdrawSpec(form({ orgId: ORG, approvalId: SPE })))).toBe(
      `/account/purchases/specs?for=${ORG}&spec=withdrawFailed#${SPE}`,
    );
  });
});

describe('an agreement’s next version (TD-27, A3)', () => {
  const LATEST = {
    version: 2,
    terms: {
      validFrom: '2026-11-01',
      validUntil: '2027-03-31',
      contextIds: [`pcx_${ULID}`],
      lines: [
        {
          lineNo: 1,
          kind: 'offer',
          offerId: CPI,
          variantId: 'var_1',
          unitPricePaise: '5000',
          minQuantity: 10,
          maxQuantity: null,
        },
        {
          lineNo: 2,
          kind: 'category',
          categoryId: `cat_${ULID}`,
          discountBps: 500,
          minQuantity: 1,
        },
      ],
      valueCeilingPaise: null,
      minOrderPaise: null,
      paymentTerms: '30 days',
      note: 'Diwali rates',
      sourceBidId: RFB,
    },
  };

  it('proposes the form’s offer lines with the latest version’s sites and category lines', async () => {
    api.GET.mockResolvedValue(ok({ latestVersion: 2, versions: [LATEST] }));
    api.POST.mockResolvedValue(ok({ id: RAG }));
    const url = await redirected(() =>
      suppliers.amendAgreement(
        form({
          orgId: ORG,
          agreementId: RAG,
          basedOn: '2',
          rows: '10',
          validFrom: '2026-12-01',
          validUntil: '2027-03-31',
          offer_1: CPI,
          price_1: '48.50',
          min_1: '10',
          paymentTerms: '45 days',
        }),
      ),
    );
    expect(url).toBe(`/account/purchases/agreements/${RAG}?for=${ORG}&notice=versioned`);
    expect(api.POST).toHaveBeenCalledWith(
      '/v1/orgs/{orgId}/rate-agreements/{agreementId}/versions',
      {
        params: { path: { orgId: ORG, agreementId: RAG } },
        body: {
          basedOn: 2,
          terms: {
            validFrom: '2026-12-01',
            validUntil: '2027-03-31',
            contextIds: [`pcx_${ULID}`],
            lines: [
              {
                lineNo: 1,
                kind: 'offer',
                offerId: CPI,
                unitPricePaise: '4850',
                minQuantity: 10,
                maxQuantity: null,
              },
              {
                lineNo: 2,
                kind: 'category',
                categoryId: `cat_${ULID}`,
                discountBps: 500,
                minQuantity: 1,
              },
            ],
            valueCeilingPaise: null,
            minOrderPaise: null,
            paymentTerms: '45 days',
            note: 'Diwali rates',
            sourceBidId: RFB,
          },
        },
      },
    );
  });

  it('says a version read before another was made has changed', async () => {
    api.GET.mockResolvedValue(ok({ latestVersion: 3, versions: [{ ...LATEST, version: 3 }] }));
    const url = await redirected(() =>
      suppliers.amendAgreement(
        form({
          orgId: ORG,
          agreementId: RAG,
          basedOn: '2',
          validFrom: '2026-12-01',
          validUntil: '2027-03-31',
          offer_1: CPI,
          price_1: '48.50',
        }),
      ),
    );
    expect(url).toBe(`/account/purchases/agreements/${RAG}?for=${ORG}&error=AGREEMENT_CHANGED`);
    expect(api.POST).not.toHaveBeenCalled();
  });
});

describe('an RFQ’s bids sent for approval (TD-05, P11)', () => {
  it('sends the chosen bids and opens the new approval', async () => {
    api.POST.mockResolvedValue(ok({ id: `pap_${ULID}` }));
    const url = await redirected(() =>
      rfqs.askRfqApproval(
        form({ rfqId: RFQ, orgId: ORG, lineNo: ['1', '2'], 'line-1': RFB, approvalNote: 'Urgent' }),
      ),
    );
    expect(url).toBe(`/account/purchases/approvals/pap_${ULID}?for=${ORG}&notice=approval_asked`);
    expect(api.POST).toHaveBeenCalledWith('/v1/rfqs/{id}/approval', {
      params: { path: { id: RFQ } },
      body: { choices: [{ lineNo: 1, bidId: RFB }], note: 'Urgent' },
    });
  });

  it('comes back to the RFQ with no bid chosen or a refusal', async () => {
    expect(
      await redirected(() => rfqs.askRfqApproval(form({ rfqId: RFQ, orgId: ORG, lineNo: '1' }))),
    ).toBe(`/account/rfqs/${RFQ}?error=rfq_choice`);
    api.POST.mockResolvedValue(refused('PURCHASE_APPROVAL_NOT_NEEDED'));
    expect(
      await redirected(() =>
        rfqs.askRfqApproval(form({ rfqId: RFQ, orgId: ORG, lineNo: '1', 'line-1': RFB })),
      ),
    ).toBe(`/account/rfqs/${RFQ}?error=PURCHASE_APPROVAL_NOT_NEEDED`);
  });
});

describe('a business’s addresses (TD-01/TD-04)', () => {
  const PAGE = `/account/purchases/addresses?for=${ORG}`;
  const ADDRESS = {
    orgId: ORG,
    label: 'Whitefield tower',
    line1: 'Plot 14, ITPL Main Road',
    city: 'Bengaluru',
    stateCode: 'KA',
    pincode: '560066',
    contactName: 'Ravi Kumar',
    contactPhone: '98450 12345',
    floorNote: '',
  };

  it('adds one, changes one and archives one for the business', async () => {
    people.POST.mockResolvedValue(ok({ id: ADR }));
    expect(await redirected(() => addresses.addBusinessAddress(form(ADDRESS)))).toBe(
      `${PAGE}&notice=added`,
    );
    expect(people.POST).toHaveBeenCalledWith('/v1/orgs/{orgId}/addresses', {
      params: { path: { orgId: ORG } },
      body: {
        label: 'Whitefield tower',
        line1: 'Plot 14, ITPL Main Road',
        city: 'Bengaluru',
        stateCode: 'KA',
        pincode: '560066',
        contactName: 'Ravi Kumar',
        contactPhone: '9845012345',
      },
    });
    people.PATCH.mockResolvedValue(ok({ id: ADR }));
    expect(
      await redirected(() =>
        addresses.saveBusinessAddress(form({ ...ADDRESS, addressId: ADR, label: 'Tower B' })),
      ),
    ).toBe(`${PAGE}&notice=saved`);
    expect(people.PATCH).toHaveBeenCalledWith('/v1/orgs/{orgId}/addresses/{addressId}', {
      params: { path: { orgId: ORG, addressId: ADR } },
      body: expect.objectContaining({ label: 'Tower B' }),
    });
    people.DELETE.mockResolvedValue({ data: undefined, error: undefined, response: { ok: true } });
    expect(
      await redirected(() =>
        addresses.archiveBusinessAddress(form({ orgId: ORG, addressId: ADR })),
      ),
    ).toBe(`${PAGE}&notice=archived`);
  });

  it('says why one is kept or a form is wrong, and leaves for a business not theirs', async () => {
    people.DELETE.mockResolvedValue(refused('ADDRESS_IN_USE'));
    expect(
      await redirected(() =>
        addresses.archiveBusinessAddress(form({ orgId: ORG, addressId: ADR })),
      ),
    ).toBe(`${PAGE}&error=ADDRESS_IN_USE`);
    expect(
      await redirected(() => addresses.addBusinessAddress(form({ ...ADDRESS, pincode: '12' }))),
    ).toBe(`${PAGE}&error=address_fields`);
    acting.value = null;
    expect(await redirected(() => addresses.addBusinessAddress(form(ADDRESS)))).toBe(
      '/account/boqs',
    );
    expect(people.POST).not.toHaveBeenCalled();
  });
});
