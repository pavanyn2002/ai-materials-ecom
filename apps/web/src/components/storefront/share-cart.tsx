'use client';
// Sharing the cart as a link (docs/design/shared-carts.md §1, §3): an optional note for whoever
// pays, then the link shown this once with a copy button. The link is the form's state, never put
// in a URL; without scripts the form still posts and the page comes back with the link. In
// the site's look (TF-UI-40).
import { cn, Disclosure } from '@brand/site-ui';
import Link from 'next/link';
import { useActionState } from 'react';
import { shareCart } from '../../app/actions/shared-carts';
import { useT } from '../../i18n/client';
import { shopSharedCart } from '../../i18n/messages/shop-shared-cart';
import { day } from '../../lib/account/format';
import { MAX_SHARE_NOTE, type ShareState } from '../../lib/storefront/shared-carts';
import { CopyButton } from '../account/copy-button';
import { CONTROL, cta, FIELD, FIELD_ERROR, HINT, TEXT_LINK } from '../ds/styles';

const IDLE: ShareState = { status: 'idle' };

/** `days`: `commerce.shared_carts.link_days` in force, from the page (R2-72). */
export function ShareCart({ initial = IDLE, days }: { initial?: ShareState; days: number }) {
  const t = useT(shopSharedCart);
  const [state, action, pending] = useActionState(shareCart, initial);
  if (state.status === 'shared') {
    return (
      <section
        data-ds
        aria-labelledby="share-cart-title"
        className="flex min-w-0 flex-col gap-3 rounded-xl border border-success-border bg-success-bg p-4"
      >
        <h3 id="share-cart-title" className="font-heading text-base font-semibold text-ink">
          {t('ready')}
        </h3>
        <label className={FIELD}>
          <span>{t('linkLabel')}</span>
          <input className={CONTROL} readOnly value={state.link} spellCheck={false} />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <CopyButton text={state.link} label={t('copy')} />
        </div>
        <p className={HINT}>
          {t.rich('shownOnce', {
            date: day(state.expiresAt),
            link: (chunks) => (
              <Link href="/account/shared-carts" className={TEXT_LINK}>
                {chunks}
              </Link>
            ),
          })}
        </p>
      </section>
    );
  }
  return (
    <Disclosure summary={t('shareThisCart')}>
      <form action={action} className="flex flex-col items-start gap-3">
        <p className={HINT}>{t('sendLink', { days })}</p>
        <label className={cn(FIELD, 'w-full')}>
          <span>{t('noteLabel')}</span>
          <textarea className={CONTROL} name="note" rows={3} maxLength={MAX_SHARE_NOTE} />
        </label>
        {state.status === 'error' ? (
          <p className={FIELD_ERROR} role="alert">
            {state.message}
          </p>
        ) : null}
        <button type="submit" className={cta('outline', 'md')} disabled={pending}>
          {pending ? t('making') : t('make')}
        </button>
      </form>
    </Disclosure>
  );
}
