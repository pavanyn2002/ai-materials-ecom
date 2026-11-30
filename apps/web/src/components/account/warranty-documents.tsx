'use client';
// The documents kept on a warranty (warranties.md §4): the customer adds a warranty card or a bill
// (a PDF or a photo), uploaded through web's own route, and the list is saved by the server action
// with media ids only. Removing one saves the list without it. Every save starts from the list the
// page was rendered with (and its version), never from what this browser added before, so a
// removed file cannot come back. core-api checks each file is theirs and the count. In the site's
// look (TF-UI-40).
import { useState, useTransition } from 'react';
import { useLocale, useT } from '../../i18n/client';
import { careWarrantyDocuments } from '../../i18n/messages/care-warranty-documents';
import { errorText } from '../../lib/account/messages';
import { documentForm, uploadDocument, type WarrantyDetail } from '../../lib/account/warranties';
import { cta, FIELD, FILE_CONTROL, TEXT_LINK } from '../ds/styles';
import { Muted, Notice, Panel } from './ds';

interface Props {
  warrantyId: string;
  version: number;
  documents: WarrantyDetail['documents'];
  max: number;
  editable: boolean;
  save: (form: FormData) => Promise<void>;
}

export function WarrantyDocuments({ warrantyId, version, documents, max, editable, save }: Props) {
  const t = useT(careWarrantyDocuments);
  const locale = useLocale();
  const [problem, setProblem] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [saving, startSaving] = useTransition();
  const ids = documents.map((d) => d.id);
  const room = editable && ids.length < max;
  const submit = (next: readonly string[]) =>
    startSaving(() => save(documentForm(warrantyId, version, next)));

  async function pick(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setProblem(undefined);
    setBusy(true);
    const result = await uploadDocument(file);
    setBusy(false);
    if ('error' in result) {
      setProblem(result.error);
      return;
    }
    submit([...ids, result.id]);
  }

  return (
    <Panel id="warranty-documents" title={t('title')}>
      {documents.length === 0 ? (
        <Muted>{t('empty')}</Muted>
      ) : (
        <ul
          aria-label={t('listLabel')}
          className="flex flex-col divide-y divide-border rounded-xl border border-border text-sm"
        >
          {documents.map((d, i) => (
            <li key={d.id} className="flex min-h-12 items-center justify-between gap-3 px-4 py-2">
              {d.url ? (
                <a href={d.url} rel="noopener noreferrer" target="_blank" className={TEXT_LINK}>
                  {t('document', { n: i + 1 })}
                </a>
              ) : (
                <span className="text-ink-muted">{t('documentProcessing', { n: i + 1 })}</span>
              )}
              {editable ? (
                <button
                  type="button"
                  className={cta('ghost', 'md')}
                  disabled={saving || busy}
                  onClick={() => submit(ids.filter((x) => x !== d.id))}
                >
                  {t('remove')}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {room ? (
        <label className={FIELD}>
          <span>{t('addLabel')}</span>
          <input
            className={FILE_CONTROL}
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            onChange={pick}
            disabled={busy || saving}
          />
        </label>
      ) : null}
      {busy || saving ? (
        <p role="status" className="text-sm text-ink-muted">
          {busy ? t('uploading') : t('saving')}
        </p>
      ) : null}
      {problem ? <Notice tone="danger">{errorText(problem, locale)}</Notice> : null}
    </Panel>
  );
}
