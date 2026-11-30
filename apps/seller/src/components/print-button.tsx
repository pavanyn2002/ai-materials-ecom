'use client';
// Prints the page it is on (a packing slip, the counter's day-end). Hidden on paper. In the app's
// look (TF-UI-40): the hub's 40 px main button.
import { cn, hubCta } from './ds';

export function PrintButton() {
  return (
    <button
      type="button"
      className={cn(hubCta('brand'), 'print:hidden')}
      onClick={() => window.print()}
    >
      Print or save as PDF
    </button>
  );
}
