// Shipments, holidays and parcel sizes as Ops work them (docs/design/logistics.md §3, §4;
// ops-logistics-finance.md, FS-04): which steps a shipment's state allows, the forms read into
// core-api's bodies (a shipment for a reference, a booking with the seller's own e-way bill, a
// cancellation's reason, a serviceability check, a holiday, a category's parcel size). core-api
// checks every one of them again. Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { paiseFromRupees } from './money';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type ShipmentRow = Json<'/admin/logistics/shipments'>['shipments'][number];
export type ShipmentStatus = ShipmentRow['status'];
export type Holiday = Json<'/admin/logistics/holidays'>['holidays'][number];
export type ParcelDefault = Json<'/admin/logistics/parcel-defaults'>['defaults'][number];
type CreateBody = NonNullable<
  CoreApiPaths['/admin/logistics/shipments']['post']['requestBody']
>['content']['application/json'];
export type ReferenceKind = CreateBody['referenceKind'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
export const SHIPMENT_ID = new RegExp(`^shp_${ULID}$`);
export const CATEGORY_ID = new RegExp(`^cat_${ULID}$`);
const ORG_ID = new RegExp(`^org_${ULID}$`);
const VARIANT_ID = new RegExp(`^var_${ULID}$`);
const REFERENCE_ID = new RegExp(`^[a-z]{2,4}_${ULID}$`);
const PINCODE = /^[1-9]\d{5}$/;
const STATE = /^[A-Z]{2}$/;
const MOBILE = /^[6-9]\d{9}$/;
const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
/** An e-way bill number: twelve digits (logistics.md L3). */
const EWAY_BILL = /^\d{12}$/;
/** L3: above ₹50,000 a shipment is not booked without an e-way bill. */
export const EWAY_THRESHOLD_PAISE = 5_000_000n;
/** The item limits core-api's body has (logistics rules MAX_ITEMS, MAX_QUANTITY). */
const MAX_ITEMS = 100;
const MAX_QUANTITY = 10_000;
const MAX_LEAD_DAYS = 60;

export const SHIPMENTS = '/marketplace/shipments';
export const LOGISTICS_SETTINGS = '/marketplace/logistics';
export const shipmentHref = (id: string) => `${SHIPMENTS}/${id}`;

export const SHIPMENT_STATUSES = [
  'quoted',
  'booked',
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'delivered',
  'failed',
  'cancelled',
  'returned',
] as const satisfies readonly ShipmentStatus[];

export const isShipmentStatus = (value: string): value is ShipmentStatus =>
  (SHIPMENT_STATUSES as readonly string[]).includes(value);

export const REFERENCE_KIND: Record<ReferenceKind, string> = {
  materials_order: 'A project’s materials order',
  seller_order: 'A marketplace order',
  seller_order_return: 'A return’s pickup from the site',
  seller_order_replacement: 'A replacement',
};

/** Where a shipment's reference opens in Ops, when it has a page. */
export function referenceHref(kind: ReferenceKind, id: string): string | null {
  if (kind === 'seller_order') return `/marketplace/orders/${id}`;
  if (kind === 'materials_order') return `/queues/materials-orders/${id}`;
  return null;
}

export type ShipmentAction = 'book' | 'cancel' | 'poll';

/**
 * §3: a quoted shipment is booked or cancelled; a booked one is cancelled before pickup; the
 * carrier is asked for news of one it holds (booked to failed). Terminal ones take nothing.
 */
export function shipmentActions(status: ShipmentStatus): ShipmentAction[] {
  if (status === 'quoted') return ['book', 'cancel'];
  if (status === 'booked') return ['cancel', 'poll'];
  if (['picked_up', 'in_transit', 'out_for_delivery', 'failed'].includes(status)) return ['poll'];
  return [];
}

/** L3: whether booking needs an e-way bill (the consignment above ₹50,000). */
export const needsEwayBill = (declaredValuePaise: string) =>
  BigInt(declaredValuePaise) > EWAY_THRESHOLD_PAISE;

/** Grams as kilograms, to three places at most. */
export const kilograms = (grams: number) =>
  `${(grams / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 })} kg`;

/** "300 × 200 × 100 mm". */
export const sizeMm = (p: { lengthMm: number; widthMm: number; heightMm: number }) =>
  `${p.lengthMm} × ${p.widthMm} × ${p.heightMm} mm`;

type Form = { get(name: string): unknown };
const text = (form: Form, name: string) => String(form.get(name) ?? '').trim();
type Read<T> = { ok: true; body: T } | { ok: false; error: string };

/** Each line "var_… 3" (or "var_…, 3"): a variant and its quantity, each variant once. */
export function readItems(value: string): CreateBody['items'] | null {
  const lines = value
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0 || lines.length > MAX_ITEMS) return null;
  const items: CreateBody['items'] = [];
  for (const line of lines) {
    const match = /^(\S+?)[\s,]+(\d{1,5})$/.exec(line);
    if (!match || !VARIANT_ID.test(match[1]!)) return null;
    const quantity = Number(match[2]);
    if (quantity < 1 || quantity > MAX_QUANTITY) return null;
    if (items.some((i) => i.variantId === match[1])) return null;
    items.push({ variantId: match[1]!, quantity });
  }
  return items;
}

function readAddress(form: Form, prefix: 'pickup' | 'delivery') {
  const f = (name: string) => text(form, `${prefix}.${name}`);
  const address = {
    name: f('name'),
    line1: f('line1'),
    line2: f('line2') || null,
    city: f('city'),
    state: f('state').toUpperCase(),
    pincode: f('pincode'),
    contactName: f('contactName'),
    contactPhone: f('contactPhone').replace(/^\+91/, '').replace(/\s/g, ''),
  };
  const ok =
    address.name.length >= 1 &&
    address.name.length <= 120 &&
    address.line1.length >= 3 &&
    address.line1.length <= 200 &&
    (address.line2 ?? '').length <= 200 &&
    address.city.length >= 2 &&
    address.city.length <= 100 &&
    STATE.test(address.state) &&
    PINCODE.test(address.pincode) &&
    address.contactName.length >= 1 &&
    address.contactName.length <= 120 &&
    MOBILE.test(address.contactPhone);
  return ok ? address : null;
}

/**
 * §4 `POST /admin/logistics/shipments`: the reference, the seller, both addresses with their
 * contacts (the delivery's floor and note), the items, the consignment's value in rupees and,
 * optionally, the seller's lead days.
 */
export function readCreate(form: Form): Read<CreateBody> {
  const referenceKind = text(form, 'referenceKind');
  const referenceId = text(form, 'referenceId');
  const sellerOrgId = text(form, 'sellerOrgId');
  if (!Object.hasOwn(REFERENCE_KIND, referenceKind) || !REFERENCE_ID.test(referenceId)) {
    return { ok: false, error: 'shipment_reference' };
  }
  if (!ORG_ID.test(sellerOrgId)) return { ok: false, error: 'shipment_seller' };
  const pickup = readAddress(form, 'pickup');
  const deliveryBase = readAddress(form, 'delivery');
  if (!pickup || !deliveryBase) return { ok: false, error: 'shipment_address' };
  const floor = text(form, 'delivery.floor');
  const note = text(form, 'delivery.note');
  if (floor.length > 100 || note.length > 500) return { ok: false, error: 'shipment_address' };
  const items = readItems(text(form, 'items'));
  if (!items) return { ok: false, error: 'shipment_items' };
  const declaredValuePaise = paiseFromRupees(text(form, 'declaredValue'));
  if (declaredValuePaise === null || declaredValuePaise === '0' || declaredValuePaise.length > 13) {
    return { ok: false, error: 'shipment_value' };
  }
  const lead = text(form, 'leadDays');
  if (lead !== '' && (!/^\d{1,2}$/.test(lead) || Number(lead) > MAX_LEAD_DAYS)) {
    return { ok: false, error: 'shipment_lead_days' };
  }
  return {
    ok: true,
    body: {
      referenceKind: referenceKind as ReferenceKind,
      referenceId,
      sellerOrgId,
      pickup,
      delivery: { ...deliveryBase, floor: floor || null, note: note || null },
      items,
      declaredValuePaise,
      ...(lead === '' ? {} : { leadDays: Number(lead) }),
    },
  };
}

/**
 * §4 book: the seller's own e-way bill number (twelve digits) or none. Above ₹50,000 one is
 * required here; core-api refuses it too (`EWAY_BILL_INVOICE_REQUIRED`).
 */
export function readBook(
  form: Form,
  declaredValuePaise: string,
): Read<{ ewayBillNumber?: string }> {
  const number = text(form, 'ewayBillNumber').replace(/\s/g, '');
  if (number === '') {
    return needsEwayBill(declaredValuePaise)
      ? { ok: false, error: 'EWAY_BILL_INVOICE_REQUIRED' }
      : { ok: true, body: {} };
  }
  return EWAY_BILL.test(number)
    ? { ok: true, body: { ewayBillNumber: number } }
    : { ok: false, error: 'EWAY_BILL_INVALID' };
}

/** A cancellation's reason: 3 to 500 characters. */
export function readReason(form: Form): Read<{ reason: string }> {
  const reason = text(form, 'reason');
  return reason.length >= 3 && reason.length <= 500
    ? { ok: true, body: { reason } }
    : { ok: false, error: 'shipment_reason' };
}

/** Both PIN codes for a serviceability check, or null when either is not six digits. */
export function readPincodes(
  pickup: string | undefined,
  delivery: string | undefined,
): { pickupPincode: string; deliveryPincode: string } | null {
  const p = (pickup ?? '').trim();
  const d = (delivery ?? '').trim();
  return PINCODE.test(p) && PINCODE.test(d) ? { pickupPincode: p, deliveryPincode: d } : null;
}

/** A holiday: a real calendar day and a name of 2 to 100 characters. */
export function readHoliday(form: Form): Read<{ date: string; name: string }> {
  const date = text(form, 'date');
  const name = text(form, 'name');
  const real = ISO_DATE.test(date) && new Date(`${date}T00:00:00Z`).toISOString().startsWith(date);
  if (!real) return { ok: false, error: 'holiday_date' };
  if (name.length < 2 || name.length > 100) return { ok: false, error: 'holiday_name' };
  return { ok: true, body: { date, name } };
}

/** A date the holiday list's link can carry: a real calendar day. */
export const isHolidayDate = (value: string) =>
  ISO_DATE.test(value) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

/** The year the holiday list shows: the query's (2020 to 2100), else this IST year. */
export function holidayYear(value: string | undefined, now: Date): number {
  const asked = Number(value);
  if (Number.isInteger(asked) && asked >= 2020 && asked <= 2100) return asked;
  return new Date(now.getTime() + 330 * 60_000).getUTCFullYear();
}

/** A category's parcel: its weight in kilograms (to grams) and its size in millimetres. */
export function readParcel(form: Form): Read<{
  categoryId: string;
  size: { weightGrams: number; lengthMm: number; widthMm: number; heightMm: number };
}> {
  const categoryId = text(form, 'categoryId');
  if (!CATEGORY_ID.test(categoryId)) return { ok: false, error: 'parcel_category' };
  const kg = text(form, 'weightKg');
  const match = /^(\d{1,4})(?:\.(\d{1,3}))?$/.exec(kg);
  const weightGrams = match ? Number(match[1]) * 1000 + Number((match[2] ?? '').padEnd(3, '0')) : 0;
  const mm = (name: string) => {
    const value = text(form, name);
    return /^\d{1,5}$/.test(value) ? Number(value) : 0;
  };
  const size = {
    weightGrams,
    lengthMm: mm('lengthMm'),
    widthMm: mm('widthMm'),
    heightMm: mm('heightMm'),
  };
  const ok =
    size.weightGrams >= 1 &&
    size.weightGrams <= 5_000_000 &&
    [size.lengthMm, size.widthMm, size.heightMm].every((v) => v >= 1 && v <= 20_000);
  return ok ? { ok: true, body: { categoryId, size } } : { ok: false, error: 'parcel_size' };
}
