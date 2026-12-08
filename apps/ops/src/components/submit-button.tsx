'use client';
// The kit's submit button (FI-14): while its own form's action is in flight it takes no second
// press and shows the spinner, so a double click cannot send an irreversible action twice (the
// second would be refused and its "Not done" would land over the first's success). A client
// component because only one rendered inside the form can read that form's state; the kit's
// `Button` renders it for `type="submit"`, so every form gets it without asking.
//
// The button is disabled only once the form is pending, which React sets after the submission
// has started: the pressed button's own `name` and `value` are already in the form's data by
// then, so a form with two submit buttons still sends the one that was pressed.
import type { ComponentProps } from 'react';
import { useFormStatus } from 'react-dom';
import { ButtonFace } from './button-face';

export interface SubmitButtonProps extends Omit<ComponentProps<'button'>, 'type'> {
  /** Asked for by the caller, on top of the form's own pending state. */
  loading?: boolean;
}

/** Whether this button is the one that sent the form: the only one, or the one whose value went. */
function wasPressed(data: FormData | null, name: string | undefined, value: unknown): boolean {
  if (!name || !data) return true;
  return data.get(name) === String(value ?? '');
}

export function SubmitButton({
  loading = false,
  disabled,
  children,
  name,
  value,
  ...rest
}: SubmitButtonProps) {
  const { pending, data } = useFormStatus();
  // Every submit button of the pending form is blocked; only the pressed one spins.
  const spinning = loading || (pending && wasPressed(data, name, value));
  return (
    <button
      type="submit"
      name={name}
      value={value}
      disabled={disabled || loading || pending}
      aria-busy={spinning || undefined}
      {...rest}
    >
      <ButtonFace loading={spinning}>{children}</ButtonFace>
    </button>
  );
}
