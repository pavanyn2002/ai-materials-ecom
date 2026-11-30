'use client';
// A GET form whose choice applies as it changes (trade-extras.md E4's pickup ticks): any change
// inside it sends it. Its own submit button stays for visitors without scripts.
import type { ComponentProps } from 'react';

export function SubmitOnChange(props: Omit<ComponentProps<'form'>, 'onChange'>) {
  return <form {...props} onChange={(event) => event.currentTarget.requestSubmit()} />;
}
