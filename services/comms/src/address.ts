import { createHmac } from 'node:crypto';
import { AppError, normaliseContact, type ContactKind } from '@platform/kernel';

/** Normalised address, or RECIPIENT_INVALID (400). */
export function normaliseAddress(kind: ContactKind, value: string): string {
  const normalised = normaliseContact(kind, value);
  if (!normalised) throw new AppError('RECIPIENT_INVALID', 400, `That ${kind} is not valid.`);
  return normalised;
}

/** Keyed hash used for suppressions and delivery records instead of the address itself. */
export function addressHash(
  hmacKey: string,
  kind: ContactKind | 'push',
  normalised: string,
): string {
  return createHmac('sha256', Buffer.from(hmacKey, 'base64'))
    .update(`${kind}:${normalised}`)
    .digest('hex');
}
