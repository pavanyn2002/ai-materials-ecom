'use client';
// Asking about one's own orders (docs/design/voice-support.md §3; plan TD-25): a question
// typed or said, sent as a POST whose answer is shown once, here, as the form's state. Reloading
// the page asks nothing; asking again is a new call against the day's quota. The answer, the
// orders read and the way to a person are `SupportAnswerView`'s.
import { useActionState, useState } from 'react';
import { askSupport } from '../../app/actions/voice';
import { useLocale, useT } from '../../i18n/client';
import { tradeVoice } from '../../i18n/messages/trade-voice';
import { MIN_TEXT, type AnswerState } from '../../lib/account/voice';
import { CONTROL, cta, FIELD } from '../ds/styles';
import { SupportAnswerView } from './support-answer';
import { VoiceRecorder } from './voice-recorder';

export function SupportAsk({
  audio,
  maxChars,
}: {
  audio: { enabled: boolean; maxKb: number };
  maxChars: number;
}) {
  const t = useT(tradeVoice);
  const locale = useLocale();
  const [question, setQuestion] = useState('');
  const [state, ask, pending] = useActionState<AnswerState, FormData>(askSupport, undefined);
  return (
    <div className="flex min-w-0 flex-col gap-5">
      {audio.enabled ? (
        <VoiceRecorder
          maxKb={audio.maxKb}
          next="/account/support/ask"
          onHeard={(heard) => setQuestion(heard.slice(0, maxChars))}
        />
      ) : null}
      <form action={ask} className="flex min-w-0 flex-col gap-3">
        <label className={FIELD}>
          <span>{t('questionLabel')}</span>
          <textarea
            className={CONTROL}
            name="question"
            rows={2}
            required
            minLength={MIN_TEXT}
            maxLength={maxChars}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder={t('questionPlaceholder')}
          />
          <small className="text-xs text-ink-muted">{t('questionHint')}</small>
        </label>
        <button type="submit" className={`${cta('brand', 'md')} self-start`} disabled={pending}>
          {pending ? t('asking') : t('ask')}
        </button>
      </form>
      <SupportAnswerView state={state} locale={locale} />
    </div>
  );
}
