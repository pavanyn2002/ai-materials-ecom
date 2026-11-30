'use client';
// Sign-out clears the phone (R1-52 APP-4): field mode's queue is deleted before the session ends,
// so no report waits here for whoever signs in next, and the answer's Clear-Site-Data header
// clears the rest. The staff member's own unsent reports are named first. Without JavaScript the
// form still signs out, and the header still clears the browser's storage.
import { cn, cta } from '@brand/site-ui';
import { useRef, type FormEvent } from 'react';
import { deleteFieldQueue, fieldStore } from '../lib/field-idb';
import { signOutWarning } from '../lib/field-outbox';

/** The question to ask first; none when the queue cannot be read (the deletion still runs). */
async function unsentWarning(userId: string): Promise<string | null> {
  try {
    const { store } = await fieldStore();
    return signOutWarning(await store.all(), userId);
  } catch {
    return null;
  }
}

export function SignOut({ userId }: { userId: string }) {
  const busy = useRef(false);

  async function clearThenSignOut(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    const form = event.currentTarget;
    const warning = await unsentWarning(userId);
    if (warning && !window.confirm(warning)) {
      busy.current = false;
      return;
    }
    // A phone that cannot delete it still signs out: Clear-Site-Data clears it, the next account
    // never sends these reports (the ownership rule) and Ops' routes refuse them.
    await deleteFieldQueue().catch(() => undefined);
    form.submit();
  }

  return (
    <form action="/auth/signout" method="post" onSubmit={(event) => void clearThenSignOut(event)}>
      <button type="submit" className={cn(cta('outline', 'sm'), 'no-underline')}>
        Sign out
      </button>
    </form>
  );
}
