'use client';
// After a form's server action the page comes back at the top (a redirect drops the fragment), so
// the answer would sit out of sight: this brings its section into view and moves focus to it, for
// screen readers too. Without scripts the page still says the same words at the form.
import { useEffect } from 'react';

export function Reveal({ id }: { id: string }) {
  useEffect(() => {
    const target = document.getElementById(id);
    if (!target) return;
    target.scrollIntoView({ block: 'start' });
    target.focus({ preventScroll: true });
  }, [id]);
  return null;
}
