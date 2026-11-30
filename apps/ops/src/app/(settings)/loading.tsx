// While the Settings console's layout and page load; above the layout, as error.tsx is. Its head
// and one card, as grey bars (TF-UI-40).
import { Skeleton } from '@brand/site-ui';

export default function SettingsLoading() {
  return (
    // A status region may carry a name; a plain div may not (axe: aria-prohibited-attr).
    <div
      data-ds
      role="status"
      aria-busy="true"
      aria-label="Loading settings"
      className="shell__main flex flex-col gap-6"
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
