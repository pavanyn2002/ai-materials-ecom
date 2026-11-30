// The tablet POS (seller-pos.md §4.1): full screen, no Seller Hub frame, installable, and kept by
// the service worker so it opens and bills with no signal. In the app's look (TF-UI-40): the cream
// page edge to edge, a `data-ds` root; white and unpadded on paper.
import type { ReactNode } from 'react';
import { ServiceWorker } from '../../components/pos/service-worker';

export default function PosLayout({ children }: { children: ReactNode }) {
  return (
    <main
      id="main"
      data-ds
      className="min-h-dvh min-w-0 bg-page p-3 text-ink sm:p-4 print:bg-white print:p-0"
    >
      <ServiceWorker />
      {children}
    </main>
  );
}
