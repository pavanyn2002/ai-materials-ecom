import { parsePhoneNumberFromString } from 'libphonenumber-js/min';
import { z } from 'zod';

export type ContactKind = 'phone' | 'email';

const Email = z.email();

/** Phone → E.164 (India by default), email → trimmed lowercase. Null when invalid. */
export function normaliseContact(kind: ContactKind, value: string): string | null {
  if (kind === 'phone') {
    const phone = parsePhoneNumberFromString(value, 'IN');
    return phone?.isValid() ? phone.number : null;
  }
  const email = value.trim().toLowerCase();
  return Email.safeParse(email).success ? email : null;
}
