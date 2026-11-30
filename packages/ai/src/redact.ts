// Personal data never reaches a provider (G2): contact details and identity numbers become
// placeholders, and the names a prompt lists become `[name]`. Measurements, prices and pincodes
// stay: a quote needs them, and they name nobody. Where a number could be either (two five-digit
// figures side by side read like a mobile written 98450 12345), privacy wins, unless a currency
// sign says it is money.

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi;
// A GSTIN contains its holder's PAN, so it goes first.
const GSTIN = /\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/gi;
const PAN = /\b[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z]\b/gi;
/** Not money: a number right after ₹, Rs or INR is a price, never a phone. */
const NOT_MONEY = String.raw`(?<!(?:₹|\bRs\.?|\bINR)\s?)`;
/**
 * An Indian mobile, with or without +91, 0091, 91 or 0 in front, written whole or in the usual
 * groups: 98450 12345, 984-501-2345, 9845 012 345, 98 4501 2345, with spaces, dots or hyphens.
 */
const MOBILE = new RegExp(
  String.raw`${NOT_MONEY}(?<![\d+])(?:(?:\+|00)?91[\s.-]?|0)?(?:[6-9]\d{9}|[6-9]\d{4}[\s.-]\d{5}|[6-9]\d{2}[\s.-]\d{3}[\s.-]\d{4}|[6-9]\d{3}[\s.-]\d{3}[\s.-]\d{3}|[6-9]\d[\s.-]\d{4}[\s.-]\d{4})(?!\d)`,
  'g',
);
/** A landline with its STD code: 080-41234567, (080) 4123 4567, 02223456789, +91 80 4123 4567. */
const LANDLINE = new RegExp(
  String.raw`${NOT_MONEY}(?<![\d+])(?:(?:\+|00)91[\s.-]?\(?[1-9]\d{1,3}\)?|\(?0[1-9]\d{1,3}\)?)[\s.-]?\d{3,4}[\s.-]?\d{4}(?!\d)`,
  'g',
);
/** The platform's own ids (`usr_…`, `org_…`): a provider has no use for them. */
const PLATFORM_ID = /\b[a-z]{2,4}_[0-9A-HJKMNP-TV-Z]{26}\b/g;
/** Twelve digits starting 2–9 in groups of four with one kind of separator: an Aadhaar's shape. */
const AADHAAR_SHAPE = /(?<!\d)[2-9]\d{3}([ -]?)\d{4}\1\d{4}(?!\d)/g;

// Verhoeff's tables: an Aadhaar number's last digit checks the rest, so twelve-digit figures that
// only look like one (2024 2025 2026, sizes in a row) are left alone nine times in ten.
const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

/** Whether the digits pass Verhoeff's check, as every Aadhaar number does. */
export function verhoeffValid(digits: string): boolean {
  let check = 0;
  [...digits].reverse().forEach((digit, i) => {
    check = D[check]![P[i % 8]![Number(digit)]!]!;
  });
  return check === 0;
}

const isAadhaar = (match: string) => verhoeffValid(match.replace(/\D/g, ''));
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A listed name, its words in any spacing, and each word of three letters or more on its own. */
function namePatterns(names: readonly string[]): RegExp[] {
  const whole = names.map((n) => n.trim().split(/\s+/).filter(Boolean)).filter((w) => w.length);
  const words = new Set(whole.flat().filter((w) => w.length >= 3));
  const sources = [
    ...whole.filter((w) => w.length > 1).map((w) => w.map(escape).join(String.raw`\s+`)),
    ...[...words].map(escape),
  ].sort((a, b) => b.length - a.length);
  return sources.map(
    (source) => new RegExp(`(?<![\\p{L}\\p{N}])${source}(?![\\p{L}\\p{N}])`, 'giu'),
  );
}

/** The text with contact details, identity numbers and the given names replaced. */
export function redactText(text: string, names: readonly string[] = []): string {
  let out = text
    .replace(EMAIL, '[email]')
    .replace(PLATFORM_ID, '[ref]')
    .replace(GSTIN, '[gstin]')
    .replace(PAN, '[pan]')
    .replace(AADHAAR_SHAPE, (match) => (isAadhaar(match) ? '[id-number]' : match))
    .replace(MOBILE, '[phone]')
    .replace(LANDLINE, '[phone]');
  for (const pattern of namePatterns(names)) out = out.replace(pattern, '[name]');
  return out;
}

/** Whatever personal data is left in the text by the same rules: empty after `redactText`. */
export function findPersonalData(text: string): string[] {
  const found = [EMAIL, PLATFORM_ID, GSTIN, PAN, MOBILE, LANDLINE].flatMap((pattern) =>
    [...text.matchAll(new RegExp(pattern.source, pattern.flags))].map((m) => m[0]),
  );
  const aadhaar = [...text.matchAll(new RegExp(AADHAAR_SHAPE.source, 'g'))]
    .map((m) => m[0])
    .filter(isAadhaar);
  return [...found, ...aadhaar];
}
