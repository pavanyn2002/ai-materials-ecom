// Shared class helpers for the primitives (ADR-0025 D2). React Aria passes state to a function
// className; these merge a primitive's own classes with the caller's, either form.
import { composeRenderProps } from 'react-aria-components';
import { twMerge } from 'tailwind-merge';

export { focusRing } from './cn';

/** A primitive's base classes, then the caller's, merged so the caller's win a conflict. */
export function withBase<T>(
  className: string | ((values: T) => string) | undefined,
  base: string,
): string | ((values: T) => string) {
  return composeRenderProps(className, (own) => twMerge(base, own));
}
