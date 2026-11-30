// A counter bill on the tablet (docs/design/seller-pos.md §4.1, P6, P7): priced line by line
// with core-api's goods-line formula (GST half-up per line, an odd paisa to CGST, always
// intra-state at the shop), the tenders that pay it, the seller's own UPI link for the exact
// amount, and the numbers and financial years the tablet bills in. Pure, so unit-tested against
// the same vectors as core-api's rules; the server recomputes every bill and refuses a mismatch.

export type TenderMethod = 'cash' | 'upi' | 'card' | 'credit';

/** One of the shop's offers as the tablet keeps it (core-api's catalogue for the location). */
export interface PosItem {
  offerId: string;
  variantId: string;
  sku: string;
  gtin: string | null;
  title: string;
  description: string;
  hsn: string;
  unit: string;
  pricePaise: string;
  mrpPaise: string | null;
  gstRateBps: number | null;
  onSale: boolean;
  stockTracked: boolean;
  available: number | null;
}

export interface CartLine {
  offerId: string;
  quantity: number;
  /** The seller's own price per unit, excluding GST (Q6). */
  unitPricePaise: bigint;
  gstRateBps: number;
  mrpPaise: bigint | null;
}

export interface PricedLine extends CartLine {
  taxablePaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  totalPaise: bigint;
}

export interface Totals {
  taxablePaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  totalPaise: bigint;
}

/** `paise × bps / 10000`, half-up to the paisa (core-api's Money.percentage). */
export function percentHalfUp(paise: bigint, bps: number): bigint {
  const numerator = paise * BigInt(bps);
  const quotient = numerator / 10_000n;
  return (numerator % 10_000n) * 2n >= 10_000n ? quotient + 1n : quotient;
}

/** One line at the shop: GST half-up, split in halves with the odd paisa to CGST. */
export function priceLine(line: CartLine): PricedLine {
  const taxablePaise = line.unitPricePaise * BigInt(line.quantity);
  const gst = percentHalfUp(taxablePaise, line.gstRateBps);
  const sgstPaise = gst / 2n;
  const cgstPaise = gst - sgstPaise;
  return { ...line, taxablePaise, cgstPaise, sgstPaise, totalPaise: taxablePaise + gst };
}

export const unitWithGst = (unitPricePaise: bigint, gstRateBps: number): bigint =>
  priceLine({ offerId: '', quantity: 1, unitPricePaise, gstRateBps, mrpPaise: null }).totalPaise;

/** Legal Metrology: a price with GST never above the MRP the shop declared. */
export const aboveMrp = (line: CartLine): boolean =>
  line.mrpPaise !== null && unitWithGst(line.unitPricePaise, line.gstRateBps) > line.mrpPaise;

export function totalsOf(lines: readonly PricedLine[]): Totals {
  const sum = (key: keyof Totals) => lines.reduce((acc, l) => acc + l[key], 0n);
  return {
    taxablePaise: sum('taxablePaise'),
    cgstPaise: sum('cgstPaise'),
    sgstPaise: sum('sgstPaise'),
    totalPaise: sum('totalPaise'),
  };
}

/** The bill's GST by rate, as the printed bill shows it. */
export function taxByRate(lines: readonly PricedLine[]) {
  const rates = new Map<
    number,
    { rateBps: number; taxablePaise: bigint; cgstPaise: bigint; sgstPaise: bigint }
  >();
  for (const l of lines) {
    const r = rates.get(l.gstRateBps) ?? {
      rateBps: l.gstRateBps,
      taxablePaise: 0n,
      cgstPaise: 0n,
      sgstPaise: 0n,
    };
    rates.set(l.gstRateBps, {
      rateBps: l.gstRateBps,
      taxablePaise: r.taxablePaise + l.taxablePaise,
      cgstPaise: r.cgstPaise + l.cgstPaise,
      sgstPaise: r.sgstPaise + l.sgstPaise,
    });
  }
  return [...rates.values()].sort((a, b) => a.rateBps - b.rateBps);
}

export interface Tender {
  method: TenderMethod;
  amountPaise: bigint;
  receivedPaise?: bigint | null;
  reference?: string | null;
}

export interface Customer {
  name?: string;
  phone?: string;
  gstin?: string;
  legalName?: string;
}

const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PHONE = /^[6-9]\d{9}$/;

/**
 * Why the bill cannot be saved yet, in words; null when it can (P7, the customer checks
 * core-api repeats).
 */
export function billProblem(
  lines: readonly CartLine[],
  tenders: readonly Tender[],
  customer: Customer,
): string | null {
  if (lines.length === 0) return 'Add an item to the bill.';
  if (lines.some((l) => !Number.isInteger(l.quantity) || l.quantity < 1))
    return 'Each line sells at least one unit.';
  if (lines.some((l) => l.unitPricePaise < 1n)) return 'Each line needs a price.';
  if (lines.some(aboveMrp)) return 'A price with GST may not be above its MRP.';
  if (customer.phone && !PHONE.test(customer.phone)) return 'A mobile number has 10 digits.';
  if (customer.gstin && !GSTIN.test(customer.gstin)) return 'That GSTIN is not in the right form.';
  if (customer.gstin && !customer.legalName?.trim())
    return 'A business bill names the business’s legal name.';
  const total = totalsOf(lines.map(priceLine)).totalPaise;
  const methods = new Set(tenders.map((t) => t.method));
  if (tenders.length === 0 || methods.size !== tenders.length)
    return 'Choose how the customer pays.';
  if (tenders.some((t) => t.amountPaise < 1n)) return 'Each payment pays something.';
  if (tenders.reduce((acc, t) => acc + t.amountPaise, 0n) !== total)
    return 'The payments add up to the total.';
  const cash = tenders.find((t) => t.method === 'cash');
  if (cash?.receivedPaise != null && cash.receivedPaise < cash.amountPaise)
    return 'Cash received covers the cash due.';
  if (methods.has('credit') && !(customer.name?.trim() && customer.phone)) {
    return 'Credit on your book needs the customer’s name and phone.';
  }
  return null;
}

/** The change to hand back from cash. */
export const changeDue = (tender: Tender | undefined): bigint =>
  tender?.receivedPaise != null && tender.receivedPaise > tender.amountPaise
    ? tender.receivedPaise - tender.amountPaise
    : 0n;

const UPI_ID = /^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,64}$/;

/**
 * The seller's own UPI request for the exact amount (D26: the money goes to the seller's VPA,
 * never through {Brand}); null without a valid UPI id.
 */
export function upiLink(input: {
  upiId: string | null;
  upiName: string | null;
  amountPaise: bigint;
  note: string;
}): string | null {
  if (!input.upiId || !UPI_ID.test(input.upiId) || input.amountPaise < 1n) return null;
  const rupees = `${input.amountPaise / 100n}.${String(input.amountPaise % 100n).padStart(2, '0')}`;
  const params = new URLSearchParams({
    pa: input.upiId,
    pn: (input.upiName ?? '').slice(0, 60),
    am: rupees,
    cu: 'INR',
    tn: input.note.slice(0, 80),
  });
  return `upi://pay?${params.toString()}`;
}

const IST_MS = 330 * 60_000;

/** The IST date of a moment, `YYYY-MM-DD`. */
export const istDay = (at: Date): string =>
  new Date(at.getTime() + IST_MS).toISOString().slice(0, 10);

/** The financial year (April to March, IST): `2026-27`. */
export function financialYear(at: Date): string {
  const [y, m] = istDay(at).split('-').map(Number) as [number, number];
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** `POS/2627/000001` (P1). */
export const billNumber = (prefix: string, fy: string, seq: number): string =>
  `${prefix}/${fy.slice(2, 4)}${fy.slice(5, 7)}/${String(seq).padStart(6, '0')}`;

/** The bill as core-api's sync takes it: money as paise strings. */
export function syncBody(bill: {
  clientId: string;
  number: string;
  billedAt: string;
  lines: readonly CartLine[];
  customer: Customer;
  tenders: readonly Tender[];
}) {
  const priced = bill.lines.map(priceLine);
  const totals = totalsOf(priced);
  const s = (v: bigint) => v.toString();
  const blank = (v: string | undefined) => (v?.trim() ? v.trim() : undefined);
  return {
    clientId: bill.clientId,
    number: bill.number,
    billedAt: bill.billedAt,
    lines: bill.lines.map((l) => ({
      offerId: l.offerId,
      quantity: l.quantity,
      unitPricePaise: s(l.unitPricePaise),
      gstRateBps: l.gstRateBps,
      mrpPaise: l.mrpPaise === null ? null : s(l.mrpPaise),
    })),
    customer: {
      name: blank(bill.customer.name),
      phone: blank(bill.customer.phone),
      gstin: blank(bill.customer.gstin)?.toUpperCase(),
      legalName: blank(bill.customer.gstin) ? blank(bill.customer.legalName) : undefined,
    },
    tenders: bill.tenders.map((t) => ({
      method: t.method,
      amountPaise: s(t.amountPaise),
      receivedPaise: t.method === 'cash' && t.receivedPaise != null ? s(t.receivedPaise) : null,
      reference: t.reference?.trim() || null,
    })),
    totals: {
      taxablePaise: s(totals.taxablePaise),
      cgstPaise: s(totals.cgstPaise),
      sgstPaise: s(totals.sgstPaise),
      totalPaise: s(totals.totalPaise),
    },
  };
}

export type SyncBill = ReturnType<typeof syncBody>;

/** A scanned code or a typed SKU: the item whose GTIN or SKU it is exactly, case aside. */
export function findByCode(items: readonly PosItem[], code: string): PosItem | undefined {
  const c = code.trim().toUpperCase();
  if (!c) return undefined;
  return items.find((i) => i.gtin === c || i.sku.toUpperCase() === c);
}

/** Items whose title, description or SKU holds every word typed, at most `limit`. */
export function searchItems(items: readonly PosItem[], query: string, limit = 12): PosItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return items
    .filter((i) => {
      const text = `${i.title} ${i.description} ${i.sku}`.toLowerCase();
      return words.every((w) => text.includes(w));
    })
    .slice(0, limit);
}

/** A cart line for an item at its default price; null when Pricing has no rate for it. */
export function lineFor(item: PosItem, quantity = 1): CartLine | null {
  if (item.gstRateBps === null) return null;
  return {
    offerId: item.offerId,
    quantity,
    unitPricePaise: BigInt(item.pricePaise),
    gstRateBps: item.gstRateBps,
    mrpPaise: item.mrpPaise === null ? null : BigInt(item.mrpPaise),
  };
}

/** Adds an item to the cart: one more of a line already there, else a new line. */
export function addToCart(cart: readonly CartLine[], item: PosItem): CartLine[] {
  const existing = cart.find((l) => l.offerId === item.offerId);
  if (existing) return cart.map((l) => (l === existing ? { ...l, quantity: l.quantity + 1 } : l));
  const line = lineFor(item);
  return line ? [...cart, line] : [...cart];
}
