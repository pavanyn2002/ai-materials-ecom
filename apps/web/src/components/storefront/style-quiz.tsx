'use client';
// The style quiz (docs/design/style-quiz.md §1): one room photo at a time, liked or passed with the
// two buttons, the arrow keys (← pass, → like) or a swipe, about two minutes for the deck. The
// progress and each photo are announced; once enough are answered the visitor may finish early. The
// answers post as one JSON field to the quiz's server action; when they are not saved, they stay.
// In the site's look (TF-UI-40): its own `data-ds` root; `data-slot="style-quiz-card"` is the
// photo's stable hook.
import {
  useActionState,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { Alert, cn } from '@brand/site-ui';
import { saveStyleQuiz } from '../../app/actions/style';
import { useLocale, useT } from '../../i18n/client';
import { discoverStyle } from '../../i18n/messages/discover-style';
import { QUIZ_MIN_ANSWERS, styleNotice, type QuizAnswer } from '../../lib/storefront/style';
import { cta } from '../ds/styles';
import { LINK_BUTTON } from './shop-ds';

/** How far a swipe must travel to count as an answer. */
const SWIPE_PX = 64;
/** A tap or swipe this soon after an answer is the same gesture again (a double-tap), not the next. */
const SETTLE_MS = 350;

export interface DeckImage {
  id: string;
  url: string;
  alt: string;
}

/** An answer's button: full width in its half, its settling shown as a dimmed state. */
// i18n-ignore: class names
const ANSWER = 'w-full aria-disabled:opacity-60';

/** The first photo not answered yet. */
const nextOf = (images: readonly DeckImage[], answers: readonly QuizAnswer[]) =>
  images.find((image) => !answers.some((a) => a.imageId === image.id));

export function StyleQuiz({ images }: { images: readonly DeckImage[] }) {
  const t = useT(discoverStyle);
  const locale = useLocale();
  const [answers, setAnswers] = useState<QuizAnswer[]>([]);
  const [settling, setSettling] = useState(false);
  const [state, save, pending] = useActionState(saveStyleQuiz, null);
  const swipe = useRef<{ pointerId: number; x: number } | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const region = useRef<HTMLElement>(null);
  const finish = useRef<HTMLButtonElement>(null);
  const total = images.length;
  const current = nextOf(images, answers);
  const done = !current;
  const enough = answers.length >= QUIZ_MIN_ANSWERS;
  const last = answers.at(-1);
  const error = state ? styleNotice(state.error, locale) : null;

  // The deck ended and its buttons went: the next step is finishing, so focus goes there.
  useEffect(() => {
    if (done) finish.current?.focus();
  }, [done]);
  useEffect(() => () => clearTimeout(settle.current), []);

  // Taken from the list as it is, so two quick presses never answer one photo twice.
  const answer = (liked: boolean) =>
    setAnswers((all) => {
      const image = nextOf(images, all);
      return image ? [...all, { imageId: image.id, liked }] : all;
    });

  /** A tap or swipe: ignored while the last answer settles, so a double-tap skips no photo. */
  const tapped = (liked: boolean) => {
    if (settling) return;
    answer(liked);
    setSettling(true);
    clearTimeout(settle.current);
    settle.current = setTimeout(() => setSettling(false), SETTLE_MS);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    // A key held down repeats; only the press answers.
    if (!event.repeat && current) answer(event.key === 'ArrowRight');
  };
  const onPointerDown = (event: PointerEvent) => {
    if (swipe.current) return;
    swipe.current = { pointerId: event.pointerId, x: event.clientX };
  };
  const onPointerUp = (event: PointerEvent) => {
    const from = swipe.current;
    if (!from || from.pointerId !== event.pointerId) return;
    swipe.current = null;
    if (Math.abs(event.clientX - from.x) < SWIPE_PX) return;
    tapped(event.clientX > from.x);
  };
  const onPointerCancel = (event: PointerEvent) => {
    if (swipe.current?.pointerId === event.pointerId) swipe.current = null;
  };
  const undo = () => {
    // The undo button goes with the last answer; keep focus in the quiz.
    if (answers.length === 1) region.current?.focus();
    setAnswers((all) => all.slice(0, -1));
  };

  return (
    <section
      ref={region}
      tabIndex={-1}
      data-ds
      className="flex w-full max-w-md min-w-0 flex-col gap-4 rounded-2xl outline-none focus-visible:ring-3 focus-visible:ring-focus-ring focus-visible:ring-offset-4"
      aria-labelledby="style-quiz-title"
      onKeyDown={onKeyDown}
    >
      <h2 id="style-quiz-title" className="sr-only">
        {t('quizTitle')}
      </h2>
      <div className="flex flex-col gap-2 text-sm">
        <label htmlFor="style-quiz-progress" className="font-semibold text-brand-ink">
          {current ? t('photoOf', { n: answers.length + 1, total }) : t('allPhotos', { total })}
        </label>
        <progress
          id="style-quiz-progress"
          max={total}
          value={answers.length}
          className="h-1.5 w-full accent-signal"
        />
      </div>
      <p className="sr-only" role="status" aria-live="polite">
        {last ? `${t(last.liked ? 'liked' : 'passed')} ` : ''}
        {current
          ? t('photoOfAlt', { n: answers.length + 1, total, alt: current.alt })
          : t('allAnswered')}
      </p>
      {current ? (
        <>
          <figure
            key={current.id}
            data-slot="style-quiz-card"
            className="aspect-4/5 touch-pan-y overflow-hidden rounded-2xl bg-surface-sunken shadow-raised select-none"
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
          >
            <img
              src={current.url}
              alt={current.alt}
              width={800}
              height={1000}
              draggable={false}
              className="size-full object-cover"
            />
          </figure>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              className={cn(cta('outline', 'lg'), ANSWER)}
              aria-keyshortcuts="ArrowLeft"
              aria-disabled={settling || undefined}
              onClick={() => tapped(false)}
            >
              {t('pass')} <span aria-hidden="true">←</span>
            </button>
            <button
              type="button"
              className={cn(cta('signal', 'lg'), ANSWER)}
              aria-keyshortcuts="ArrowRight"
              aria-disabled={settling || undefined}
              onClick={() => tapped(true)}
            >
              {t('like')} <span aria-hidden="true">→</span>
            </button>
          </div>
          <p className="text-sm text-ink-muted">{t('hint')}</p>
        </>
      ) : (
        <p className="text-base text-ink">
          {t('likedCount', { liked: answers.filter((a) => a.liked).length, total })}
        </p>
      )}
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <form action={save} className="flex flex-wrap items-center justify-between gap-3">
        <input type="hidden" name="answers" value={JSON.stringify(answers)} />
        {answers.length > 0 ? (
          <button type="button" className={LINK_BUTTON} onClick={undo}>
            {t('undo')}
          </button>
        ) : null}
        {enough ? (
          <button
            ref={finish}
            type="submit"
            className={cn(cta(current ? 'outline' : 'signal', 'lg'), 'aria-disabled:opacity-60')}
            aria-disabled={pending || undefined}
            onClick={(event) => {
              // One save at a time; aria-disabled keeps the button focusable.
              if (pending) event.preventDefault();
            }}
          >
            {pending ? t('saving') : current ? t('finishNow') : t('seeStyle')}
          </button>
        ) : null}
      </form>
    </section>
  );
}
