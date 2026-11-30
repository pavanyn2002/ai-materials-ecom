// One list of personal-data and secret keys, used by the logger and the audit log.

/** Keys whose values never reach logs or audit diffs. */
export const SENSITIVE_KEYS = [
  'phone', 'email', 'otp', 'token', 'password', 'secret', 'authorization', 'cookie',
  'gstin', 'pan', 'aadhaar', 'bankAccount', 'accountNumber', 'ifsc',
  'address', 'line1', 'line2', 'pincode', 'contactPhone', 'contactName',
  'fullName', 'fatherName', 'dateOfBirth', 'idNumber', 'findings',
  // A sole proprietor's legal name is their own; a delivery's recipient and site note are free text.
  'legalName', 'receivedBy', 'siteNote',
] as const; // prettier-ignore

export const MASK = '[redacted]';

const SENSITIVE = new Set<string>(SENSITIVE_KEYS);

/** Returns a deep copy with every sensitive key's value replaced by `[redacted]`. */
export function maskPii<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => maskPii(item)) as T;
  if (value === null || typeof value !== 'object' || value instanceof Date) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, SENSITIVE.has(key) ? MASK : maskPii(item)]),
  ) as T;
}
