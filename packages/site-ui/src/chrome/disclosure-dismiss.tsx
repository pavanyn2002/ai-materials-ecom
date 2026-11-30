'use client';
// A progressive enhancement for the chrome's `<details>` menus (TB-02): without scripts a menu
// opens and closes from its summary; with them it also closes on Escape (focus back on the
// summary), on a press outside it, and when one of its links is chosen, since a client-side
// navigation keeps the frame, and so the open menu, on screen.
import { useEffect, useRef } from 'react';

export function DisclosureDismiss() {
  const marker = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const details = marker.current?.closest('details');
    if (!details) return;
    const close = (returnFocus: boolean) => {
      if (!details.open) return;
      details.open = false;
      if (returnFocus) details.querySelector('summary')?.focus();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && details.open) {
        event.preventDefault();
        close(true);
      }
    };
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !details.contains(event.target)) close(false);
    };
    const onClick = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest('a[href]')) close(false);
    };
    details.addEventListener('keydown', onKey);
    details.addEventListener('click', onClick);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      details.removeEventListener('keydown', onKey);
      details.removeEventListener('click', onClick);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, []);
  return <span ref={marker} hidden />;
}
