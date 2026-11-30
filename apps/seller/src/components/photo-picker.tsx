'use client';
// A seller's photos (as web's R1-52 APP-16 picker): proof of delivery, or photos of a product it
// proposes (operations-gaps.md §3). Each goes to Seller Hub's upload route as it is picked and
// comes back as a media id that the form submits in a hidden field (`photoIds` by default), so the
// form's server action carries ids only. Photos that do not upload say why and are left out;
// photos past the limit are not sent and the seller is told. While one is still uploading, the
// form also carries `photosUploading`, so an action can ask the seller to wait instead of
// dropping the photo. In the app's look (TF-UI-40): a `data-ds` fieldset, so it reads the same
// inside a rebuilt page or a legacy one.
import { useId, useState } from 'react';
import {
  ATTACHMENT_PHOTO_TYPES,
  PHOTO_TYPES,
  PhotoRefused,
  UPLOADING_FIELD,
  uploadPhoto,
  type PhotoKind,
} from '../lib/photo-upload';
import { FIELDSET, HINT, HUB_FILE_CONTROL, LEGEND, hubCta } from './ds';

interface Picked {
  key: string;
  name: string;
  state: 'uploading' | 'done' | 'failed';
  mediaId?: string;
  problem?: string;
}

interface PhotoPickerProps {
  label: string;
  /** At most this many photos; the server action checks it again. */
  max: number;
  name?: string;
  /** What the photos are for: proof of delivery unless said. */
  kind?: PhotoKind;
  /** A line under the label: who sees the photos, what they are for. */
  hint?: string;
}

/** The picker's own words for the codes it can meet; anything else is a failed upload. */
const WORDS: Record<string, string> = {
  photo_type: 'Use a JPEG, PNG, WebP or HEIC photo of up to 15 MB.',
  rental_type: 'Use a JPEG or PNG photo of up to 10 MB.',
  MEDIA_TOO_LARGE: 'Use a JPEG, PNG, WebP or HEIC photo of up to 15 MB.',
  UNSUPPORTED_MEDIA_TYPE: 'Use a JPEG, PNG, WebP or HEIC photo of up to 15 MB.',
  MEDIA_QUOTA_EXCEEDED: 'You have uploaded a lot of files today. Try again tomorrow.',
  UNAUTHENTICATED: 'Your session has ended. Sign in again, then add the photo.',
  FORBIDDEN: 'Your role in this business cannot add photos. Ask an owner.',
  MEDIA_UPLOADER_NOT_ALLOWED: 'Your role in this business cannot add photos. Ask an owner.',
  upload_failed: 'The photo did not upload. Try again.',
};

/** Words for a photo the picker could not add. */
export const photoErrorText = (code: string): string => WORDS[code] ?? WORDS.upload_failed!;

/** Words for photos left out because the limit was reached. */
export const tooManyText = (max: number, left: number): string =>
  `You can add up to ${max} photo${max === 1 ? '' : 's'}; ${left} not added.`;

const problemOf = (error: unknown) =>
  photoErrorText(error instanceof PhotoRefused ? error.code : 'upload_failed');

const statusOf = (p: Picked) =>
  p.state === 'done'
    ? 'uploaded'
    : p.state === 'uploading'
      ? 'uploading…'
      : `not added. ${p.problem ?? ''}`;

export function PhotoPicker({ label, max, name = 'photoIds', kind, hint }: PhotoPickerProps) {
  const labelId = useId();
  const hintId = useId();
  const [picked, setPicked] = useState<Picked[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const change = (key: string, next: Partial<Picked>) =>
    setPicked((all) => all.map((p) => (p.key === key ? { ...p, ...next } : p)));

  async function add(files: FileList | null) {
    if (!files) return;
    const all = [...files];
    const room = Math.max(0, max - picked.length);
    const fresh = all.slice(0, room).map((file) => ({ file, key: crypto.randomUUID() }));
    setNotice(all.length > room ? tooManyText(max, all.length - room) : null);
    setPicked((current) => [
      ...current,
      ...fresh.map((f) => ({ key: f.key, name: f.file.name, state: 'uploading' as const })),
    ]);
    for (const f of fresh) {
      try {
        change(f.key, { state: 'done', mediaId: await uploadPhoto(f.file, undefined, kind) });
      } catch (error) {
        change(f.key, { state: 'failed', problem: problemOf(error) });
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
      {hint ? (
        <small id={hintId} className={HINT}>
          {hint}
        </small>
      ) : null}
      {picked.length > 0 ? (
        <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
          {picked.map((p) => (
            <li
              key={p.key}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm text-ink"
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {p.name}: {statusOf(p)}
              </span>
              <button
                type="button"
                className={hubCta('ghost', 'sm')}
                onClick={() => setPicked((all) => all.filter((x) => x.key !== p.key))}
              >
                Remove<span className="sr-only"> {p.name}</span>
              </button>
              {p.mediaId ? <input type="hidden" name={name} value={p.mediaId} /> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {picked.length < max ? (
        <input
          type="file"
          accept={(kind === 'rental' ? ATTACHMENT_PHOTO_TYPES : PHOTO_TYPES).join(',')}
          multiple={max - picked.length > 1}
          aria-labelledby={labelId}
          aria-describedby={hint ? hintId : undefined}
          className={HUB_FILE_CONTROL}
          onChange={(event) => {
            void add(event.target.files);
            event.target.value = '';
          }}
        />
      ) : null}
      {notice ? (
        <p className={HINT} role="alert">
          {notice}
        </p>
      ) : null}
      {uploading ? <input type="hidden" name={UPLOADING_FIELD} value="1" /> : null}
      <p className={HINT} aria-live="polite">
        {uploading ? 'Uploading…' : `${done} of up to ${max} uploaded`}
      </p>
    </fieldset>
  );
}
