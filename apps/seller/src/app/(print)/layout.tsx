// Pages meant for paper (a packing slip): no Seller Hub frame, only the page and its way back. In
// the app's look (TF-UI-40): a sheet's width on the screen, the whole page on paper, black on
// white.
import type { ReactNode } from 'react';

export default function PrintLayout({ children }: { children: ReactNode }) {
  return (
    <main
      id="main"
      data-ds
      className="mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] content-start gap-4 px-4 py-6 sm:py-10 print:max-w-none print:bg-white print:p-0 print:text-black"
    >
      {children}
    </main>
  );
}
