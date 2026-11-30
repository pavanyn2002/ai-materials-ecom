'use client';
// Some steps finish elsewhere: the aggregator confirms a payment, the PDF renders, a release lands.
// While the home shows one of those, it reads itself again every few seconds, and stops on leaving
// or, with `stopAfterSeconds`, once that long has passed without the step finishing.
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useT } from '../../i18n/client';
import { accountCommonWidgets } from '../../i18n/messages/account-common-widgets';

export function AutoRefresh({
  seconds = 3,
  stopAfterSeconds,
}: {
  seconds?: number;
  stopAfterSeconds?: number;
}) {
  const router = useRouter();
  const t = useT(accountCommonWidgets);
  const [stopped, setStopped] = useState(false);
  useEffect(() => {
    if (stopped) return;
    const timer = setInterval(() => router.refresh(), seconds * 1000);
    const stop =
      stopAfterSeconds === undefined
        ? undefined
        : setTimeout(() => setStopped(true), stopAfterSeconds * 1000);
    return () => {
      clearInterval(timer);
      if (stop) clearTimeout(stop);
    };
  }, [router, seconds, stopAfterSeconds, stopped]);
  return (
    <p data-ds className="text-sm text-ink-muted" role="status">
      {stopped ? t('refreshStopped') : t('refreshing')}
    </p>
  );
}
