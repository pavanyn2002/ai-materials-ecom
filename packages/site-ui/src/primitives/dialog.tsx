'use client';
// Dialog and ConfirmDialog (ADR-0025 D5) on React Aria's Modal and Dialog: focus moves in and is
// trapped, returns to the trigger on close, the page behind is inert and does not scroll, and
// Escape closes. A confirmation is an alert dialog that only its buttons close.
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  Dialog as AriaDialog,
  DialogTrigger,
  Heading,
  Modal as AriaModal,
  ModalOverlay,
  type DialogProps as AriaDialogProps,
  type ModalOverlayProps,
} from 'react-aria-components';
import { twMerge } from 'tailwind-merge';
import { Button } from './button';
import { withBase } from './utils';

export { DialogTrigger };

export interface ModalProps extends ModalOverlayProps {
  /** `sm` for a confirmation, `md` for a form, `lg` for a review. */
  size?: 'sm' | 'md' | 'lg';
}

const WIDTH = { sm: 'max-w-sm', md: 'max-w-lg', lg: 'max-w-3xl' } as const;

/** The overlay and its panel; a Dialog goes inside. Dismissed by clicking outside unless told. */
export function Modal({
  size = 'md',
  className,
  isDismissable = true,
  children,
  ...props
}: ModalProps) {
  return (
    <ModalOverlay
      data-ds
      {...props}
      isDismissable={isDismissable}
      className="ds-overlay bg-ink/40 fixed inset-0 z-50 flex min-h-dvh items-end justify-center p-0 sm:items-center sm:p-4"
    >
      <AriaModal
        className={withBase(
          className,
          `ds-modal max-h-[90dvh] w-full ${WIDTH[size]} rounded-t-container border-border bg-surface text-ink shadow-overlay sm:rounded-container overflow-auto border`,
        )}
      >
        {children}
      </AriaModal>
    </ModalOverlay>
  );
}

export interface DialogProps extends Omit<AriaDialogProps, 'children'> {
  title: ReactNode;
  description?: ReactNode;
  /** The body, or a function of `close`. */
  children?: ReactNode | ((close: () => void) => ReactNode);
  /** The close button's accessible name, in the page's language. */
  closeLabel?: string;
}

/** A titled dialog with a close button; put it inside a Modal. */
export function Dialog({
  title,
  description,
  children,
  closeLabel = 'Close',
  className,
  ...props
}: DialogProps) {
  return (
    <AriaDialog {...props} className={twMerge('relative p-5 outline-none sm:p-6', className)}>
      {({ close }) => (
        <>
          <div className="flex items-start gap-3 pe-8">
            <div className="flex flex-col gap-1">
              <Heading slot="title" className="font-heading text-ink text-lg font-semibold">
                {title}
              </Heading>
              {description ? <p className="text-ink-muted text-sm">{description}</p> : null}
            </div>
          </div>
          <Button
            tone="ghost"
            size="icon"
            aria-label={closeLabel}
            onPress={close}
            className="absolute end-3 top-3 size-9"
          >
            <X aria-hidden />
          </Button>
          {children ? (
            <div className="mt-4 text-sm">
              {typeof children === 'function' ? children(close) : children}
            </div>
          ) : null}
        </>
      )}
    </AriaDialog>
  );
}

export interface ConfirmDialogProps {
  title: ReactNode;
  body?: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  /** `danger` for an action that cannot be undone. */
  tone?: 'brand' | 'danger';
  onConfirm: () => void;
  isOpen?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
}

/**
 * A question before an action. Only its buttons close it (not a click outside); Cancel takes the
 * focus first, so Enter never confirms by accident.
 */
export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  cancelLabel,
  tone = 'brand',
  onConfirm,
  isOpen,
  onOpenChange,
}: ConfirmDialogProps) {
  return (
    <Modal size="sm" isDismissable={false} isOpen={isOpen} onOpenChange={onOpenChange}>
      <AriaDialog role="alertdialog" className="p-5 outline-none sm:p-6">
        {({ close }) => (
          <>
            <Heading slot="title" className="font-heading text-ink text-lg font-semibold">
              {title}
            </Heading>
            {body ? <div className="text-ink-muted mt-2 text-sm">{body}</div> : null}
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button tone="outline" onPress={close} autoFocus>
                {cancelLabel}
              </Button>
              <Button
                tone={tone}
                onPress={() => {
                  onConfirm();
                  close();
                }}
              >
                {confirmLabel}
              </Button>
            </div>
          </>
        )}
      </AriaDialog>
    </Modal>
  );
}
