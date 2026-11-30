'use client';
// The Settings console's boundary, above its layout, so a failure there (identity or core-api not
// answering while the navigation is built) still shows a page instead of the app's crash screen.
import { Card, ErrorState } from '@brand/ui';
import Link from 'next/link';

export default function SettingsError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main id="main" className="shell__main" tabIndex={-1}>
      <Card>
        <ErrorState
          title="Settings did not load"
          body="One of the services did not answer. Nothing was changed; try again."
          onRetry={reset}
          {...(error.digest ? { reference: error.digest } : {})}
        />
      </Card>
      <p>
        <Link href="/">← Back to Ops</Link>
      </p>
    </main>
  );
}
