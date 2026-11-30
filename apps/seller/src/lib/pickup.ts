// Who hands a pickup address's goods to the carrier (marketplace-orders.md Q13): a located offer
// cannot be checked out without one, so Seller Hub asks for it with the address. Pure.

export interface PickupContact {
  name: string;
  phone: string;
}

/**
 * The contact from a form's two fields: both, as the API takes them (a 10-digit mobile after
 * spaces, dashes and a leading +91 or 0), or neither (nothing to change), else `pickup_contact`.
 */
export function pickupContactFrom(
  name: unknown,
  phone: unknown,
): { ok: true; contact: PickupContact | null } | { ok: false; error: 'pickup_contact' } {
  const who = String(name ?? '').trim();
  const number = String(phone ?? '')
    .replace(/[\s-]/g, '')
    .replace(/^(\+91|0)/, '');
  if (who === '' && number === '') return { ok: true, contact: null };
  if (who.length < 2 || who.length > 100 || !/^[6-9]\d{9}$/.test(number)) {
    return { ok: false, error: 'pickup_contact' };
  }
  return { ok: true, contact: { name: who, phone: number } };
}
