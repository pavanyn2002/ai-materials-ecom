// The buyer's delivery codes on a supplier's own delivery (docs/design/own-delivery.md D1–D5, §6,
// FG-14): what the order page shows and what came back from asking a new code.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

type Path = CoreApiPaths['/v1/checkouts/{id}/orders/{orderId}/delivery-codes']['get'];
export type DeliveryCodesView = Path extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export const DELIVERY_CODE_NOTICES = ['renewed', 'limit', 'failed'] as const;
export type DeliveryCodeNotice = (typeof DELIVERY_CODE_NOTICES)[number];

export const deliveryCodeNotice = (value: string | undefined): DeliveryCodeNotice | null =>
  (DELIVERY_CODE_NOTICES as readonly string[]).includes(value ?? '')
    ? (value as DeliveryCodeNotice)
    : null;

/** The notice for what core-api answered to a renewal. */
export const renewNotice = (code: string | undefined): DeliveryCodeNotice =>
  code === 'DELIVERY_CODE_LIMIT' ? 'limit' : 'failed';

/** A delivery's id as the renew form sends it: the order's or a part's. */
export const DELIVERY_TARGET_ID = /^(mto|odp)_[0-9A-HJKMNP-TV-Z]{26}$/;

/** The code shown in groups of three, easier to read out over the phone. */
export const spaced = (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`;
