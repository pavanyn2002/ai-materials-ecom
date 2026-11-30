// Missing-product requests (docs/design/buyer-extras.md DL11; FG-13): a signed-in person asks
// Ops to add a product the catalogue lacks; Ops answer it once. Pure.
import { stateMachine } from '@platform/kernel';
import type { ProductRequestStatus } from './schema';

export const PRODUCT_REQUEST_STATUSES = ['open', 'added', 'declined'] as const;
export const PRODUCT_REQUEST_DECISIONS = ['added', 'declined'] as const;
export type ProductRequestDecision = (typeof PRODUCT_REQUEST_DECISIONS)[number];

/** DL11: answered once, never reopened. */
export const PRODUCT_REQUEST = stateMachine<ProductRequestStatus>('product request', {
  open: ['added', 'declined'],
  added: [],
  declined: [],
});

export const REQUEST_NAME_MIN = 3;
export const REQUEST_NAME_MAX = 120;
export const REQUEST_BRAND_MAX = 80;
export const REQUEST_DESCRIPTION_MAX = 1000;
export const REQUEST_LINK_MAX = 500;

/** A trimmed, single-spaced text, or null when empty. */
export const cleanText = (value: string | null | undefined): string | null => {
  const text = value?.trim().replace(/\s+/g, ' ') ?? '';
  return text === '' ? null : text;
};

/** DL11: a link the person gives is an https address, or nothing. */
export function safeLink(value: string | null | undefined): string | null | 'invalid' {
  const text = value?.trim() ?? '';
  if (text === '') return null;
  if (text.length > REQUEST_LINK_MAX) return 'invalid';
  try {
    const url = new URL(text);
    return url.protocol === 'https:' && url.hostname.includes('.') ? url.toString() : 'invalid';
  } catch {
    return 'invalid';
  }
}
