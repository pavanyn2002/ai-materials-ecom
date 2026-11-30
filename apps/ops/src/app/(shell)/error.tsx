'use client';
import { Card, ErrorState } from '@brand/ui';

export default function ShellError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <Card>
      <ErrorState
        title="This page did not load"
        body="One of the services did not answer. Nothing was changed; try again."
        onRetry={reset}
        {...(error.digest ? { reference: error.digest } : {})}
      />
    </Card>
  );
}
