// Class names joined, skipping the empty ones. A plain module, not a client one, so server
// components (the notification inbox) may call it; `primitives` re-exports it for the rest.
export const cx = (...names: (string | false | null | undefined)[]) =>
  names.filter(Boolean).join(' ');
