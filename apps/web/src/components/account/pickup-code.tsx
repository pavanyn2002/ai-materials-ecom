'use client';
// A new code for a store pickup (docs/design/trade-extras.md E4): the earlier code stops working,
// and the new one is shown this once, as the form's state, never in a URL. Without scripts the
// form still posts and the page comes back with it. The code lands in a live region mounted from
// the start, so screen readers announce it, and focus moves to it. In the site's look (TF-UI-40);
// `data-slot="pickup-code"` and `data-slot="pickup-code-digits"` are its stable hooks.
import { cn } from '@brand/site-ui';
import { useActionState, useEffect, useRef } from 'react';
import { askPickupCode } from '../../app/account/(signed-in)/orders/actions';
import { useT } from '../../i18n/client';
import { ordersPickupCode } from '../../i18n/messages/orders-pickup-code';
import type { PickupCodeState } from '../../lib/account/trade-extras';
import { cta, FIELD_ERROR, HINT } from '../ds/styles';

const IDLE: PickupCodeState = { status: 'idle' };

export function PickupCode({
  checkoutId,
  orderId,
  issuesLeft,
  initial = IDLE,
}: {
  checkoutId: string;
  orderId: string;
  issuesLeft: number;
  initial?: PickupCodeState;
}) {
  const t = useT(ordersPickupCode);
  const [state, action, pending] = useActionState(askPickupCode, initial);
  const codeRef = useRef<HTMLDivElement>(null);
  const issued = state.status === 'issued' ? state : null;
  useEffect(() => {
    if (issued) codeRef.current?.focus();
  }, [issued]);
  return (
    <>
      <div aria-live="polite">
        {issued ? (
          <div
            data-slot="pickup-code"
            tabIndex={-1}
            ref={codeRef}
            data-ds
            className="flex flex-col gap-1 rounded-xl border border-brand bg-brand-soft p-4 text-sm text-ink outline-none focus-visible:ring-3 focus-visible:ring-focus-ring"
          >
            <p>{t('newCode')}</p>
            <p
              data-slot="pickup-code-digits"
              className="font-mono text-3xl font-bold tracking-widest text-brand-ink tabular-nums"
            >
              {issued.code}
            </p>
            <p className={HINT}>
              {issued.issuesLeft === 0
                ? t('shownOnceLast')
                : t('shownOnceMore', { n: issued.issuesLeft })}
            </p>
          </div>
        ) : null}
      </div>
      {issued ? null : (
        <form action={action} data-ds className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="checkoutId" value={checkoutId} />
          <input type="hidden" name="orderId" value={orderId} />
          {state.status === 'error' ? (
            <p className={cn(FIELD_ERROR, 'w-full')} role="alert">
              {state.message}
            </p>
          ) : null}
          <button type="submit" className={cta('outline', 'md')} disabled={pending}>
            {pending ? t('making') : t('getNew')}
          </button>
          <span className={HINT}>{t('codesLeft', { n: issuesLeft })}</span>
        </form>
      )}
    </>
  );
}
