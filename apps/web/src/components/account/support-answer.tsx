// An answer about a person's own orders (docs/design/voice-support.md §3, V9 to V11; plan
// TD-25): labelled as AI's, each point with the orders it rests on, when each last changed and a
// link to it; an order that may be out of date is marked so; or, when there is no answer, why.
// Beside it, always, the orders that were read and the way to a person at Support. Asking is a
// POST from `SupportAsk`; this only lays out what came back. Bundled for the browser too, so it
// takes the language as a prop.
import Link from 'next/link';
import { type Locale, messagesIn, translator, type Translator } from '../../i18n/catalogue';
import { tradeVoice } from '../../i18n/messages/trade-voice';
import { uiAiNote } from '../../i18n/messages/ui';
import { localeHref } from '../../i18n/routing';
import { moment } from '../../lib/account/format';
import {
  answerReasonKey,
  citeHref,
  handoffHref,
  recordHref,
  statusKey,
  type AnswerCite,
  type AnswerRecord,
  type AnswerState,
} from '../../lib/account/voice';
import { cta } from '../ds/styles';

type T = Translator<Extract<keyof (typeof tradeVoice)['en'], string>>;

/** A citation as the reader names it: the order and when it last changed. */
function citeLabel(cite: AnswerCite, t: T): string {
  if (cite.source.kind === 'assumption') return t('citeAssumption');
  const when = cite.source.at ? moment(cite.source.at) : '';
  return cite.source.kind === 'payment'
    ? t('citePayment', { label: cite.source.label, when })
    : t('citeAt', { label: cite.source.label, when });
}

function Cite({
  cite,
  records,
  locale,
  t,
}: {
  cite: AnswerCite;
  records: readonly AnswerRecord[];
  locale: Locale;
  t: T;
}) {
  const href = citeHref(cite, records);
  const label = citeLabel(cite, t);
  return (
    <li data-slot="answer-cite" className="flex min-w-0 flex-col gap-0.5">
      <span>
        {t('citeSource')}{' '}
        {href ? (
          <Link href={localeHref(locale, href)} className="underline">
            {label}
          </Link>
        ) : (
          label
        )}
        {cite.stale ? (
          <strong data-slot="answer-stale" className="ms-2 text-highlight-ink">
            {t('stale')}
          </strong>
        ) : null}
      </span>
      {/* The record's own statement, so the point can be checked against it. */}
      <span>{cite.text}</span>
    </li>
  );
}

export function SupportAnswerView({ state, locale }: { state: AnswerState; locale: Locale }) {
  if (state === undefined) return null;
  const t = translator(locale, tradeVoice);
  return (
    <div className="flex min-w-0 flex-col gap-5">
      {state.points ? (
        <section
          data-ds
          className="flex flex-col gap-3 rounded-xl border-l-4 border-highlight bg-highlight-soft p-4"
          aria-labelledby="support-answer-title"
        >
          <h2 id="support-answer-title" className="text-base font-semibold text-ink">
            {t('answerTitle')}
          </h2>
          <p className="flex items-start gap-2 text-xs text-highlight-ink">
            <span aria-hidden="true">✦</span>
            <span>
              <strong>{messagesIn(locale, uiAiNote).label}</strong> {t('answerCheck')}
            </span>
          </p>
          <ul className="flex flex-col gap-3 text-sm text-ink">
            {state.points.map((point, at) => (
              <li
                key={`${at}:${point.text}`}
                data-slot="answer-point"
                className="flex flex-col gap-1"
              >
                <span>{point.text}</span>
                <ul className="flex flex-col gap-1 text-xs text-ink-muted">
                  {point.cites.map((cite) => (
                    <Cite
                      key={cite.key}
                      cite={cite}
                      records={state.records}
                      locale={locale}
                      t={t}
                    />
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <p className="text-sm text-ink" role="status" data-slot="answer-none">
          {t(answerReasonKey(state.reason ?? ''))}
        </p>
      )}
      {state.records.length > 0 ? (
        <section className="flex min-w-0 flex-col gap-2" aria-labelledby="support-records-title">
          <h2 id="support-records-title" className="text-base font-semibold text-ink">
            {t('recordsTitle')}
          </h2>
          {state.asOf ? (
            <p className="text-xs text-ink-muted">
              {t('recordsAsOf', { when: moment(state.asOf) })}
            </p>
          ) : null}
          <ul className="flex flex-col gap-2 text-sm text-ink">
            {state.records.map((record) => (
              <li key={record.id} data-slot="answer-record" className="flex min-w-0 flex-col">
                <Link href={localeHref(locale, recordHref(record))} className="underline">
                  {record.label}
                </Link>
                <span className="text-xs text-ink-muted">
                  {t('recordLine', {
                    status: t(statusKey(record.status)),
                    when: moment(record.at),
                  })}
                </span>
                {record.stale ? (
                  <span className="text-xs text-highlight-ink">{t('recordStale')}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section className="flex min-w-0 flex-col gap-2" aria-labelledby="support-handoff-title">
        <h2 id="support-handoff-title" className="text-base font-semibold text-ink">
          {t('handoffTitle')}
        </h2>
        <p className="text-sm text-ink-muted">{t('handoffText')}</p>
        <Link
          href={localeHref(locale, handoffHref(state))}
          className={`${cta('outline', 'md')} self-start`}
        >
          {t('handoff')}
        </Link>
      </section>
    </div>
  );
}
