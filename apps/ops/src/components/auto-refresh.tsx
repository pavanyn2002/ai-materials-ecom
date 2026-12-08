'use client';
// Some steps finish elsewhere (FI-07): a release lands on a queue event, the aggregator settles a
// payout or a refund, a vendor's payout account is activated. While a screen shows one of those,
// it reads itself again every few seconds, and stops on leaving or once `stopAfterSeconds` have
// passed without the step finishing, so a tab left open does not poll for ever.
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

/** How often a waiting screen reads itself again. */
const REFRESH_SECONDS = 5;
/** How long it keeps doing so before asking for a reload instead. */
const STOP_AFTER_SECONDS = 180;

export function AutoRefresh({
  seconds = REFRESH_SECONDS,
  stopAfterSeconds = STOP_AFTER_SECONDS,
}: {
  seconds?: number;
  stopAfterSeconds?: number;
}) {
  const router = useRouter();
  const [stopped, setStopped] = useState(false);
  useEffect(() => {
    if (stopped) return;
    const timer = setInterval(() => router.refresh(), seconds * 1000);
    const stop = setTimeout(() => setStopped(true), stopAfterSeconds * 1000);
    return () => {
      clearInterval(timer);
      clearTimeout(stop);
    };
  }, [router, seconds, stopAfterSeconds, stopped]);
  return (
    <p data-ds className="text-sm text-ink-muted" role="status">
      {stopped
        ? 'Reload the page to see the latest.'
        : 'Something here is still on its way; this page updates by itself.'}
    </p>
  );
}
