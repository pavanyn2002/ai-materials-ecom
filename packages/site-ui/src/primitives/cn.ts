// Class joining for the server components: no React Aria here, so importing it keeps a server
// component free of client code (ADR-0025 D1).
import { twMerge } from 'tailwind-merge';

/** Joins classes, the later winning a conflict (`cn('px-2', 'px-4')` is `px-4`). */
export function cn(...classes: Array<string | false | null | undefined>): string {
  return twMerge(classes.filter(Boolean).join(' '));
}

/** The keyboard focus ring for an element whose focus React Aria does not track. */
export const focusRingNative =
  'outline-none focus-visible:ring-3 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface';

/** The keyboard focus ring every interactive primitive shows (WCAG 2.4.7, 1.4.11). */
export const focusRing =
  'outline-none data-focus-visible:ring-3 data-focus-visible:ring-focus-ring data-focus-visible:ring-offset-2 data-focus-visible:ring-offset-surface';
