'use client';
// Copies a text (a referral link) to the clipboard and says so to screen readers. Without scripts,
// or where the browser refuses, the text stays in its field beside the button to select and copy.
import { useState } from 'react';
import { useT } from '../../i18n/client';
import { accountCommonWidgets } from '../../i18n/messages/account-common-widgets';
import { cta } from '../ds/styles';

type CopyState = 'idle' | 'copied' | 'failed';

const SAID = { copied: 'copiedSaid', failed: 'copyFailed' } as const;

export function CopyButton({ text, label }: { text: string; label: string }) {
  const t = useT(accountCommonWidgets);
  const [state, setState] = useState<CopyState>('idle');
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      setState('failed');
    }
  }
  return (
    <>
      <button type="button" data-ds className={cta('outline', 'sm')} onClick={copy}>
        {state === 'copied' ? t('copied') : label}
      </button>
      <span className="sr-only" role="status">
        {state === 'idle' ? '' : t(SAID[state])}
      </span>
    </>
  );
}
