'use client';
// Makes a RouteDialog modal once the page hydrates (TF-UI-31): the server rendered it `open` (a
// panel over a dimmed page); here it moves to the top layer with showModal(), so the page behind is
// inert and focus stays inside. Escape and a click on the backdrop go to the close link's URL, as
// its Close link does; the page does not scroll behind it (its scrollbar's room kept, so nothing
// shifts); and when it closes, focus goes back to the link that opened it. It renders nothing.
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Whether a pointer event fell outside the dialog's box (on its backdrop). */
function outside(element: HTMLDialogElement, event: MouseEvent): boolean {
  if (event.target !== element) return false;
  const box = element.getBoundingClientRect();
  return (
    event.clientX < box.left ||
    event.clientX > box.right ||
    event.clientY < box.top ||
    event.clientY > box.bottom
  );
}

export function DialogEnhancer({
  dialogId,
  dialog,
  closeHref,
}: {
  dialogId: string;
  dialog: string;
  closeHref: string;
}) {
  const router = useRouter();
  useEffect(() => {
    const element = document.getElementById(dialogId);
    if (!(element instanceof HTMLDialogElement)) return;
    if (!element.matches(':modal')) {
      // showModal() refuses a dialog that is already open (non-modally); a field someone clicked
      // into before the page hydrated keeps the focus.
      const active = document.activeElement;
      const typing = active instanceof HTMLElement && element.contains(active) ? active : null;
      element.close();
      element.showModal();
      typing?.focus({ preventScroll: true });
    }
    const root = document.documentElement;
    const before = { overflow: root.style.overflow, gutter: root.style.scrollbarGutter };
    root.style.scrollbarGutter = 'stable';
    root.style.overflow = 'hidden';
    const close = () => router.replace(closeHref, { scroll: false });
    const onCancel = (event: Event) => {
      event.preventDefault();
      close();
    };
    // The browser may close it itself (a first Escape on a page opened by its URL cannot be
    // cancelled): the URL still names it, so go where its Close link goes.
    const onClose = () => {
      if (!element.open && element.isConnected) close();
    };
    // A click that both starts and ends on the backdrop closes it; a text selection dragged out of
    // a field does not.
    let downOutside = false;
    const onPointerDown = (event: PointerEvent) => {
      downOutside = outside(element, event);
    };
    const onClick = (event: MouseEvent) => {
      if (downOutside && outside(element, event)) close();
      downOutside = false;
    };
    element.addEventListener('cancel', onCancel);
    element.addEventListener('close', onClose);
    element.addEventListener('pointerdown', onPointerDown);
    element.addEventListener('click', onClick);
    return () => {
      element.removeEventListener('cancel', onCancel);
      element.removeEventListener('close', onClose);
      element.removeEventListener('pointerdown', onPointerDown);
      element.removeEventListener('click', onClick);
      root.style.overflow = before.overflow;
      root.style.scrollbarGutter = before.gutter;
      // Only once the dialog has left the page (closed, or the form's outcome replaced it), not
      // when its URL changes while it stays: then focus goes back to its link.
      if (element.isConnected) return;
      const trigger = document.querySelector<HTMLElement>(
        `[data-dialog-trigger="${CSS.escape(dialog)}"]`,
      );
      trigger?.focus({ preventScroll: true });
    };
  }, [dialogId, dialog, closeHref, router]);
  return null;
}
