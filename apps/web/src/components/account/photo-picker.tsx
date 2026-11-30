'use client';
// Photos for a damage claim or a review (R1-52 APP-16): each goes to web's upload route as it is
// picked and comes back as a media id that the form submits in a hidden `photoIds` field, so the
// form's server action carries ids only. Photos that do not upload say why and are left out.
// `documents` makes it pick PDFs instead (a request's drawings or BOQ: projects.md §15, TP-11),
// uploaded as the customer's own documents.
import { cn } from '@brand/site-ui';
import { useId, useState } from 'react';
import type { Locale } from '../../i18n/catalogue';
import { useLocale, useT } from '../../i18n/client';
import { carePhotoPicker } from '../../i18n/messages/care-photo-picker';
import { errorText } from '../../lib/account/messages';
import { PHOTO_TYPES, PhotoRefused, uploadPhoto } from '../../lib/account/photo-upload';
import { REQUEST_DOCUMENT_TYPES, uploadRequestDocument } from '../../lib/account/request-files';
import { cta, FIELDSET, FILE_CONTROL, HINT, LEGEND } from '../ds/styles';

interface Picked {
  key: string;
  name: string;
  state: 'uploading' | 'done' | 'failed';
  mediaId?: string;
  problem?: string;
}

const problemOf = (error: unknown, locale: Locale) =>
  errorText(error instanceof PhotoRefused ? error.code : 'upload_failed', locale);

export function PhotoPicker({
  label,
  max,
  name = 'photoIds',
  documents = false,
}: {
  label: string;
  /** At most this many photos; the server action checks it again. */
  max: number;
  name?: string;
  /** PDFs rather than photos (TP-11). */
  documents?: boolean;
}) {
  const t = useT(carePhotoPicker);
  const locale = useLocale();
  const labelId = useId();
  const [picked, setPicked] = useState<Picked[]>([]);
  const change = (key: string, next: Partial<Picked>) =>
    setPicked((all) => all.map((p) => (p.key === key ? { ...p, ...next } : p)));

  async function add(files: FileList | null) {
    if (!files) return;
    const fresh = [...files]
      .slice(0, Math.max(0, max - picked.length))
      .map((file) => ({ file, key: crypto.randomUUID() }));
    setPicked((all) => [
      ...all,
      ...fresh.map((f) => ({ key: f.key, name: f.file.name, state: 'uploading' as const })),
    ]);
    for (const f of fresh) {
      try {
        const mediaId = documents ? await uploadRequestDocument(f.file) : await uploadPhoto(f.file);
        change(f.key, { state: 'done', mediaId });
      } catch (error) {
        change(f.key, { state: 'failed', problem: problemOf(error, locale) });
      }
    }
  }

  const uploading = picked.some((p) => p.state === 'uploading');
  const done = picked.filter((p) => p.state === 'done').length;
  return (
    <fieldset data-ds className={FIELDSET}>
      <legend id={labelId} className={LEGEND}>
        {label}
      </legend>
      {picked.length > 0 ? (
        <ul className="divide-y divide-border rounded-xl border border-border text-sm">
          {picked.map((p) => (
            <li
              key={p.key}
              className="flex items-center justify-between gap-3 px-3 py-2"
              data-state={p.state}
            >
              <span
                className={cn(
                  'min-w-0 [overflow-wrap:anywhere]',
                  p.state === 'failed' ? 'text-danger-fg' : 'text-ink',
                )}
              >
                {p.state === 'done'
                  ? t('uploaded', { name: p.name })
                  : p.state === 'uploading'
                    ? t('uploadingOne', { name: p.name })
                    : t('notAdded', { name: p.name, problem: p.problem ?? '' })}
              </span>
              <button
                type="button"
                className={cta('ghost', 'sm')}
                onClick={() => setPicked((all) => all.filter((x) => x.key !== p.key))}
              >
                {t('remove')}
                <span className="sr-only"> {p.name}</span>
              </button>
              {p.mediaId ? <input type="hidden" name={name} value={p.mediaId} /> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {picked.length < max ? (
        <input
          className={FILE_CONTROL}
          type="file"
          accept={(documents ? REQUEST_DOCUMENT_TYPES : PHOTO_TYPES).join(',')}
          multiple
          aria-labelledby={labelId}
          onChange={(event) => {
            void add(event.target.files);
            event.target.value = '';
          }}
        />
      ) : null}
      <p className={HINT} aria-live="polite">
        {uploading ? t('uploading') : t('count', { done, max })}
      </p>
    </fieldset>
  );
}
