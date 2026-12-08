// What a kit button draws inside itself: a spinner while work is in flight, then its label. Apart
// from the kit so the plain button (server or client) and the submit button (client only, it reads
// its form's state) draw the same thing.
import type { ReactNode } from 'react';

export function ButtonFace({ loading, children }: { loading: boolean; children: ReactNode }) {
  return (
    <>
      {loading && (
        <span
          aria-hidden="true"
          className="size-3.5 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none"
        />
      )}
      <span>{children}</span>
    </>
  );
}
