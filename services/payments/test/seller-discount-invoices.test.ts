// A seller's own discount on its goods invoice (docs/design/seller-promotions.md S5, R3-06): the
// line records the discount before GST (CGST Act s.15(3)(a)), its taxable value is net of it, the
// hold is the discounted price, the release (TDS, TCS, commission) is on the reduced value, no
// promotion expense is booked for it, and the day reconciles with the aggregator without a break.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { invoices, payouts, refunds } from '../src/db/schema';
import { invoiceHtml, linesOf } from '../src/invoices/invoices';
import { trialBalance } from '../src/ledger/journal';
import { balance, fundedHold, refundHold, releaseHold } from './fixtures';
import { startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});
afterEach(async () => {
  expect(await trialBalance(h.service.db)).toBe(0n);
});

const SELLER = 'org_01M4T000000000000000SEKKR1';
const SELLER_GSTIN = '29AAECK1234M1Z2';
const SUPPLIER = {
  gstin: SELLER_GSTIN,
  name: 'Kaveri Building Supplies Pvt Ltd',
  address: '14 Old Madras Road, Bengaluru, Karnataka 560016',
};
/** The harness clock starts at 2026-10-13 11:30 IST. */
const DAY = '2026-10-13';
const LATER = '2026-10-15';

/**
 * 10 boxes of tiles listed at ₹10,000, the seller's 10% off (₹1,000) before GST, and 5 bags of
 * adhesive at ₹2,000, both at 18%: ₹10,620 + ₹2,360 = ₹12,980 held.
 */
const LINES = [
  {
    description: 'Vitrified floor tile 600×600 (SKU TILE-600-GRY)',
    hsnCode: '690721',
    quantity: '10',
    unit: 'BOX',
    taxablePaise: '900000',
    gstRateBps: 1800,
    gstPaise: '162000',
    discountPaise: '100000',
  },
  {
    description: 'Tile adhesive 20 kg (SKU ADH-20)',
    hsnCode: '3214',
    quantity: '5',
    unit: 'BAG',
    taxablePaise: '200000',
    gstRateBps: 1800,
    gstPaise: '36000',
  },
];
const HELD = 1_298_000n;
const TAXABLE = 1_100_000n;

async function activeSeller() {
  const res = await h.client('svc-vendor-network').POST('/v1/sub-merchants', {
    body: {
      partyRef: SELLER,
      partyKind: 'seller',
      businessType: 'private_limited',
      legalName: SUPPLIER.name,
      pan: 'AAECK1234M',
      gstin: SELLER_GSTIN,
      gstClassification: 'registered',
      email: 'accounts@kaveri.example',
      bank: { accountNumber: '000987654321', ifsc: 'HDFC0001234', holderName: SUPPLIER.name },
    },
  });
  if (!res.data) throw new Error(`seller onboarding failed: ${JSON.stringify(res.error)}`);
  await h.webhook({
    type: 'submerchant.updated',
    providerAccountRef: h.provider.accounts.get(SELLER)?.providerAccountRef as string,
    status: 'activated',
  });
}

/** The release on the reduced value: 0.1% TDS, 0.5% TCS, 5% commission with 18% GST. */
const release = () => {
  const tcs = (TAXABLE * 50n) / 10_000n;
  const commission = (TAXABLE * 500n) / 10_000n;
  return {
    payeeRef: SELLER,
    payeeKind: 'seller' as const,
    gstClassification: 'registered' as const,
    supplyPaise: String(HELD),
    supplyTaxablePaise: String(TAXABLE),
    tdsPaise: String(TAXABLE / 1000n),
    tcsCgstPaise: String(tcs / 2n),
    tcsSgstPaise: String(tcs / 2n),
    commissionPaise: String(commission),
    commissionGstPaise: String((commission * 1800n) / 10_000n),
    customerStateCode: '29',
  };
};

describe('a seller’s own discount on its invoice (S5)', () => {
  it('records the discount, releases on the reduced value and reconciles the day', async () => {
    await activeSeller();
    const { hold, providerPaymentRef } = await fundedHold(h, HELD);
    const issued = await h.client('svc-commerce').POST('/v1/holds/{holdId}/supply-invoice', {
      params: { path: { holdId: hold.id } },
      body: { payeeRef: SELLER, supplier: SUPPLIER, placeOfSupply: '29', lines: LINES },
    });
    expect(issued.response.status, JSON.stringify(issued.error)).toBe(201);
    const invoice = issued.data!.invoice;
    expect(invoice.taxable.amountPaise).toBe(String(TAXABLE));
    expect(invoice.total.amountPaise).toBe(String(HELD));
    expect(invoice.lines.map((l) => [l.discount.amountPaise, l.taxable.amountPaise])).toEqual([
      ['100000', '900000'],
      ['0', '200000'],
    ]);
    // A negative discount is refused at the door.
    const negative = await h.client('svc-commerce').POST('/v1/holds/{holdId}/supply-invoice', {
      params: { path: { holdId: hold.id } },
      body: {
        payeeRef: SELLER,
        supplier: SUPPLIER,
        placeOfSupply: '29',
        lines: [{ ...LINES[0]!, discountPaise: '-1' }],
      },
    });
    expect(negative.response.status).toBe(400);

    // The PDF shows the discount column before the taxable value.
    const [row] = await h.service.db.select().from(invoices).where(eq(invoices.id, invoice.id));
    const lines = (await linesOf(h.service.db, [invoice.id])).get(invoice.id) ?? [];
    const html = invoiceHtml(row!, lines);
    expect(html).toContain('<th class="n">Discount</th>');
    expect(html).toContain('₹1,000.00');

    // The release is on the reduced value; no promotion expense is booked for the seller's own.
    const released = await releaseHold(h, 'svc-projects', hold.id, release());
    expect(released.response.status, JSON.stringify(released.error)).toBe(200);
    // ₹12,980 − ₹11 TDS − ₹55 TCS − ₹649 commission with GST.
    expect(released.data?.payouts[0]?.amount.amountPaise).toBe('1226500');
    expect(await balance(h, 'promotion_expense')).toBe(0n);
    const gstr8 = await h.client('finance-1').GET('/v1/tax/gstr8', {
      params: { query: { month: '2026-10' } },
    });
    expect(gstr8.data?.suppliers).toEqual([
      expect.objectContaining({
        gstin: SELLER_GSTIN,
        taxable: expect.objectContaining({ amountPaise: String(TAXABLE) }),
      }),
    ]);
    expect(gstr8.data?.reconciled).toBe(true);

    // The aggregator reports the discounted capture and the payout: the day has no break.
    const payoutId = released.data!.payouts[0]!.id;
    const [payout] = await h.service.db.select().from(payouts).where(eq(payouts.id, payoutId));
    const transferRef = payout!.providerTransferRef!;
    await h.webhook({ type: 'transfer.settled', payoutId, providerTransferRef: transferRef });
    const at = h.clock.now();
    const line = (type: 'payment' | 'transfer', providerRef: string, amountPaise: bigint) => ({
      type,
      providerRef,
      amountPaise,
      feePaise: 0n,
      taxPaise: 0n,
      occurredAt: at,
    });
    h.provider.reports.set(DAY, [
      line('payment', providerPaymentRef, HELD),
      line('transfer', transferRef, 1_226_500n),
    ]);
    const finance = h.client('finance-1');
    h.clock.set(new Date(Date.parse(`${LATER}T07:00:00+05:30`) + 24 * 60 * 60_000));
    const imported = await finance.POST('/v1/settlement-reports/import', {
      body: { reportDate: DAY },
    });
    expect(imported.data, JSON.stringify(imported.error)).toMatchObject({
      reportDate: DAY,
      lineCount: 2,
    });
    const run = await finance.POST('/v1/reconciliation/run', { body: { runDate: LATER } });
    expect(run.data).toMatchObject({ breaksFound: 0, trialBalancePaise: '0' });
  });

  it('credits a discounted line refunded a box at a time, to exactly its invoice (S5)', async () => {
    await activeSeller();
    // Three boxes at ₹1,000 with ₹1,000 of the seller's discount: ₹2,000 taxable, ₹360 GST.
    const { hold } = await fundedHold(h, 236_000n);
    const issued = await h.client('svc-commerce').POST('/v1/holds/{holdId}/supply-invoice', {
      params: { path: { holdId: hold.id } },
      body: {
        payeeRef: SELLER,
        supplier: SUPPLIER,
        placeOfSupply: '29',
        lines: [
          {
            ...LINES[0]!,
            quantity: '3',
            taxablePaise: '200000',
            gstPaise: '36000',
            discountPaise: '100000',
          },
        ],
      },
    });
    expect(issued.response.status, JSON.stringify(issued.error)).toBe(201);
    const invoiceId = issued.data!.invoice.id;
    // Core-api's refunds of one box each take the discount cumulatively (₹333.33, ₹333.33,
    // ₹333.34), so the three credit notes sum to the invoice; floored each time they would pass it.
    for (const taxable of [66_667n, 66_667n, 66_666n]) {
      const refund = await refundHold(h, 'svc-commerce', hold.id, taxable + 12_000n);
      const [row] = await h.service.db
        .select()
        .from(refunds)
        .where(eq(refunds.id, refund.data!.id));
      await h.webhook({
        type: 'refund.processed',
        refundId: row!.id,
        providerRefundRef: row!.providerRefundRef as string,
      });
      const note = await h.client('svc-commerce').POST('/v1/invoices/{invoiceId}/credit-notes', {
        params: { path: { invoiceId }, header: { 'idempotency-key': randomUUID() } },
        body: {
          reason: 'One box returned',
          lines: [{ lineNo: 1, quantity: '1', taxablePaise: String(taxable), gstPaise: '12000' }],
        },
      });
      expect(note.response.status, JSON.stringify(note.error)).toBe(201);
    }
  });
});
