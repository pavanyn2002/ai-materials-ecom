// Payments' goods invoices and credit notes as Commerce calls them (materials-orders.md Q4, C7):
// the wire form, Payments' refusals passed through, outages as 503.
import { createPaymentsClient } from '@platform/contracts/clients/payments';
import { describe, expect, it } from 'vitest';
import {
  orderBreakdownWire,
  paymentsOrderInvoices,
  unavailableOrderInvoices,
} from '../src/modules/commerce';

const invoice = {
  id: 'inv_1',
  number: 'SP/2627/000001',
  kind: 'supply',
  issuerGstin: '29AAECK1234M1Z2',
  issuerName: 'Kaveri',
  issuerAddress: '14 Old Madras Road, Bengaluru, KA 560016',
  recipientKind: 'customer',
  recipientRef: 'usr_1',
  recipientGstin: null,
  placeOfSupply: '29',
  sacCode: '3214',
  description: 'Goods',
  taxable: { amountPaise: '40000', currency: 'INR' },
  cgst: { amountPaise: '3600', currency: 'INR' },
  sgst: { amountPaise: '3600', currency: 'INR' },
  igst: { amountPaise: '0', currency: 'INR' },
  total: { amountPaise: '47200', currency: 'INR' },
  holdId: 'hold_1',
  originalInvoiceId: null,
  issuedAt: '2026-10-13T06:00:00.000Z',
  documentMediaId: 'med_1',
  lines: [],
};

function gateway(respond: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; body: unknown; headers: Headers }[] = [];
  const client = createPaymentsClient({
    baseUrl: 'http://payments.test',
    getToken: () => 'token',
    fetch: async (input: Request | string | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const text = await request.text();
      calls.push({
        url: request.url,
        body: text ? JSON.parse(text) : undefined,
        headers: request.headers,
      });
      return respond(request.url, init ?? {});
    },
  } as never);
  return { invoices: paymentsOrderInvoices(client), calls };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const line = {
  description: 'Tile adhesive',
  hsnCode: '3214',
  quantity: '1',
  unit: 'BAG',
  taxablePaise: 40_000n,
  gstRateBps: 1800,
  gstPaise: 7_200n,
};

describe('paymentsOrderInvoices', () => {
  it('sends goods lines and credit notes as paise strings and reads invoices', async () => {
    const { invoices, calls } = gateway((url) =>
      url.includes('/v1/invoices?') ? json(200, { invoices: [invoice] }) : json(201, { invoice }),
    );
    const issued = await invoices.issueGoods('hold_1', {
      payeeRef: 'org_1',
      supplier: { gstin: '29AAECK1234M1Z2', name: 'Kaveri', address: '14 Old Madras Road' },
      placeOfSupply: '29',
      lines: [line],
    });
    expect(issued).toEqual({ id: 'inv_1', number: 'SP/2627/000001' });
    expect(calls[0]?.url).toBe('http://payments.test/v1/holds/hold_1/supply-invoice');
    expect(calls[0]?.body).toMatchObject({ lines: [{ taxablePaise: '40000', gstPaise: '7200' }] });

    await invoices.creditNote(
      'inv_1',
      {
        reason: 'Damaged',
        lines: [{ lineNo: 1, quantity: '1', taxablePaise: 40_000n, gstPaise: 7_200n }],
      },
      '0b6f1c2e-6a4f-4a35-9a7e-1d0c4c6e5a01',
    );
    expect(calls[1]?.headers.get('idempotency-key')).toBe('0b6f1c2e-6a4f-4a35-9a7e-1d0c4c6e5a01');
    expect(await invoices.forHold('hold_1')).toEqual([
      {
        id: 'inv_1',
        number: 'SP/2627/000001',
        kind: 'supply',
        totalPaise: '47200',
        issuedAt: '2026-10-13T06:00:00.000Z',
        documentMediaId: 'med_1',
        // invoice-matching.md M2 (TD-15): what the invoice corrects and its lines.
        originalInvoiceId: null,
        lines: [],
      },
    ]);
  });

  it('passes Payments’ refusals through and turns outages into 503', async () => {
    const refusing = gateway(() =>
      json(422, { error: { code: 'INVOICE_INVALID', message: 'The GSTIN is not the payee’s.' } }),
    );
    await expect(refusing.invoices.forHold('hold_1')).rejects.toMatchObject({
      code: 'INVOICE_INVALID',
      status: 422,
    });
    const down = gateway(() => json(500, {}));
    await expect(
      down.invoices.creditNote('inv_1', { reason: 'x', lines: [] }, 'key'),
    ).rejects.toMatchObject({ code: 'PAYMENTS_UNAVAILABLE' });
    const unreachable = gateway(() => {
      throw new Error('connection refused');
    });
    await expect(
      unreachable.invoices.issueGoods('hold_1', {
        payeeRef: 'org_1',
        supplier: { gstin: 'x', name: 'y', address: 'z' },
        placeOfSupply: '29',
        lines: [line],
      }),
    ).rejects.toMatchObject({ code: 'PAYMENTS_UNAVAILABLE' });
    await expect(unavailableOrderInvoices().forHold('hold_1')).rejects.toMatchObject({
      code: 'PAYMENTS_UNAVAILABLE',
    });
  });
});

// R3-16: a line's levies go to Payments with their label and return column, a credit note's
// share by code, and a release's by code; without one, nothing is sent, as before.
describe('levies to Payments (adaptability.md §4.2, R3-16)', () => {
  const levy = {
    code: 'CESS',
    computation: 'ad_valorem' as const,
    rateBps: 100,
    specificPaise: null,
    uqc: null,
    basePaise: '40000',
    amountPaise: '400',
    rateId: 'tlr_01M4T0000000000000000000AA',
    settingRowId: 'cfv_01M4T0000000000000000000AA',
    label: 'Cess',
    returnColumn: 'cess',
  };

  it('sends a goods line’s levies and a credit note’s share; none without', async () => {
    const { invoices, calls } = gateway(() => json(201, { invoice }));
    const supplier = { gstin: '29AAECK1234M1Z2', name: 'Kaveri', address: '14 Old Madras Road' };
    await invoices.issueGoods('hold_1', {
      payeeRef: 'org_1',
      supplier,
      placeOfSupply: '29',
      lines: [line],
    });
    expect((calls[0]?.body as { lines: object[] }).lines[0]).not.toHaveProperty('levies');
    await invoices.issueGoods('hold_2', {
      payeeRef: 'org_1',
      supplier,
      placeOfSupply: '29',
      lines: [{ ...line, levies: [levy] }],
    });
    expect((calls[1]?.body as { lines: object[] }).lines[0]).toMatchObject({
      levies: [
        {
          code: 'CESS',
          label: 'Cess',
          returnColumn: 'cess',
          computation: 'ad_valorem',
          rateBps: 100,
          basePaise: '40000',
          amountPaise: '400',
        },
      ],
    });
    // A levy kept without its label and column (a charge built directly) is named by its code.
    const bare = {
      code: levy.code,
      computation: levy.computation,
      rateBps: levy.rateBps,
      specificPaise: levy.specificPaise,
      uqc: levy.uqc,
      basePaise: levy.basePaise,
      amountPaise: levy.amountPaise,
      rateId: levy.rateId,
      settingRowId: levy.settingRowId,
    };
    await invoices.issueGoods('hold_3', {
      payeeRef: 'org_1',
      supplier,
      placeOfSupply: '29',
      lines: [{ ...line, levies: [bare] }],
    });
    expect((calls[2]?.body as { lines: { levies: object[] }[] }).lines[0]!.levies[0]).toMatchObject(
      {
        label: 'CESS',
        returnColumn: 'cess',
      },
    );
    await invoices.creditNote(
      'inv_1',
      {
        reason: 'Damaged',
        lines: [
          {
            lineNo: 1,
            quantity: '1',
            taxablePaise: 40_000n,
            gstPaise: 7_200n,
            levies: [{ code: 'CESS', amountPaise: '400' }],
          },
        ],
      },
      '0b6f1c2e-6a4f-4a35-9a7e-1d0c4c6e5a02',
    );
    expect((calls[3]?.body as { lines: object[] }).lines[0]).toMatchObject({
      levies: [{ code: 'CESS', amountPaise: '400' }],
    });
  });

  it('a release breakdown carries its levies by code; none without (its hash as before)', () => {
    const b = {
      payeeRef: 'org_1',
      payeeKind: 'seller' as const,
      gstClassification: 'registered' as const,
      supplyPaise: 47_600n,
      supplyTaxablePaise: 40_000n,
      gst95Paise: 0n,
      platformFeePaise: 0n,
      platformFeeGstPaise: 0n,
      commissionPaise: 2_000n,
      commissionGstPaise: 360n,
      tdsPaise: 40n,
      tcsCgstPaise: 100n,
      tcsSgstPaise: 100n,
      tcsIgstPaise: 0n,
    };
    expect(orderBreakdownWire(b)).not.toHaveProperty('levies');
    expect(
      orderBreakdownWire({
        ...b,
        levies: [{ code: 'CESS', label: 'Cess', returnColumn: 'cess', amountPaise: 400n }],
      }).levies,
    ).toEqual([{ code: 'CESS', label: 'Cess', returnColumn: 'cess', amountPaise: '400' }]);
  });
});
