'use client';
// Making and rotating API keys (docs/design/seller-api.md §4.1): the answer, with the key shown
// once, appears in place. In the app's look (TF-UI-40): native controls at the hub's 40 px.
import { useActionState } from 'react';
import {
  CHECK,
  CHECK_BOX,
  FIELD,
  FIELDSET,
  FORM,
  HUB_CONTROL,
  LEGEND,
  NotDone,
  Surface,
  hubCta,
} from '../../../../components/ds';
import { API_KEY_SCOPES, NOT_ISSUED, SCOPE_LABELS } from '../../../../lib/integrations';
import { errorText } from '../../../../lib/messages';
import { ShownOnce } from '../shown-once';
import { issueKey } from './actions';

export function Refused({ code }: { code: string | null }) {
  if (!code) return null;
  return <NotDone text={errorText(code)} />;
}

export function NewKey({ orgId }: { orgId: string }) {
  const [state, action, pending] = useActionState(issueKey, NOT_ISSUED);
  return (
    <>
      <Surface>
        <form action={action} className={FORM}>
          <input type="hidden" name="orgId" value={orgId} />
          <input type="hidden" name="mode" value="create" />
          <label className={FIELD}>
            <span>Key name</span>
            <input
              name="name"
              required
              maxLength={60}
              placeholder="Warehouse ERP"
              className={HUB_CONTROL}
            />
          </label>
          <fieldset className={FIELDSET}>
            <legend className={LEGEND}>What it may do</legend>
            {API_KEY_SCOPES.map((scope) => (
              <label key={scope} className={CHECK}>
                <input
                  type="checkbox"
                  name="scopes"
                  value={scope}
                  defaultChecked={scope.endsWith(':read')}
                  className={CHECK_BOX}
                />
                <span>{SCOPE_LABELS[scope]}</span>
              </label>
            ))}
          </fieldset>
          <Refused code={state.error} />
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className={hubCta('brand')}
              disabled={pending}
              aria-busy={pending || undefined}
            >
              {pending ? 'Making the key…' : 'Make an API key'}
            </button>
          </div>
        </form>
      </Surface>
      {state.secret ? <ShownOnce label="Your new API key" value={state.secret} what="key" /> : null}
    </>
  );
}

export function RotateKey({ orgId, keyId, name }: { orgId: string; keyId: string; name: string }) {
  const [state, action, pending] = useActionState(issueKey, NOT_ISSUED);
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <form action={action}>
        <input type="hidden" name="orgId" value={orgId} />
        <input type="hidden" name="mode" value="rotate" />
        <input type="hidden" name="keyId" value={keyId} />
        <button
          type="submit"
          className={hubCta('outline', 'sm')}
          disabled={pending}
          aria-label={`Rotate ${name}`}
        >
          {pending ? 'Rotating…' : 'Rotate'}
        </button>
      </form>
      <Refused code={state.error} />
      {state.secret ? (
        // Wide enough to read in a table's cell; the table scrolls in its box.
        <div className="w-80 max-w-none">
          <ShownOnce label={`The new key for ${name}`} value={state.secret} what="key" />
        </div>
      ) : null}
    </div>
  );
}
