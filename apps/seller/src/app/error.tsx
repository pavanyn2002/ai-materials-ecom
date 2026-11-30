'use client';
// A page whose data did not load (core-api or Identity unavailable): the seller's work is safe,
// and trying again is the next step. Never shown as an empty ledger. Next.js reports the error on
// the server. In the app's look (TF-UI-40): one white panel on the cream page, announced at once.
import { GATE, GATE_PANEL, GATE_TITLE, cn, hubCta } from '../components/ds';

export default function PageError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main id="main" data-ds className={GATE}>
      <section className={GATE_PANEL} role="alert" aria-labelledby="error-title">
        <h1 id="error-title" className={GATE_TITLE}>
          This did not load
        </h1>
        <p className="text-ink">
          We could not reach our servers just now. Nothing you saved is lost.
        </p>
        {error.digest ? (
          <p className="text-sm break-all text-ink-muted">Reference: {error.digest}</p>
        ) : null}
        <button type="button" className={cn(hubCta('brand', 'lg'), 'self-start')} onClick={reset}>
          Try again
        </button>
      </section>
    </main>
  );
}
