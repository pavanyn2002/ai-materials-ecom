'use client';
// Button and LinkButton (ADR-0025 D5): React Aria's Button and Link, so press, hover and keyboard
// focus behave alike on touch, mouse and keyboard, and a submit button still submits its form
// without JavaScript. Labels may wrap on a phone rather than overflow.
import {
  Button as AriaButton,
  Link as AriaLink,
  composeRenderProps,
  type ButtonProps as AriaButtonProps,
  type LinkProps as AriaLinkProps,
} from 'react-aria-components';
import { button, type ButtonVariants } from './button-styles';

export interface ButtonProps extends AriaButtonProps, ButtonVariants {}

/** A button. `type` defaults to `button`; pass `type="submit"` in a form. */
export function Button({ tone, size, className, ...props }: ButtonProps) {
  return (
    <AriaButton
      data-ds
      {...props}
      className={composeRenderProps(className, (own) => button({ tone, size, className: own }))}
    />
  );
}

export interface LinkButtonProps extends AriaLinkProps, ButtonVariants {}

/** A link that looks like a button: it navigates, so it is a link to assistive technology. */
export function LinkButton({ tone, size, className, ...props }: LinkButtonProps) {
  return (
    <AriaLink
      data-ds
      {...props}
      className={composeRenderProps(className, (own) => button({ tone, size, className: own }))}
    />
  );
}
