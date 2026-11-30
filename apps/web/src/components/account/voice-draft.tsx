'use client';
// A voice order draft on the page (docs/design/voice-support.md §2, V3 to V7; plan TD-25):
// the words as heard or typed, for the person to correct; the drafted lines, labelled as AI's,
// each with what must be checked and the products its words match; and, per line, the person's
// own "Add to cart". Nothing enters the cart until they press it for that line, and core-api
// refuses a line whose second checks were not ticked. Reloading the page drafts nothing.
import Link from 'next/link';
import { useActionState, useState } from 'react';
import { draftVoiceOrder, voiceLineAction } from '../../app/actions/voice';
import { type Locale, messagesIn, translator } from '../../i18n/catalogue';
import { useLocale, useT } from '../../i18n/client';
import { tradeVoice } from '../../i18n/messages/trade-voice';
import { uiAiNote } from '../../i18n/messages/ui';
import { localeHref } from '../../i18n/routing';
import { rupees } from '../../lib/account/format';
import {
  CHECK_KEYS,
  draftReasonKey,
  FLAG_KEYS,
  INTENT_LINKS,
  lineErrorKey,
  lineStateOf,
  MAX_QUANTITY,
  MAX_WORDS,
  MIN_TEXT,
  needsTick,
  type DraftState,
  type LineState,
  type VoiceLine,
  type VoiceSource,
} from '../../lib/account/voice';
import { CONTROL, cta, FIELD } from '../ds/styles';
import { VoiceRecorder } from './voice-recorder';

/** What a line is marked with: no quantity heard, a figure easy to mishear, no product found. */
function LineFlags({ line, heard }: { line: VoiceLine; heard: VoiceLine }) {
  const t = useT(tradeVoice);
  const said = line.flags.flatMap((flag) => {
    if (flag === 'quantity_sounds_alike') {
      // Said of the figure that was heard, while the person has left it as heard.
      return heard.quantity !== null &&
        heard.soundsLike !== null &&
        line.quantity === heard.quantity
        ? [t('flagSoundsAlike', { heard: heard.quantity, other: heard.soundsLike })]
        : [];
    }
    const key = FLAG_KEYS[flag];
    return key ? [t(key)] : [];
  });
  if (said.length === 0) return null;
  return (
    <ul data-slot="voice-flags" className="flex flex-col gap-1 text-sm text-highlight-ink">
      {said.map((words) => (
        <li key={words}>{words}</li>
      ))}
    </ul>
  );
}

/** The products the line's words match, for the person to choose one. */
function Candidates({ line, chosen }: { line: VoiceLine; chosen: string | null }) {
  const t = useT(tradeVoice);
  if (line.candidates.length === 0) return null;
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="text-sm font-semibold text-ink">{t('candidatesLegend')}</legend>
      {line.candidates.map((c) => (
        <label key={c.variantId} className="flex min-w-0 items-start gap-2 text-sm text-ink">
          <input
            className="mt-0.5 size-4 shrink-0 accent-brand"
            type="radio"
            name="variantId"
            value={c.variantId}
            defaultChecked={chosen === c.variantId}
          />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="[overflow-wrap:anywhere]">
              {c.title} · {c.brand}
            </span>
            <span className="text-xs text-ink-muted">
              {c.offer
                ? t('candidatePrice', { price: rupees(c.offer.pricePaise), unit: c.offer.unit })
                : t('candidateNoOffer')}
            </span>
            {c.unitDiffers && c.offer && line.unit ? (
              <span className="text-xs text-highlight-ink">
                {t('candidateUnitDiffers', { unit: c.offer.unit, heard: line.unit })}
              </span>
            ) : null}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** What came of the person's last press on this line. */
function LineOutcome({ state, locale }: { state: LineState; locale: Locale }) {
  const t = useT(tradeVoice);
  if (state.confirmed) {
    return (
      <p className="text-sm text-ink" role="status" data-slot="voice-added">
        {t('added', { quantity: state.confirmed.quantity })}{' '}
        <Link href={localeHref(locale, '/cart')} className="underline">
          {t('seeCart')}
        </Link>
      </p>
    );
  }
  if (!state.problem) return null;
  const checks = state.problem.checks.flatMap((check) => {
    const key = CHECK_KEYS[check];
    return key ? [t(key)] : [];
  });
  return (
    <p className="text-sm text-ink" role="alert" data-slot="voice-problem">
      {t(lineErrorKey(state.problem.code))}
      {checks.length > 0 ? ` ${t('checksIntro', { what: checks.join(', ') })}` : null}
    </p>
  );
}

/** One drafted line: its words and quantity to correct, its product to choose, and adding it. */
function VoiceLineForm({
  line,
  callId,
  source,
}: {
  /** The line as first drafted: what was heard stays with it while the person edits. */
  line: VoiceLine;
  callId: string;
  source: VoiceSource;
}) {
  const t = useT(tradeVoice);
  const locale = useLocale();
  const [state, act, pending] = useActionState<LineState, FormData>(
    voiceLineAction,
    lineStateOf(line),
  );
  const now = state.line;
  return (
    <form action={act} className="flex min-w-0 flex-col gap-3 rounded-xl border p-4">
      <h3 className="text-base font-semibold text-ink">{t('lineTitle', { n: line.lineNo })}</h3>
      <input type="hidden" name="callId" value={callId} />
      <input type="hidden" name="source" value={source} />
      <input type="hidden" name="heardQuantity" value={line.quantity ?? ''} />
      <input type="hidden" name="heardUnit" value={line.unit ?? ''} />
      <input
        type="hidden"
        name="unclear"
        value={line.flags.includes('quantity_unclear') ? '1' : ''}
      />
      <label className={FIELD}>
        <span>{t('wordsLabel')}</span>
        <input
          className={CONTROL}
          name="words"
          defaultValue={now.words}
          required
          minLength={MIN_TEXT}
          maxLength={MAX_WORDS}
          autoComplete="off"
        />
      </label>
      <label className={FIELD}>
        <span>{t('quantityLabel')}</span>
        <input
          className={CONTROL}
          name="quantity"
          type="number"
          inputMode="numeric"
          min={1}
          max={MAX_QUANTITY}
          step={1}
          defaultValue={now.quantity ?? ''}
        />
        {line.unit ? (
          <small className="text-xs text-ink-muted">{t('unitHeard', { unit: line.unit })}</small>
        ) : null}
      </label>
      <LineFlags line={now} heard={line} />
      <Candidates line={now} chosen={state.chosen} />
      {needsTick(now, state.problem?.checks ?? []) ? (
        <label className="flex min-w-0 items-start gap-2 text-sm text-ink">
          <input
            className="mt-0.5 size-4 shrink-0 accent-brand"
            type="checkbox"
            name="checked"
            defaultChecked={state.ticked}
          />
          <span>{t('checkedLabel')}</span>
        </label>
      ) : null}
      <LineOutcome state={state} locale={locale} />
      <small className="text-xs text-ink-muted">{t('setsLine')}</small>
      <span className="flex min-w-0 flex-wrap gap-2">
        <button
          type="submit"
          name="act"
          value="match"
          className={cta('outline', 'md')}
          disabled={pending}
        >
          {t('match')}
        </button>
        <button
          type="submit"
          name="act"
          value="confirm"
          className={cta('brand', 'md')}
          disabled={pending || now.candidates.length === 0}
        >
          {pending ? t('confirming') : t('confirm')}
        </button>
      </span>
    </form>
  );
}

/** The draft as it came back: the lines, labelled as AI's, or in words why there is none. */
export function VoiceDraftView({
  state,
  source,
  locale,
}: {
  state: DraftState;
  source: VoiceSource;
  locale: Locale;
}) {
  if (state === undefined) return null;
  const t = translator(locale, tradeVoice);
  if (state.draft === null) {
    return (
      <p className="text-sm text-ink-muted" role="status">
        {t(draftReasonKey(state.reason))}
      </p>
    );
  }
  const { draft, callId } = state;
  const links = draft.intents.flatMap((intent) => {
    const link = INTENT_LINKS[intent];
    return link ? [link] : [];
  });
  return (
    <section data-ds className="flex min-w-0 flex-col gap-4" aria-labelledby="voice-draft-title">
      <h2 id="voice-draft-title" className="text-base font-semibold text-ink">
        {t('draftTitle')}
      </h2>
      <p className="flex items-start gap-2 text-xs text-highlight-ink">
        <span aria-hidden="true">✦</span>
        <span>
          <strong>{messagesIn(locale, uiAiNote).label}</strong> {t('draftCheck')}
        </span>
      </p>
      {draft.dropped > 0 ? (
        <p className="text-xs text-ink-muted">{t('dropped', { n: draft.dropped })}</p>
      ) : null}
      <ol className="flex min-w-0 flex-col gap-4">
        {draft.lines.map((line) => (
          <li key={`${callId}:${line.lineNo}`}>
            <VoiceLineForm line={line} callId={callId} source={source} />
          </li>
        ))}
      </ol>
      {links.length > 0 ? (
        <div data-slot="voice-intents" className="flex min-w-0 flex-col gap-1 text-sm text-ink">
          <p className="font-semibold">{t('intentsTitle')}</p>
          <ul className="flex flex-col gap-1">
            {links.map((link) => (
              <li key={link.href}>
                <Link href={localeHref(locale, link.href)} className="underline">
                  {t(link.key)}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

/** Saying or typing an order: the recorder, the words to correct, and the draft they make. */
export function VoiceDraft({
  audio,
  maxChars,
}: {
  audio: { enabled: boolean; maxKb: number };
  maxChars: number;
}) {
  const t = useT(tradeVoice);
  const locale = useLocale();
  const [text, setText] = useState('');
  const [source, setSource] = useState<VoiceSource>('typed');
  const [state, ask, pending] = useActionState<DraftState, FormData>(draftVoiceOrder, undefined);
  return (
    <div className="flex min-w-0 flex-col gap-5">
      {audio.enabled ? (
        <VoiceRecorder
          maxKb={audio.maxKb}
          next="/account/voice"
          onHeard={(heard) => {
            setText(heard.slice(0, maxChars));
            setSource('audio');
          }}
        />
      ) : null}
      <form action={ask} className="flex min-w-0 flex-col gap-3">
        <label className={FIELD}>
          <span>{t('transcriptLabel')}</span>
          <textarea
            className={CONTROL}
            name="text"
            rows={3}
            required
            minLength={MIN_TEXT}
            maxLength={maxChars}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={t('transcriptPlaceholder')}
          />
          <small className="text-xs text-ink-muted">{t('transcriptHint')}</small>
        </label>
        <input type="hidden" name="source" value={source} />
        <button type="submit" className={`${cta('brand', 'md')} self-start`} disabled={pending}>
          {pending ? t('drafting') : t('draft')}
        </button>
      </form>
      <VoiceDraftView state={state} source={source} locale={locale} />
    </div>
  );
}
