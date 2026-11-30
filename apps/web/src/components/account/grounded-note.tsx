// An AI note beside the records it was written from (docs/design/grounded-assistance.md A2, A7,
// A9; plan TD-20): labelled as AI's, each point with the records it rests on; or, when there
// is none, why, so the reader goes on with the records. Asking is a POST from `NotePanel`; this
// only lays out what came back. Bundled for the browser too, so it takes the language as a prop.
import { type Locale, messagesIn, translator } from '../../i18n/catalogue';
import { tradeAssist } from '../../i18n/messages/trade-assist';
import { uiAiNote } from '../../i18n/messages/ui';
import { noteReasonKey, type NoteState } from '../../lib/account/assist';

export function GroundedNote({
  note,
  locale,
  variant,
}: {
  note: NoteState;
  locale: Locale;
  variant: 'substitutes' | 'comparison';
}) {
  if (note === undefined) return null;
  const t = translator(locale, tradeAssist);
  const reason = noteReasonKey(note);
  if (reason || note === 'unavailable' || note.draft === null) {
    return (
      <p className="text-sm text-ink-muted" role="status">
        {t(reason ?? 'reasonFailed')}
      </p>
    );
  }
  return (
    <section
      data-ds
      className="flex flex-col gap-3 rounded-xl border-l-4 border-highlight bg-highlight-soft p-4"
      aria-labelledby="ai-note-title"
    >
      <h3 id="ai-note-title" className="text-base font-semibold text-ink">
        {t(variant === 'comparison' ? 'compareNoteTitle' : 'noteTitle')}
      </h3>
      <p className="flex items-start gap-2 text-xs text-highlight-ink">
        <span aria-hidden="true">✦</span>
        <span>
          <strong>{messagesIn(locale, uiAiNote).label}</strong>{' '}
          {t(variant === 'comparison' ? 'compareCheck' : 'noteCheck')}
        </span>
      </p>
      <ul className="flex flex-col gap-3 text-sm text-ink">
        {note.draft.points.map((point, i) => (
          <li key={`${i}:${point.text}`} data-slot="ai-point" className="flex flex-col gap-1">
            <span>{point.text}</span>
            <span className="text-xs text-ink-muted">
              {t('noteSources')}{' '}
              {point.cites
                .map((c) =>
                  c.source.kind === 'assumption' ? t('sourceAssumption') : c.source.label,
                )
                .filter((label, at, all) => all.indexOf(label) === at)
                .join(' · ')}
            </span>
            {/* The records' own statements, so the point can be checked against them. */}
            <ul data-slot="ai-facts" className="flex flex-col gap-0.5 text-xs text-ink-muted">
              {point.cites.map((c) => (
                <li key={c.key}>{c.text}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
