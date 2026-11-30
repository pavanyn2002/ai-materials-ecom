// While a console page loads: its head and one card, as grey bars (TF-UI-40).
import { Skeleton } from '@brand/site-ui';

export default function Loading() {
  return (
    // A status region may carry a name; a plain div may not (axe: aria-prohibited-attr).
    <div
      data-ds
      role="status"
      aria-busy="true"
      aria-label="Loading"
      className="flex flex-col gap-6"
    >
      <Skeleton className="h-7 w-64 max-w-full" />
      <div className="flex flex-col gap-3 rounded-container border border-border bg-surface p-6">
        {[0, 1, 2, 3, 4, 5].map((line) => (
          <Skeleton key={line} className="h-4 w-full last:w-2/3" />
        ))}
      </div>
    </div>
  );
}
