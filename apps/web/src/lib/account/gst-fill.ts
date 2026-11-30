// Filling the application from the GST records (docs/design/gst-services.md §3, G1): the GSTIN
// typed on the form is looked up, and an active one's legal name and registered address go into
// the form's fields, said as coming from the records; the owner checks them and saves, and saving
// verifies the GSTIN again (R1). A cancelled, suspended or unknown GSTIN fills nothing. The form's
// other values travel in the page's address through the round trip, never the PAN. Pure: tested.
import { addressStateOf } from '@platform/contracts/gst-states';
import { translator, type Locale } from '../../i18n/catalogue';
import { libAccountGstFill } from '../../i18n/messages/lib-account-gst-fill';

/** A GSTIN as the GST portal issues it: state code, PAN, entity number, Z, check character. */
export const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export type GstinStatus = 'active' | 'cancelled' | 'suspended' | 'not_found';

/** core-api's answer for a GSTIN (`GET /v1/gst/gstins/{gstin}`). */
export interface GstinRecord {
  gstin: string;
  status: GstinStatus;
  legalName: string | null;
  tradeName: string | null;
  address: {
    line1: string;
    line2: string | null;
    city: string;
    state: string;
    pincode: string;
  } | null;
  stateCode: string | null;
}

/** The HTTP status of the lookup and, when it answered, the record. */
export interface GstAnswer {
  status: number;
  record?: GstinRecord | undefined;
}

/** The form's fields the records fill. */
export const GST_FIELDS = [
  'legalName',
  'addressLine1',
  'addressLine2',
  'addressCity',
  'addressState',
  'addressPincode',
] as const;
export type GstField = (typeof GST_FIELDS)[number];

export type GstOutcome =
  | 'filled'
  | 'cancelled'
  | 'suspended'
  | 'not_found'
  | 'malformed'
  | 'unavailable'
  | 'busy'
  | 'failed';

export interface GstFill {
  outcome: GstOutcome;
  /** The GSTIN as typed (upper-cased), to keep in its field. */
  gstin: string;
  /** What the records gave, by field; empty unless filled. */
  values: Partial<Record<GstField, string>>;
  /** The name the business trades under, when the records give one. */
  tradeName: string | null;
  /** An active GSTIN's PAN (its 3rd to 12th characters), to fill the PAN field with. */
  pan: string | null;
}

/** The GSTIN typed, upper-cased and without spaces; null when it is not one. */
export function gstinFrom(value: unknown): string | null {
  const gstin = (typeof value === 'string' ? value : '').replace(/\s/g, '').toUpperCase();
  return GSTIN.test(gstin) ? gstin : null;
}

/**
 * The state as the form's two-letter field takes it ("KA"): the records' state as a code or a
 * name, else the GSTIN's state code ("29"); null when neither is one we know. The list is
 * `@platform/contracts/gst-states` (adaptability.md §4.1), never a copy here.
 */
export const stateField = (
  state: string | null | undefined,
  stateCode?: string | null,
): string | null => addressStateOf(state, stateCode);

const REFUSED: Readonly<Record<GstinStatus, GstOutcome>> = {
  active: 'filled',
  cancelled: 'cancelled',
  suspended: 'suspended',
  not_found: 'not_found',
};

/** What the lookup's answer does to the form: the values to fill, or why nothing is filled. */
export function gstFill(gstin: string, answer: GstAnswer | null): GstFill {
  const typed = gstin.replace(/\s/g, '').toUpperCase().slice(0, 15);
  const none = (outcome: GstOutcome): GstFill => ({
    outcome,
    gstin: typed,
    values: {},
    tradeName: null,
    pan: null,
  });
  if (!answer || answer.status === 400 || !GSTIN.test(typed)) return none('malformed');
  if (answer.status === 429) return none('busy');
  if (answer.status === 503 || answer.status === 0) return none('unavailable');
  const record = answer.record;
  if (answer.status !== 200 || !record) return none('failed');
  if (record.status !== 'active') return none(REFUSED[record.status]);
  const values: Partial<Record<GstField, string>> = {};
  const put = (field: GstField, value: string | null | undefined) => {
    const v = value?.trim();
    if (v) values[field] = v;
  };
  put('legalName', record.legalName);
  const address = record.address;
  if (address) {
    put('addressLine1', address.line1);
    // The registered address replaces what was typed whole: an area the records lack is emptied.
    values.addressLine2 = address.line2?.trim() ?? '';
    put('addressCity', address.city);
    put('addressState', stateField(address.state, record.stateCode));
    put('addressPincode', address.pincode);
  }
  if (!values.legalName && !values.addressLine1) return none('failed');
  return {
    outcome: 'filled',
    gstin: typed,
    values,
    tradeName: record.tradeName?.trim() || null,
    pan: typed.slice(2, 12),
  };
}

/** Whether a field's value came from the GST records (an emptied one did not). */
export const fromGst = (fill: GstFill | null, field: GstField): boolean =>
  Boolean(fill?.values[field]);

/** What was filled: the legal name, the registered address, both, or neither. */
function filledWhat(fill: GstFill): 'both' | 'name' | 'address' | 'none' {
  const name = fromGst(fill, 'legalName');
  const address = GST_FIELDS.some((f) => f !== 'legalName' && fromGst(fill, f));
  if (name && address) return 'both';
  if (name) return 'name';
  return address ? 'address' : 'none';
}

/** The words a fill says beside the GSTIN; `refused` when nothing was filled. */
export function gstFillText(fill: GstFill, locale: Locale): { text: string; refused: boolean } {
  const t = translator(locale, libAccountGstFill);
  switch (fill.outcome) {
    case 'filled': {
      const what = filledWhat(fill);
      return {
        refused: false,
        text: fill.tradeName
          ? t('filledTrades', { what, tradeName: fill.tradeName })
          : t('filled', { what }),
      };
    }
    case 'cancelled':
      return { refused: true, text: t('cancelled') };
    case 'suspended':
      return { refused: true, text: t('suspended') };
    case 'not_found':
      return { refused: true, text: t('notFound') };
    case 'malformed':
      return { refused: true, text: t('malformed') };
    case 'unavailable':
      return { refused: true, text: t('unavailable') };
    case 'busy':
      return { refused: true, text: t('busy') };
    case 'failed':
      return { refused: true, text: t('failed') };
  }
}

/** Longest value kept from the form through the round trip (the PIN codes served are the most). */
const MAX_KEPT = 3000;

/**
 * The page's address for a fill: the form's values by name (several values of one name joined by
 * commas), and `gst=fill` to look the GSTIN up. Fields not named, the PAN among them, are left out.
 */
export function fillQuery(
  form: FormData,
  names: readonly string[],
): Record<string, string | undefined> {
  const query: Record<string, string | undefined> = { gst: 'fill' };
  for (const name of names) {
    const value = form
      .getAll(name)
      .map((v) => (typeof v === 'string' ? v.trim() : ''))
      .filter(Boolean)
      .join(',');
    if (value) query[name] = value.slice(0, MAX_KEPT);
  }
  return query;
}

/** A value kept in the page's address, or undefined when it carries none. */
export function kept(
  params: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const value = params[name];
  return Array.isArray(value) ? value[0] : value;
}
