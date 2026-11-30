'use client';
// A document template's editor (adaptability.md §6.4; config-console-screens.md): the HTML in a
// fixed-width box, its scope and language; "Check it" runs activation's checks over the kind's
// sample, "Open the printed sample" shows it on a page of its own (core-api's allow-listed HTML,
// never rendered inside this page), and "Save" makes the register's new revision. In the
// admin's look: the kit's controls, the outcome in an alert.
import { useActionState, useId, useState } from 'react';
import { Alert, FIELD, HINT, OPS_CONTROL } from '../../../../../components/ds';
import { Button } from '../../../../../components/kit';
import { checkTemplate, saveTemplate, type TemplateCheck } from '../actions';

/** The HTML's box: tall, in a fixed-width face. */
// i18n-ignore: class names
const HTML_BOX = `${OPS_CONTROL} min-h-96 py-2 font-mono text-xs`;

function Outcome({ state }: { state: TemplateCheck | null }) {
  if (!state) return null;
  return (
    <Alert tone={state.ok ? 'success' : 'danger'}>
      <strong>{state.message}</strong>
      {state.problems.length > 0 && (
        <ul className="mt-1 flex list-disc flex-col gap-0.5 ps-5">
          {state.problems.map((p, i) => (
            <li key={`${i}:${p}`}>{p}</li>
          ))}
        </ul>
      )}
      {state.ok && !state.printable && ' The sample cannot be printed from it.'}
    </Alert>
  );
}

export function TemplateEditor({
  documentKind,
  variableSet,
  shipped,
  languages,
  canSave,
}: {
  documentKind: string;
  variableSet: number;
  shipped: string;
  languages: readonly { code: string; name: string }[];
  canSave: boolean;
}) {
  const [checked, check, checking] = useActionState(checkTemplate, null);
  const [saved, save, saving] = useActionState(saveTemplate, null);
  const [html, setHtml] = useState(shipped);
  const ids = { html: useId(), scope: useId(), language: useId(), note: useId(), help: useId() };

  return (
    <form
      action={check}
      aria-label={`Template for ${documentKind}`}
      className="flex flex-col gap-4"
    >
      <input type="hidden" name="documentKind" value={documentKind} />
      <input type="hidden" name="variableSet" value={variableSet} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={ids.html} className={FIELD}>
          HTML
        </label>
        <p id={ids.help} className={HINT}>
          It starts from the template printed today. Write values as {'{{name}}'}; they are always
          escaped. Locked blocks stay at the top level, outside every {'{{#if}}'} and {'{{#each}}'}.
        </p>
        <textarea
          id={ids.html}
          name="html"
          className={HTML_BOX}
          spellCheck={false}
          aria-describedby={ids.help}
          value={html}
          onChange={(event) => setHtml(event.target.value)}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={ids.scope} className={FIELD}>
            State (optional)
          </label>
          <input
            id={ids.scope}
            name="scope"
            className={OPS_CONTROL}
            inputMode="numeric"
            pattern="[0-9]{2}"
            placeholder="Every state, or 29"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={ids.language} className={FIELD}>
            Language
          </label>
          <select id={ids.language} name="language" defaultValue="en" className={OPS_CONTROL}>
            {languages.map((l) => (
              <option key={l.code} value={l.code}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={ids.note} className={FIELD}>
            Note for the second person (optional)
          </label>
          <input id={ids.note} name="note" maxLength={500} className={OPS_CONTROL} />
        </div>
      </div>
      <Outcome state={saved ?? checked} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="secondary" loading={checking} disabled={!html.trim()}>
          Check it
        </Button>
        <button
          type="submit"
          formAction={`/settings/documents/${documentKind}/sample`}
          formMethod="post"
          formTarget="_blank"
          className="text-sm font-medium text-brand-ink underline-offset-4 hover:underline"
          disabled={!html.trim()}
        >
          Open the printed sample
        </button>
        {canSave && (
          <Button formAction={save} type="submit" loading={saving} disabled={!html.trim()}>
            Save as a new revision
          </Button>
        )}
      </div>
    </form>
  );
}
