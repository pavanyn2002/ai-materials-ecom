'use client';
// Small browser-only pieces of the shop: the compare page keeps the tray in step with its URL; the
// spec sheet's print button is the shared one (without scripts the browser's own Print does the
// same). In the site's look (TF-UI-40).
import { useEffect } from 'react';
import {
  COMPARE_EVENT,
  COMPARE_KEY,
  encodeState,
  type CompareItem,
} from '../../lib/storefront/compare';

/** Makes the tray what the compare page shows, so removing on the page empties the tray too. */
export function CompareSync({
  category,
  items,
}: {
  category: string | null;
  items: CompareItem[];
}) {
  const value = encodeState({ category: items.length > 0 ? category : null, items });
  useEffect(() => {
    try {
      window.localStorage.setItem(COMPARE_KEY, value);
      window.dispatchEvent(new Event(COMPARE_EVENT));
    } catch {
      // Storage refused (a private window): the page still works from its URL.
    }
  }, [value]);
  return null;
}

export { PrintButton } from '../print-button';
