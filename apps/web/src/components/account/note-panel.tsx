'use client';
// Asking for an AI note (docs/design/grounded-assistance.md A6, A7; plan TD-20): a POST server
// action whose answer is shown once, here, as the form's state. Reloading the page asks nothing;
// asking again is a new call against the day's quota. When a note is shown, its call's id joins
// the approval forms named in `approvalForms`, so an approval made after it keeps the call (A9).
import { useActionState } from 'react';
import { useLocale, useT } from '../../i18n/client';
import { tradeAssist } from '../../i18n/messages/trade-assist';
import { noteCallId, type NoteState } from '../../lib/account/assist';
import { cta } from '../ds/styles';
import { GroundedNote } from './grounded-note';

export function NotePanel({
  action,
  fields,
  variant,
  approvalForms = [],
}: {
  action: (previous: NoteState, form: FormData) => Promise<NoteState>;
  fields: Readonly<Record<string, string>>;
  variant: 'substitutes' | 'comparison';
  approvalForms?: readonly string[];
}) {
  const t = useT(tradeAssist);
  const locale = useLocale();
  const [note, ask, pending] = useActionState<NoteState, FormData>(action, undefined);
  const callId = noteCallId(note);
  const label = pending
    ? t('noteAsking')
    : note === undefined
      ? t(variant === 'comparison' ? 'compareAsk' : 'noteAsk')
      : t('noteAskAgain');
  return (
    <div className="flex flex-col gap-3">
      <GroundedNote note={note} locale={locale} variant={variant} />
      <form action={ask}>
        {Object.entries(fields).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <button type="submit" className={cta('outline', 'md')} disabled={pending}>
          {label}
        </button>
      </form>
      {callId
        ? approvalForms.map((form) => (
            <input key={form} type="hidden" name="aiCallId" value={callId} form={form} />
          ))
        : null}
    </div>
  );
}
