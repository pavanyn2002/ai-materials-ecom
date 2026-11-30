// A page that does not exist, or an offer that is not this seller's (core-api answers 404 for both).
// In the app's look (TF-UI-40): the empty shelf over one white panel's words and its way back.
import Link from 'next/link';
import { GATE, GATE_PANEL, GATE_TITLE, cn, hubCta } from '../components/ds';
import { EmptyShelf } from '../components/icons';

export default function NotFound() {
  return (
    <main id="main" data-ds className={GATE}>
      <section className={cn(GATE_PANEL, 'items-start')} aria-labelledby="missing-title">
        <EmptyShelf />
        <h1 id="missing-title" className={GATE_TITLE}>
          Not on this shelf
        </h1>
        <p className="text-ink">This page does not exist, or it belongs to another business.</p>
        <Link className={hubCta('brand', 'lg')} href="/">
          Back to the overview
        </Link>
      </section>
    </main>
  );
}
