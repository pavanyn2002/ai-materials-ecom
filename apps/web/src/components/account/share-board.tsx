'use client';
// Sharing a board with the client (docs/design/client-boards.md C3): their mobile number or email,
// then the link shown this once with a copy button, to send them yourself. The link is the form's
// state, never put in a URL; without scripts the form still posts and the page comes back with it.
// In the site's look (TF-UI-40): its own `data-ds` root, a sunken box inside the client panel.
import { useActionState } from 'react';
import { shareBoard } from '../../app/actions/client-boards';
import { day } from '../../lib/account/format';
import { LINK_DAYS, type ShareBoardState } from '../../lib/storefront/client-boards';
import { useT } from '../../i18n/client';
import { tradeBoards } from '../../i18n/messages/trade-boards';
import { CONTROL, cta, FIELD, FIELD_ERROR } from '../ds/styles';
import { CopyButton } from './copy-button';

/** The sharing box: sunken inside the client panel. */
// i18n-ignore: class names
const BOX = 'bg-surface-sunken flex min-w-0 flex-col gap-3 rounded-xl p-4';

const IDLE: ShareBoardState = { status: 'idle' };

export function ShareBoard({
  boardId,
  live,
  initial = IDLE,
}: {
  boardId: string;
  /** A link works now, which sharing again stops (C3). */
  live: boolean;
  initial?: ShareBoardState;
}) {
  const t = useT(tradeBoards);
  const [state, action, pending] = useActionState(shareBoard, initial);
  if (state.status === 'shared') {
    return (
      <section data-ds className={BOX} aria-labelledby="share-board-title">
        <h3 id="share-board-title" className="font-heading text-base font-semibold text-ink">
          {t('linkReady', { hint: state.hint })}
        </h3>
        <label className={FIELD}>
          <span>{t('linkLabel')}</span>
          <input readOnly value={state.link} spellCheck={false} className={CONTROL} />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <CopyButton text={state.link} label={t('copyLink')} />
        </div>
        <p className="text-sm text-ink-muted">
          {t('linkOnce', { date: day(state.expiresAt), hint: state.hint })}
        </p>
      </section>
    );
  }
  return (
    <form data-ds action={action} className={BOX}>
      <input type="hidden" name="boardId" value={boardId} />
      <p className="text-sm text-ink-muted">
        {live ? t('shareHintLive', { days: LINK_DAYS }) : t('shareHint', { days: LINK_DAYS })}
      </p>
      <label className={FIELD}>
        <span>{t('contactLabel')}</span>
        <input
          name="contact"
          required
          maxLength={254}
          autoComplete="off"
          spellCheck={false}
          className={CONTROL}
        />
      </label>
      {state.status === 'error' ? (
        <p className={FIELD_ERROR} role="alert">
          {state.message}
        </p>
      ) : null}
      <button type="submit" className={`${cta('outline', 'md')} self-start`} disabled={pending}>
        {pending ? t('making') : t('share')}
      </button>
    </form>
  );
}
