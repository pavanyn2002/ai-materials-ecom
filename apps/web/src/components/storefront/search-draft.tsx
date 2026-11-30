'use client';
// Search filters drafted from a sentence (docs/design/grounded-assistance.md §3.4, A7; plan
// TD-20): a POST form whose answer is shown once, here: the drafted filters in words, labelled
// as AI, with the link that applies them; or in words why there is none. Nothing is applied until
// the shopper follows the link, and the page it opens shows the filters Search actually applied.
import Link from 'next/link';
import { useActionState } from 'react';
import { draftSearchFilters } from '../../app/actions/search-draft';
import { messagesIn } from '../../i18n/catalogue';
import { useLocale, useT } from '../../i18n/client';
import { discoverSearchDraft } from '../../i18n/messages/discover-search-draft';
import { uiAiNote } from '../../i18n/messages/ui';
import { localeHref } from '../../i18n/routing';
import {
  draftChips,
  draftHref,
  draftReasonKey,
  MAX_SENTENCE,
  type SearchDraftState,
} from '../../lib/storefront/search-draft';
import { CONTROL, cta } from '../ds/styles';

export function SearchDraft() {
  const t = useT(discoverSearchDraft);
  const locale = useLocale();
  const [state, ask, pending] = useActionState<SearchDraftState, FormData>(
    draftSearchFilters,
    undefined,
  );
  return (
    <section data-ds className="flex w-full max-w-2xl min-w-0 flex-col gap-3">
      <form action={ask} className="flex min-w-0 flex-col gap-1.5">
        <label className="text-sm font-semibold text-ink" htmlFor="search-draft-sentence">
          {t('title')}
        </label>
        <span className="flex min-w-0 flex-wrap gap-2">
          <input
            id="search-draft-sentence"
            name="sentence"
            className={`${CONTROL} min-h-12 min-w-0 flex-1`}
            maxLength={MAX_SENTENCE}
            placeholder={t('placeholder')}
            aria-describedby="search-draft-hint"
            autoComplete="off"
          />
          <button type="submit" className={cta('outline', 'md')} disabled={pending}>
            {pending ? t('asking') : t('ask')}
          </button>
        </span>
        <small id="search-draft-hint" className="text-xs text-ink-muted">
          {t('label')}
        </small>
      </form>
      {state === undefined ? null : state.draft === null ? (
        <p className="text-sm text-ink-muted" role="status">
          {t(draftReasonKey(state.reason))}
        </p>
      ) : (
        <div
          className="flex flex-col gap-3 rounded-xl border-l-4 border-highlight bg-highlight-soft p-4"
          role="status"
        >
          <p className="text-base font-semibold text-ink">{t('draftTitle')}</p>
          <p className="flex items-start gap-2 text-xs text-highlight-ink">
            <span aria-hidden="true">✦</span>
            <span>
              <strong>{messagesIn(locale, uiAiNote).label}</strong> {t('check')}
            </span>
          </p>
          <ul className="flex flex-wrap gap-2 text-sm text-ink">
            {draftChips(state.draft, locale).map((chip) => (
              <li key={chip} data-slot="draft-chip" className="rounded-full border px-3 py-1">
                {chip}
              </li>
            ))}
          </ul>
          {state.draft.dropped > 0 ? (
            <p className="text-xs text-ink-muted">{t('dropped', { n: state.draft.dropped })}</p>
          ) : null}
          <Link
            href={localeHref(locale, draftHref(state.draft))}
            className={`${cta('brand', 'md')} self-start`}
          >
            {t('apply')}
          </Link>
        </div>
      )}
    </section>
  );
}
