'use client';
// "See it in a room" (docs/design/room-visualiser.md V7): the only part of the visualiser a product
// page or board ships up front. The visualiser's own code is imported on the first click, and the
// photos and textures load only then, so the page's LCP is unchanged. Closing it brings focus back
// to the button. Shown only when there is something to lay, and a room to lay it in: a preset one,
// a saved photo of the customer's own, or (signed in) one they may take now. In the site's look
// (TF-UI-40): its own `data-ds` root; `data-slot="visualiser-launch"` is its stable hook.
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useT } from '../../i18n/client';
import { discoverVisualiser } from '../../i18n/messages/discover-visualiser';
import { layable } from '../../lib/visualiser/scene';
import { cta } from '../ds/styles';
import type { VisualiserProps } from './visualiser';

const Visualiser = lazy(() => import('./visualiser').then((m) => ({ default: m.Visualiser })));

export function VisualiserLauncher(props: VisualiserProps) {
  const t = useT(discoverVisualiser);
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const products = layable(props.products);

  // Back from the visualiser: focus returns to the button that opened it.
  useEffect(() => {
    if (!open && opened) button.current?.focus();
  }, [open, opened]);

  const rooms = props.scenes.length + (props.ownRooms?.length ?? 0) + (props.boards ? 1 : 0);
  if (rooms === 0 || products.length === 0) return null;
  return (
    <div data-ds data-slot="visualiser-launch" id="visualiser" className="min-w-0 scroll-mt-24">
      {open ? (
        <Suspense
          fallback={
            <p className="text-sm text-ink-muted" role="status">
              {t('opening')}
            </p>
          }
        >
          <Visualiser {...props} products={products} onClose={() => setOpen(false)} />
        </Suspense>
      ) : (
        <button
          ref={button}
          type="button"
          className={cta('outline', 'md')}
          onClick={() => {
            setOpen(true);
            setOpened(true);
          }}
        >
          {t('title')}
        </button>
      )}
    </div>
  );
}
