'use client';
// The draft editor and the rendered preview (templates.md §3): JSON typed in a textarea, checked
// as it is typed and again on the server; core-api's refusals listed in words. In the admin's
// look (TF-UI-31).
import { useActionState, useId, useState } from 'react';
import { Alert, FIELD, HINT, OPS_CONTROL, STEP_FORM, cn } from '../../../../../components/ds';
import { Button, Select } from '../../../../../components/kit';
import { parseJsonObject } from '../../../../../lib/templates';
import { renderPreview, saveDraft, type EditorResult } from './actions';

/** JSON in a box: monospaced, its lines kept. */
// i18n-ignore: class names
const JSON_TEXT = 'font-mono text-xs leading-relaxed';

/** A JSON text box, full width. */
// i18n-ignore: class names
const JSON_FIELD = 'flex w-full min-w-0 flex-col gap-1.5';

function JsonBox({
  label,
  name,
  value,
  onChange,
  rows,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  rows: number;
}) {
  const id = useId();
  const check = parseJsonObject(value, label);
  return (
    <div className={JSON_FIELD}>
      <label htmlFor={id} className={FIELD}>
        {label}
      </label>
      <textarea
        id={id}
        name={name}
        className={cn(OPS_CONTROL, JSON_TEXT, 'py-2')}
        rows={rows}
        spellCheck={false}
        value={value}
        aria-invalid={check.ok ? undefined : true}
        aria-describedby={`${id}-check`}
        onChange={(event) => onChange(event.target.value)}
      />
      <span id={`${id}-check`} className={check.ok ? HINT : 'text-sm text-danger-fg'}>
        {check.ok ? 'Reads as JSON.' : check.problem}
      </span>
    </div>
  );
}

/** A text to read (JSON or a rendered template): its caption names the figure. */
export function JsonFigure({ caption, children }: { caption: string; children: string }) {
  return (
    <figure className={JSON_FIELD}>
      <figcaption className={FIELD}>{caption}</figcaption>
      {/* Focusable so a long text scrolls from the keyboard. */}
      <pre
        tabIndex={0}
        className={cn(
          JSON_TEXT,
          'max-h-96 overflow-auto rounded-control border border-border bg-surface-sunken p-3 break-words whitespace-pre-wrap text-ink outline-none focus-visible:ring-3 focus-visible:ring-focus-ring',
        )}
      >
        {children}
      </pre>
    </figure>
  );
}

function Outcome({ result }: { result: EditorResult | null }) {
  if (!result) return null;
  return (
    <Alert tone={result.ok ? 'success' : 'danger'} className="w-full">
      <p>
        <strong>{result.ok ? 'Done.' : 'Not done.'}</strong> {result.message}
      </p>
      {result.problems.length > 0 && (
        <ul className="mt-1 list-disc pl-5">
          {result.problems.map((problem, i) => (
            <li key={i}>{problem}</li>
          ))}
        </ul>
      )}
    </Alert>
  );
}

export function DraftEditor({
  templateId,
  content,
  variablesSchema,
}: {
  templateId: string;
  content: string;
  variablesSchema: string;
}) {
  const [result, action, pending] = useActionState<EditorResult | null, FormData>(saveDraft, null);
  const [draft, setDraft] = useState(content);
  const [schema, setSchema] = useState(variablesSchema);
  const readable = parseJsonObject(draft, 'Content').ok && parseJsonObject(schema, 'Schema').ok;
  return (
    <form action={action} className={STEP_FORM}>
      <input type="hidden" name="templateId" value={templateId} />
      <JsonBox label="Content" name="content" value={draft} onChange={setDraft} rows={18} />
      <JsonBox
        label="Variables schema (JSON Schema)"
        name="variablesSchema"
        value={schema}
        onChange={setSchema}
        rows={8}
      />
      <Outcome result={result} />
      <Button type="submit" loading={pending} disabled={!readable}>
        Save draft
      </Button>
    </form>
  );
}

export function PreviewPanel({
  templateId,
  versions,
}: {
  templateId: string;
  versions: { value: string; label: string }[];
}) {
  const [result, action, pending] = useActionState<EditorResult | null, FormData>(
    renderPreview,
    null,
  );
  const [variables, setVariables] = useState('{}');
  return (
    <form action={action} className={STEP_FORM}>
      <input type="hidden" name="templateId" value={templateId} />
      <Select label="Version" name="version" options={versions} fieldClassName="w-full sm:w-56" />
      <JsonBox
        label="Variables"
        name="variables"
        value={variables}
        onChange={setVariables}
        rows={6}
      />
      <Button type="submit" variant="secondary" loading={pending}>
        Render preview
      </Button>
      <Outcome result={result} />
      {result?.output && <JsonFigure caption="Rendered preview">{result.output}</JsonFigure>}
    </form>
  );
}
