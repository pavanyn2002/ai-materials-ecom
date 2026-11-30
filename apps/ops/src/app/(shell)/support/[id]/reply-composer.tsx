'use client';
// Writing a reply or note (support.md §4), with "Suggest a reply" (ai-assists-ops.md A2): the
// draft lands in the box, labelled, for the staff member to edit and send through the same form.
// A reply sent from a draft names the draft, so the timeline shows it began as one. The page keys
// this component by its entries, so a sent reply leaves an empty box behind. In the admin's
// look (TF-UI-30).
import { useEffect, useState, useTransition } from 'react';
import { CHECK, CHECK_BOX, FIELDSET, LEGEND, Muted, STEP_FORM } from '../../../../components/ds';
import { AiDraftNote, Button, TextArea } from '../../../../components/kit';
import type { AiPanelState } from '../../../../lib/ai';
import { addEntry } from './actions';
import { suggestReply } from './ai-actions';

export function ReplyComposer({
  ticketId,
  hasCustomer,
  draft,
  draftRefused = false,
}: {
  ticketId: string;
  hasCustomer: boolean;
  /** A macro's rendered reply, filled in before anything is typed. */
  draft?: string | undefined;
  /** The last send named a draft core-api refused (A2): send the text without it. */
  draftRefused?: boolean;
}) {
  const [body, setBody] = useState(draft ?? '');
  const [aiCallId, setAiCallId] = useState<string | null>(null);
  /** What was in the box before a draft replaced it, to put back. */
  const [before, setBefore] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [kind, setKind] = useState<'reply' | 'note'>(hasCustomer ? 'reply' : 'note');
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (draftRefused) {
      setAiCallId(null);
      setNotice('The draft could not be named on this reply; send your text as your own.');
    }
  }, [draftRefused]);

  const suggest = () =>
    startTransition(async () => {
      const state: AiPanelState<{ reply: string }> = await suggestReply(ticketId);
      if (state.status === 'draft') {
        setBefore(body.trim() ? body : null);
        setBody(state.draft.reply);
        setAiCallId(state.callId);
        setKind('reply');
        setNotice('A suggested reply is in the box.');
      } else if (state.status !== 'idle') {
        setNotice(state.message);
      }
    });

  const putBack = () => {
    setBody(before ?? '');
    setBefore(null);
    setAiCallId(null);
    setNotice('Your text is back.');
  };

  return (
    <form data-ds action={addEntry} className={STEP_FORM}>
      <input type="hidden" name="ticketId" value={ticketId} />
      {aiCallId && kind === 'reply' && <input type="hidden" name="aiCallId" value={aiCallId} />}
      {hasCustomer && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="secondary" loading={pending} onClick={suggest}>
            Suggest a reply
          </Button>
          {before !== null && aiCallId && (
            <Button type="button" size="sm" variant="ghost" onClick={putBack}>
              Put back what I wrote
            </Button>
          )}
        </div>
      )}
      {/* Always mounted, so screen readers hear what changed. */}
      <Muted role="status" aria-live="polite">
        {notice}
      </Muted>
      {aiCallId && kind === 'reply' && (
        <AiDraftNote>Edit it into your own words before you send it.</AiDraftNote>
      )}
      <TextArea
        label="Message"
        name="body"
        required
        minLength={2}
        maxLength={4000}
        rows={5}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        fieldClassName="w-full"
      />
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>Send as</legend>
        <label className={CHECK}>
          <input
            type="radio"
            name="kind"
            value="reply"
            className={CHECK_BOX}
            checked={kind === 'reply'}
            disabled={!hasCustomer}
            onChange={() => setKind('reply')}
          />
          <span>Reply to the customer</span>
        </label>
        <label className={CHECK}>
          <input
            type="radio"
            name="kind"
            value="note"
            className={CHECK_BOX}
            checked={kind === 'note'}
            onChange={() => setKind('note')}
          />
          <span>Internal note (the customer never sees it)</span>
        </label>
      </fieldset>
      <Button type="submit">Send</Button>
    </form>
  );
}
