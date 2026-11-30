'use client';
// Add to compare (docs/design/storefront.md SF5): the tray lives in this browser. Without scripts
// the button is a link to a comparison of this one variant; with them it adds to the tray, refusing
// a fifth or another category in words (never silently). In the site's look (TF-UI-40): its own
// `data-ds` root, an outline button beside a link to the tray.
import { cn, TEXT_LINK } from '@brand/site-ui';
import Link from 'next/link';
import { useState, useSyncExternalStore } from 'react';
import { useLocale, useT } from '../../i18n/client';
import { shopCompare } from '../../i18n/messages/shop-compare';
import {
  addRefusal,
  addToCompare,
  COMPARE_EVENT,
  COMPARE_KEY,
  compareHref,
  decodeState,
  encodeState,
  removeFromCompare,
  startWith,
  type AddResult,
  type CompareItem,
} from '../../lib/storefront/compare';
import { cta } from '../ds/styles';

function read(): string | null {
  try {
    return window.localStorage.getItem(COMPARE_KEY);
  } catch {
    return null;
  }
}

function write(value: string): void {
  try {
    window.localStorage.setItem(COMPARE_KEY, value);
    window.dispatchEvent(new Event(COMPARE_EVENT));
  } catch {
    // Private windows may refuse storage: the comparison still works from its URL.
  }
}

const subscribe = (notify: () => void) => {
  window.addEventListener('storage', notify);
  window.addEventListener(COMPARE_EVENT, notify);
  return () => {
    window.removeEventListener('storage', notify);
    window.removeEventListener(COMPARE_EVENT, notify);
  };
};

/** The tray as stored: the raw text is the snapshot, so it is stable until it changes. */
export function useCompareTray() {
  const raw = useSyncExternalStore(subscribe, read, () => null);
  return decodeState(raw);
}

export function CompareButton({ item, category }: { item: CompareItem; category: string }) {
  const t = useT(shopCompare);
  const locale = useLocale();
  const tray = useCompareTray();
  const [refusal, setRefusal] = useState<Exclude<AddResult, { ok: true }>['reason'] | null>(null);
  const inTray = tray.items.some((i) => i.slug === item.slug && i.sku === item.sku);

  const add = (event: React.MouseEvent) => {
    event.preventDefault();
    const result = addToCompare(tray, item, category);
    if (result.ok) {
      write(encodeState(result.state));
      setRefusal(null);
    } else {
      setRefusal(result.reason);
    }
  };

  return (
    <div data-ds className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
      {inTray ? (
        <button
          type="button"
          className={cta('outline', 'md')}
          onClick={() => write(encodeState(removeFromCompare(tray, item)))}
        >
          {t('removeFromCompare')}
        </button>
      ) : (
        <a href={compareHref([item])} className={cta('outline', 'md')} onClick={add}>
          {t('addToCompare')}
        </a>
      )}
      {tray.items.length > 0 ? (
        <Link
          href={compareHref(tray.items)}
          className={cn(TEXT_LINK, 'inline-flex min-h-10 items-center text-sm')}
        >
          {t('tray', { n: tray.items.length })}
        </Link>
      ) : null}
      {refusal ? (
        <p className="w-full text-sm text-ink-muted" role="status">
          {addRefusal(refusal, locale)}{' '}
          {refusal === 'other_category' ? (
            <button
              type="button"
              className={cn(TEXT_LINK, 'cursor-pointer text-sm')}
              onClick={() => {
                write(encodeState(startWith(item, category)));
                setRefusal(null);
              }}
            >
              {t('startNew')}
            </button>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
