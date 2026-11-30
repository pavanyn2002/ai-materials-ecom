'use client';
// A button that prints the page: a product's spec sheet, a purchase order, a support ticket's copy.
import { useT } from '../i18n/client';
import { shopProduct } from '../i18n/messages/shop-product';
import { cta } from './ds/styles';

/** Prints the page; the brand's button unless `className` styles it otherwise. */
export function PrintButton({ className = cta('brand', 'md') }: { className?: string }) {
  const t = useT(shopProduct);
  return (
    <button type="button" className={className} onClick={() => window.print()}>
      {t('print')}
    </button>
  );
}
