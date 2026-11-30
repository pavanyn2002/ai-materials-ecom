// GST states and union territories (docs/design/adaptability.md §4.1, D-ADAPT-5; R3-14): the one
// list of the codes a place of supply, a GSTIN's first two digits, an address's state and a city's
// state are checked against. The list itself is core-api's statutory, dated setting
// `tax.gst.states`, which Finance changes from a date (a new UT, a merger) without a release; this
// file is its shipped snapshot, equal to the row core-api seeds (a core-api test holds them equal),
// and the fallback wherever the setting cannot be read. Every app and service reads the list from
// here or from the setting: no other copy of it may exist (a source scan, `gst-states-source`).
//
// Pending the CA's confirmation (R3-14's owner input): the 36 codes in use, 97 (Other Territory),
// 96 (Foreign Country, a place of supply outside India) and 25 (Daman and Diu) kept as a legacy
// code of 26 since their merger on 26 January 2020, so records made before it stay valid.
import { z } from 'zod';

export const GST_STATE_KINDS = ['state', 'ut', 'other_territory', 'foreign'] as const;
export type GstStateKind = (typeof GST_STATE_KINDS)[number];

/** One entry of `tax.gst.states`. A type, not an interface: the settings register holds records. */
export type GstState = {
  /** The GST state code: a GSTIN's first two digits and a place of supply. */
  code: string;
  name: string;
  kind: GstStateKind;
  /** The first two digits of a GSTIN registered there; absent where none is issued (96). */
  gstinPrefix?: string | undefined;
  /** An address's state as Identity keeps it (ISO 3166-2:IN); absent where no address is (96, 97). */
  addressCode?: string | undefined;
  /** Set on a retired code: the code that replaced it. It stays valid on stored records only. */
  legacyOf?: string | undefined;
};

/** The shipped snapshot of `tax.gst.states` (core-api migration 0133's seeded row). */
export const GST_STATES: readonly GstState[] = [
  { code: '01', name: 'Jammu and Kashmir', kind: 'ut', gstinPrefix: '01', addressCode: 'JK' },
  { code: '02', name: 'Himachal Pradesh', kind: 'state', gstinPrefix: '02', addressCode: 'HP' },
  { code: '03', name: 'Punjab', kind: 'state', gstinPrefix: '03', addressCode: 'PB' },
  { code: '04', name: 'Chandigarh', kind: 'ut', gstinPrefix: '04', addressCode: 'CH' },
  { code: '05', name: 'Uttarakhand', kind: 'state', gstinPrefix: '05', addressCode: 'UT' },
  { code: '06', name: 'Haryana', kind: 'state', gstinPrefix: '06', addressCode: 'HR' },
  { code: '07', name: 'Delhi', kind: 'ut', gstinPrefix: '07', addressCode: 'DL' },
  { code: '08', name: 'Rajasthan', kind: 'state', gstinPrefix: '08', addressCode: 'RJ' },
  { code: '09', name: 'Uttar Pradesh', kind: 'state', gstinPrefix: '09', addressCode: 'UP' },
  { code: '10', name: 'Bihar', kind: 'state', gstinPrefix: '10', addressCode: 'BR' },
  { code: '11', name: 'Sikkim', kind: 'state', gstinPrefix: '11', addressCode: 'SK' },
  { code: '12', name: 'Arunachal Pradesh', kind: 'state', gstinPrefix: '12', addressCode: 'AR' },
  { code: '13', name: 'Nagaland', kind: 'state', gstinPrefix: '13', addressCode: 'NL' },
  { code: '14', name: 'Manipur', kind: 'state', gstinPrefix: '14', addressCode: 'MN' },
  { code: '15', name: 'Mizoram', kind: 'state', gstinPrefix: '15', addressCode: 'MZ' },
  { code: '16', name: 'Tripura', kind: 'state', gstinPrefix: '16', addressCode: 'TR' },
  { code: '17', name: 'Meghalaya', kind: 'state', gstinPrefix: '17', addressCode: 'ML' },
  { code: '18', name: 'Assam', kind: 'state', gstinPrefix: '18', addressCode: 'AS' },
  { code: '19', name: 'West Bengal', kind: 'state', gstinPrefix: '19', addressCode: 'WB' },
  { code: '20', name: 'Jharkhand', kind: 'state', gstinPrefix: '20', addressCode: 'JH' },
  { code: '21', name: 'Odisha', kind: 'state', gstinPrefix: '21', addressCode: 'OR' },
  { code: '22', name: 'Chhattisgarh', kind: 'state', gstinPrefix: '22', addressCode: 'CT' },
  { code: '23', name: 'Madhya Pradesh', kind: 'state', gstinPrefix: '23', addressCode: 'MP' },
  { code: '24', name: 'Gujarat', kind: 'state', gstinPrefix: '24', addressCode: 'GJ' },
  { code: '25', name: 'Daman and Diu', kind: 'ut', gstinPrefix: '25', legacyOf: '26' },
  {
    code: '26',
    name: 'Dadra and Nagar Haveli and Daman and Diu',
    kind: 'ut',
    gstinPrefix: '26',
    addressCode: 'DH',
  },
  { code: '27', name: 'Maharashtra', kind: 'state', gstinPrefix: '27', addressCode: 'MH' },
  { code: '29', name: 'Karnataka', kind: 'state', gstinPrefix: '29', addressCode: 'KA' },
  { code: '30', name: 'Goa', kind: 'state', gstinPrefix: '30', addressCode: 'GA' },
  { code: '31', name: 'Lakshadweep', kind: 'ut', gstinPrefix: '31', addressCode: 'LD' },
  { code: '32', name: 'Kerala', kind: 'state', gstinPrefix: '32', addressCode: 'KL' },
  { code: '33', name: 'Tamil Nadu', kind: 'state', gstinPrefix: '33', addressCode: 'TN' },
  { code: '34', name: 'Puducherry', kind: 'ut', gstinPrefix: '34', addressCode: 'PY' },
  {
    code: '35',
    name: 'Andaman and Nicobar Islands',
    kind: 'ut',
    gstinPrefix: '35',
    addressCode: 'AN',
  },
  { code: '36', name: 'Telangana', kind: 'state', gstinPrefix: '36', addressCode: 'TG' },
  { code: '37', name: 'Andhra Pradesh', kind: 'state', gstinPrefix: '37', addressCode: 'AP' },
  { code: '38', name: 'Ladakh', kind: 'ut', gstinPrefix: '38', addressCode: 'LA' },
  { code: '96', name: 'Foreign Country', kind: 'foreign' },
  { code: '97', name: 'Other Territory', kind: 'other_territory', gstinPrefix: '97' },
];

/** The kinds a city, an address or a brand's territory is in: India's states and UTs. */
export const PLACE_KINDS: readonly GstStateKind[] = ['state', 'ut'];

/** The GST portal's other spellings of an address's state code, read when it fills a form. */
export const GST_PORTAL_ALIASES: Readonly<Record<string, string>> = {
  OD: 'OR',
  UK: 'UT',
  CG: 'CT',
  TS: 'TG',
  DD: 'DH',
  DN: 'DH',
};

const TWO_DIGITS = '^\\d{2}$';
const TWO_LETTERS = '^[A-Z]{2}$';
/** The patterns the register checks each field with (core-api `tax.gst.states`). */
export const GST_STATE_PATTERNS = { code: TWO_DIGITS, addressCode: TWO_LETTERS } as const;

const Code = z.string().regex(new RegExp(TWO_DIGITS));
const Entry = z.object({
  code: Code,
  name: z.string().trim().min(1).max(80),
  kind: z.enum(GST_STATE_KINDS),
  gstinPrefix: Code.optional(),
  addressCode: z.string().regex(new RegExp(TWO_LETTERS)).optional(),
  legacyOf: Code.optional(),
});

/**
 * `tax.gst.states` in a settings answer (`GET /v1/settings/public`, Identity's read): the list, or
 * null when missing or unusable, so the reader keeps the snapshot.
 */
export function gstStatesOf(value: unknown): GstState[] | null {
  const parsed = z.array(Entry).min(1).max(100).safeParse(value);
  if (!parsed.success) return null;
  const codes = parsed.data.map((s) => s.code);
  return new Set(codes).size === codes.length ? parsed.data : null;
}

/** A list with its lookups. */
export interface GstStateList {
  readonly entries: readonly GstState[];
  /** The entry of a GST code ("29", "7") or an address's state ("KA"); retired ones included. */
  find(code: string): GstState | undefined;
  /** The GST code of a GST code or an address's state; undefined when unknown. */
  gstCode(code: string): string | undefined;
  /** Retired: a legacy code, or a shipped code the list in force no longer names. */
  isRetired(code: string): boolean;
  /**
   * Whether a new record may name the code: listed, not retired and (when given) of these kinds.
   * A stored record keeps a retired code: only new values are checked with this.
   */
  inUse(code: string, kinds?: readonly GstStateKind[]): boolean;
  /** The entries a new record may name, of these kinds. */
  inUseOf(kinds?: readonly GstStateKind[]): GstState[];
  /** A state's name by either code; undefined when unknown. */
  name(code: string): string | undefined;
}

const normal = (code: string) => {
  const key = code.trim().toUpperCase();
  return /^\d$/.test(key) ? `0${key}` : key;
};

/**
 * The list's lookups. `entries` is the list in force (the snapshot when omitted); a shipped code it
 * no longer names is still found, as retired, so a record made under it keeps its meaning.
 */
export function gstStateList(entries: readonly GstState[] = GST_STATES): GstStateList {
  const listed = new Set(entries.map((s) => s.code));
  // The list in force first; a shipped entry only where its key is free, so an address code the
  // list in force gives to another entry resolves to that one, not to the retired shipped one.
  const byCode = new Map<string, GstState>();
  const byLetters = new Map<string, GstState>();
  for (const s of [...entries, ...GST_STATES]) {
    if (!byCode.has(s.code)) byCode.set(s.code, s);
    if (s.addressCode && !byLetters.has(s.addressCode)) byLetters.set(s.addressCode, s);
  }
  const find = (code: string) => {
    const key = normal(code);
    return /^\d{2}$/.test(key) ? byCode.get(key) : byLetters.get(key);
  };
  const isRetired = (code: string) => {
    const state = find(code);
    return !state || state.legacyOf !== undefined || !listed.has(state.code);
  };
  const usable = (s: GstState, kinds?: readonly GstStateKind[]) =>
    s.legacyOf === undefined && listed.has(s.code) && (!kinds || kinds.includes(s.kind));
  return {
    entries,
    find,
    gstCode: (code) => find(code)?.code,
    isRetired,
    inUse(code, kinds) {
      const state = find(code);
      return state !== undefined && usable(state, kinds);
    },
    inUseOf: (kinds) => entries.filter((s) => usable(s, kinds)),
    name: (code) => find(code)?.name,
  };
}

const SHIPPED = gstStateList();

/** A state's name by its GST code or an address's state, in `list`; the code itself when unknown. */
export const stateNameIn = (list: GstStateList, code: string): string => list.name(code) ?? code;

/** A state's name in the shipped list (one argument, so `codes.map(stateName)` reads well). */
export const stateName = (code: string): string => stateNameIn(SHIPPED, code);

const nameKey = (name: string) => name.toLowerCase().replace(/[^a-z]/g, '');

/**
 * An address's state code ("KA") from what the GST records give: their state as a code (or a
 * portal spelling of one) or a name, else the GSTIN's state code ("29"); null when none is a state
 * an address may name.
 */
export function addressStateOf(
  state: string | null | undefined,
  gstStateCode?: string | null,
  list: GstStateList = SHIPPED,
): string | null {
  const places = list.inUseOf(PLACE_KINDS).filter((s) => s.addressCode);
  const raw = (state ?? '').trim();
  const upper = raw.toUpperCase();
  const letters = GST_PORTAL_ALIASES[upper] ?? upper;
  const byLetters = places.find((s) => s.addressCode === letters);
  if (byLetters) return letters;
  const byName = raw ? places.find((s) => nameKey(s.name) === nameKey(raw)) : undefined;
  if (byName) return byName.addressCode!;
  const gst = (gstStateCode ?? '').trim().padStart(2, '0');
  return places.find((s) => s.code === gst)?.addressCode ?? null;
}
