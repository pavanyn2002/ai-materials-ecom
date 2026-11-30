'use client';
// A secret shown once (docs/design/seller-api.md K1, W2): selectable, with a copy button that says
// what happened in words. Reloading the page never shows it again. In the app's look (TF-UI-40):
// a raised surface with the warning first, the secret in a monospaced field.
import { useState } from 'react';
import { CheckIcon } from '../../../components/icons';
import { Alert, FIELD, HINT, HUB_CONTROL, Surface, cn, hubCta } from '../../../components/ds';

export function ShownOnce({ label, value, what }: { label: string; value: string; what: string }) {
  const [said, setSaid] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copy = () => {
    navigator.clipboard
      .writeText(value)
      .then(() => setSaid('copied'))
      .catch(() => setSaid('failed'));
  };
  return (
    <Surface className="shadow-raised">
      <Alert tone="success" icon={<CheckIcon />}>
        <strong>Copy it now.</strong> This {what} is shown only once; we keep no copy we can show
        again.
      </Alert>
      <div className="grid min-w-0 grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <label className={FIELD}>
          <span>{label}</span>
          <input
            type="text"
            readOnly
            value={value}
            className={cn(HUB_CONTROL, 'font-mono')}
            data-secret
            onFocus={(e) => e.currentTarget.select()}
          />
        </label>
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <button type="button" className={hubCta('outline')} onClick={copy}>
            {said === 'copied' ? 'Copied' : 'Copy'}
          </button>
          <span role="status" className={HINT}>
            {said === 'failed' ? 'Copying is blocked here: select it and copy it.' : ''}
          </span>
        </div>
      </div>
    </Surface>
  );
}
