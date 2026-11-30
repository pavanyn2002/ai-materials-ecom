// Materials' part of the test harness (harness.ts loads it by name; a product cut without
// Materials deletes it with Materials' tests): goods invoices, checkout payments, the carrier, ad
// invoices and the listing jargon seed.
import { AppError } from '@platform/kernel';
import { sql } from 'drizzle-orm';
import type { OrderInvoices } from '../src/modules/commerce';
import { JARGON_SEED, listingJargon } from '../src/modules/listings';
import { MOCK_PARCEL_ZONES, mockLogistics } from '../src/modules/logistics';
import { ADS_CLICK_KEY, fakeAdInvoices } from './ads-fakes';
import { wireOf, type HarnessKit, type HarnessPart } from './harness';
import { FAKE_CHECKOUT_OPTIONS, fakeCheckoutPayments } from './marketplace-fakes';

declare module './harness' {
  interface Harness {
    orderInvoices: ReturnType<typeof fakeOrderInvoices>;
    /** Checkouts' split intents and returns' refunds (marketplace-orders.md §6). */
    checkoutPayments: ReturnType<typeof fakeCheckoutPayments>;
    /** The mock carrier (docs/design/logistics.md §6), on the harness's clock. */
    logistics: ReturnType<typeof mockLogistics>;
    /** Payments' ad invoices (sponsored-placement.md §6). */
    adInvoices: ReturnType<typeof fakeAdInvoices>;
  }
}

/** Payments' goods invoices and credit notes in memory, as Payments numbers and checks them. */
export function fakeOrderInvoices(clock?: { now(): Date }) {
  type Issued = {
    id: string;
    number: string;
    kind: 'supply' | 'credit_note' | 'debit_note';
    holdId: string;
    input: unknown;
    totalPaise: bigint;
    taxablePaise: bigint;
    /** IGST across states, else CGST and SGST halves, as Payments splits it. */
    interstate: boolean;
    issuedAt: Date;
    /** A credit note's invoice (invoice-matching.md M2). */
    originalId?: string;
  };
  // R3-16: a line's levies are in its total, as Payments sums them.
  const levyOf = (l: { levies?: readonly { amountPaise: string }[] | undefined }) =>
    (l.levies ?? []).reduce((acc, v) => acc + BigInt(v.amountPaise), 0n);
  const sums = (
    lines: readonly {
      taxablePaise: bigint;
      gstPaise: bigint;
      levies?: readonly { amountPaise: string }[] | undefined;
    }[],
  ) => ({
    taxablePaise: lines.reduce((acc, l) => acc + l.taxablePaise, 0n),
    totalPaise: lines.reduce((acc, l) => acc + l.taxablePaise + l.gstPaise + levyOf(l), 0n),
  });
  const issuedAt = () => clock?.now() ?? new Date('2026-10-13T06:00:00.000Z');
  const issued: Issued[] = [];
  const keys = new Map<string, Issued>();
  type FakeLine = {
    lineNo?: number;
    quantity: string;
    taxablePaise: bigint;
    gstRateBps?: number;
    gstPaise: bigint;
  };
  /** A document's lines as Payments answers them: a credit note's by the invoice line it credits. */
  const linesOf = (i: Issued) => {
    const own = (i.input as { lines: FakeLine[] }).lines;
    const original = issued.find((o) => o.id === i.originalId);
    const rates = original ? (original.input as { lines: FakeLine[] }).lines : own;
    return own.map((l, n) => ({
      lineNo: n + 1,
      originalLineNo: i.kind !== 'supply' ? (l.lineNo ?? n + 1) : null,
      quantity: String(l.quantity),
      taxablePaise: String(l.taxablePaise),
      gstRateBps:
        i.kind !== 'supply'
          ? (rates[(l.lineNo ?? n + 1) - 1]?.gstRateBps ?? 0)
          : (l.gstRateBps ?? 0),
      gstPaise: String(l.gstPaise),
    }));
  };
  const unavailable = () => new AppError('PAYMENTS_UNAVAILABLE', 503, 'Payments is down.');
  /** Whom a document is issued in the name of: a credit note's is its invoice's supplier. */
  const supplierOf = (i: Issued) => {
    const head = i.originalId ? (issued.find((o) => o.id === i.originalId) ?? i) : i;
    return (head.input as { supplier?: { gstin: string; name: string } }).supplier;
  };
  const fake = {
    issued,
    down: false,
    async issueGoods(holdId, input) {
      if (fake.down) throw unavailable();
      const earlier = issued.find((i) => i.kind === 'supply' && i.holdId === holdId);
      if (earlier) {
        if (JSON.stringify(earlier.input, wireOf) !== JSON.stringify(input, wireOf)) {
          throw new AppError('INVOICE_EXISTS', 409, 'Invoiced with other lines.');
        }
        return { id: earlier.id, number: earlier.number };
      }
      const n = issued.filter((i) => i.kind === 'supply').length + 1;
      const row: Issued = {
        id: `inv_${String(issued.length + 1).padStart(26, '0')}`,
        number: `SP/2627/${String(n).padStart(6, '0')}`,
        kind: 'supply',
        holdId,
        input,
        ...sums(input.lines),
        interstate: input.placeOfSupply !== input.supplier.gstin.slice(0, 2),
        issuedAt: issuedAt(),
      };
      issued.push(row);
      return { id: row.id, number: row.number };
    },
    async creditNote(invoiceId, input, key) {
      if (fake.down) throw unavailable();
      const known = keys.get(key);
      if (known) return { id: known.id, number: known.number };
      const original = issued.find((i) => i.id === invoiceId);
      if (!original) throw new AppError('NOT_FOUND', 404, 'Invoice not found.');
      const n = issued.filter((i) => i.kind === 'credit_note').length + 1;
      const row: Issued = {
        id: `inv_${String(issued.length + 1).padStart(26, '0')}`,
        number: `CN/2627/${String(n).padStart(6, '0')}`,
        kind: 'credit_note',
        holdId: original.holdId,
        input,
        ...sums(input.lines),
        interstate: original.interstate,
        issuedAt: issuedAt(),
        originalId: original.id,
      };
      issued.push(row);
      keys.set(key, row);
      return { id: row.id, number: row.number };
    },
    // FG-05: the seller's debit note, as Payments issues it (its own series, by key).
    async debitNote(invoiceId, input, key) {
      if (fake.down) throw unavailable();
      const known = keys.get(key);
      if (known) return { id: known.id, number: known.number };
      const original = issued.find((i) => i.id === invoiceId);
      if (!original) throw new AppError('NOT_FOUND', 404, 'Invoice not found.');
      const n = issued.filter((i) => i.kind === 'debit_note').length + 1;
      const row: Issued = {
        id: `inv_${String(issued.length + 1).padStart(26, '0')}`,
        number: `DN/2627/${String(n).padStart(6, '0')}`,
        kind: 'debit_note',
        holdId: original.holdId,
        input,
        ...sums(input.lines),
        interstate: original.interstate,
        issuedAt: issuedAt(),
        originalId: original.id,
      };
      issued.push(row);
      keys.set(key, row);
      return { id: row.id, number: row.number };
    },
    async forHold(holdId) {
      if (fake.down) throw unavailable();
      return issued
        .filter((i) => i.holdId === holdId)
        .map((i) => ({
          id: i.id,
          number: i.number,
          kind: i.kind,
          totalPaise: String(i.totalPaise),
          issuedAt: '2026-10-13T06:00:00.000Z',
          documentMediaId: null,
          // invoice-matching.md M2: the lines, as Payments numbers them.
          originalInvoiceId: i.originalId ?? null,
          lines: linesOf(i),
        }));
    },
    async byIds(ids, { from, to }) {
      if (fake.down) throw unavailable();
      return issued
        .filter((i) => ids.includes(i.id) && i.issuedAt >= from && i.issuedAt < to)
        .map((i) => {
          const gst = i.totalPaise - i.taxablePaise;
          return {
            id: i.id,
            number: i.number,
            kind: i.kind,
            issuedAt: i.issuedAt,
            taxablePaise: i.taxablePaise,
            cgstPaise: i.interstate ? 0n : gst / 2n,
            sgstPaise: i.interstate ? 0n : gst - gst / 2n,
            igstPaise: i.interstate ? gst : 0n,
            totalPaise: i.totalPaise,
            // gstr2b-reconciliation.md G-B1: the supplier the document is issued in the name of.
            issuerGstin: supplierOf(i)?.gstin ?? null,
            issuerName: supplierOf(i)?.name ?? null,
          };
        });
    },
  } satisfies OrderInvoices & Record<string, unknown>;
  return fake;
}

export function harnessPart({ clock, db, milestonePayments, start }: HarnessKit): HarnessPart {
  const START = start;
  const orderInvoices = fakeOrderInvoices(clock);
  const checkoutPayments = fakeCheckoutPayments(milestonePayments);
  const adInvoices = fakeAdInvoices();
  // The parcel courier's card: the API tests' freight sums are worked out on it.
  const logistics = mockLogistics({
    secret: 'logistics-webhook-secret-0000',
    clock,
    zones: MOCK_PARCEL_ZONES,
  });
  return {
    fields: { orderInvoices, checkoutPayments, logistics, adInvoices },
    deps: {
      orderInvoices,
      checkoutPayments,
      // The EMI calculator reads the same plans as the checkout (financing.md §5).
      lenderPlans: { checkoutOptions: () => checkoutPayments.checkoutOptions() },
      logistics: { provider: logistics },
      ads: { clickKey: ADS_CLICK_KEY, invoices: adInvoices },
    },
    async reset() {
      checkoutPayments.partReleases.clear();
      checkoutPayments.setOffs.clear();
      orderInvoices.issued.length = 0;
      orderInvoices.down = false;
      checkoutPayments.opened.clear();
      checkoutPayments.platformRefunds.clear();
      checkoutPayments.refundable.clear();
      checkoutPayments.down = false;
      checkoutPayments.emiOf.clear();
      checkoutPayments.lenderPaid.clear();
      checkoutPayments.onCredit.clear();
      checkoutPayments.transfers.clear();
      checkoutPayments.topUps.clear();
      checkoutPayments.credits.clear();
      checkoutPayments.tampered.clear();
      checkoutPayments.options = FAKE_CHECKOUT_OPTIONS;
      logistics.reset();
      adInvoices.reset();
      // The jargon dictionary is back to its seed (migration 0116), after the shared reset's truncate.
      await db.execute(sql`truncate listing_jargon`);
      await db
        .insert(listingJargon)
        .values(JARGON_SEED.map((row) => ({ ...row, createdAt: START, updatedAt: START })));
    },
  };
}
