'use client';
// The seller's invite link with a copy button: the link stays selectable when the browser will
// not copy, and the button says what happened in words. In the app's look (TF-UI-40): the field
// and its button side by side from `sm`. Sits inside a `data-ds` root (the page's panel).
import { useState } from 'react';
import { FIELD, HINT, HUB_CONTROL, cn, hubCta } from '../../../components/ds';

export function CopyLink({ link }: { link: string }) {
  const [said, setSaid] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copy = () => {
    navigator.clipboard
      .writeText(link)
      .then(() => setSaid('copied'))
      .catch(() => setSaid('failed'));
  };
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <label className={cn(FIELD, 'sm:flex-1')}>
        <span>Your invite link</span>
        <input
          type="text"
          readOnly
          value={link}
          className={cn(HUB_CONTROL, 'font-mono')}
          onFocus={(e) => e.currentTarget.select()}
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={hubCta('outline')} onClick={copy}>
          {said === 'copied' ? 'Copied' : 'Copy link'}
        </button>
        <span role="status" className={HINT}>
          {said === 'failed' ? 'Copying is blocked here: select the link and copy it.' : ''}
        </span>
      </div>
    </div>
  );
}
