'use client';
// Public catalogue images for a service group or page (services-and-pages.md §2, §6): the chosen
// ones in order, each with a preview, moved up or down and removed; a new one uploaded through
// Ops' upload route as `catalogue_image`, or one already uploaded (a product's, another page's)
// added by its media id. The chosen ones post as hidden `name` fields in the order shown, and the
// typed id as `<name>Typed`; without script the current images post as they are and the typed id
// is added after them. In the admin's look (TF-UI-31): the kit's controls, a `data-ds` root.
import { useId, useState } from 'react';
import { FIELD, FIELDSET, FILE_CONTROL, HINT, LEGEND, OPS_CONTROL } from './ds';
import { Button } from './kit';
import { moveProduct } from '../lib/collections';

/** What core-api's catalogue_image purpose takes (media/purposes.ts). */
const TYPES = ['image/jpeg', 'image/png', 'image/webp'];
/** Within what Ops' middleware passes on to the upload route. */
const MAX_BYTES = 10 * 1024 * 1024;

const PROBLEMS: Record<string, string> = {
  type: 'not a JPEG, PNG or WebP image',
  size: 'larger than 10 MB',
  MEDIA_TYPE_NOT_ALLOWED: 'not a JPEG, PNG or WebP image',
  MEDIA_TOO_LARGE: 'too large',
  forbidden: 'your role cannot upload catalogue images',
};

/** The public catalogue purposes staff upload here (media.md §2.1). */
export type CataloguePurpose = 'catalogue_image' | 'product_texture';

async function upload(file: File, purpose: CataloguePurpose): Promise<string> {
  const body = new FormData();
  body.set('purpose', purpose);
  body.set('file', file);
  const res = await fetch('/api/uploads', { method: 'POST', body });
  const json = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
  if (!res.ok || !json.id) throw new Error(json.error ?? `HTTP_${res.status}`);
  return json.id;
}

export function CatalogueImages({
  name,
  legend,
  max,
  initial,
  purpose = 'catalogue_image',
}: {
  name: string;
  legend: string;
  max: number;
  initial: readonly string[];
  /** A product texture for the visualiser (room-visualiser.md V3); a catalogue image otherwise. */
  purpose?: CataloguePurpose;
}) {
  const typedId = useId();
  const [ids, setIds] = useState<string[]>([...initial]);
  const [status, setStatus] = useState('');
  const full = ids.length >= max;

  const move = (index: number, delta: -1 | 1) => {
    setIds(moveProduct(ids, index, delta));
    setStatus(`Moved image ${index + 1} to position ${index + 1 + delta}.`);
  };
  const remove = (id: string) => {
    setIds((all) => all.filter((x) => x !== id));
    setStatus('Image removed. Save to keep the change.');
  };

  async function add(file: File | undefined) {
    if (!file || full) return;
    if (!TYPES.includes(file.type) || file.size > MAX_BYTES) {
      setStatus(
        `${file.name}: not uploaded, ${PROBLEMS[TYPES.includes(file.type) ? 'size' : 'type']}.`,
      );
      return;
    }
    setStatus(`Uploading ${file.name}…`);
    try {
      const id = await upload(file, purpose);
      setIds((all) => (all.includes(id) ? all : [...all, id]));
      setStatus(`${file.name} uploaded. Save to keep it.`);
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      setStatus(`${file.name}: not uploaded, ${PROBLEMS[code] ?? 'try again'}.`);
    }
  }

  return (
    <fieldset data-ds className={FIELDSET}>
      <legend className={LEGEND}>{legend}</legend>
      <p className={HINT}>
        Up to {max === 1 ? 'one image' : `${max} images, the first as the main one`}: JPEG, PNG or
        WebP, at most 10 MB. They are public on the site.
      </p>
      {ids.length > 0 && (
        <ol className="flex flex-col gap-2">
          {ids.map((id, index) => (
            <li key={id} className="flex flex-wrap items-center gap-3">
              <input type="hidden" name={name} value={id} />
              <img
                src={`/files/${id}`}
                alt={`Image ${index + 1}`}
                width={64}
                height={64}
                className="size-16 shrink-0 rounded-sm border border-border object-cover"
              />
              <span className="flex flex-wrap gap-1">
                {max > 1 && (
                  <>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={index === 0}
                      aria-label={`Move image ${index + 1} up`}
                      onClick={() => move(index, -1)}
                    >
                      Up
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={index === ids.length - 1}
                      aria-label={`Move image ${index + 1} down`}
                      onClick={() => move(index, 1)}
                    >
                      Down
                    </Button>
                  </>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove image ${index + 1}`}
                  onClick={() => remove(id)}
                >
                  Remove
                </Button>
              </span>
            </li>
          ))}
        </ol>
      )}
      {!full && (
        <>
          <label className={FIELD} htmlFor={`${typedId}-file`}>
            Upload an image
          </label>
          <input
            id={`${typedId}-file`}
            type="file"
            accept={TYPES.join(',')}
            className={FILE_CONTROL}
            onChange={(event) => {
              void add(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
        </>
      )}
      <div className="flex min-w-0 flex-col gap-1.5">
        <label className={FIELD} htmlFor={typedId}>
          Or add an uploaded image by its media id (optional)
        </label>
        <input
          id={typedId}
          name={`${name}Typed`}
          className={OPS_CONTROL}
          pattern="med_[0-9A-HJKMNP-TV-Z]{26}"
          maxLength={30}
          placeholder="med_…"
          aria-describedby={`${typedId}-hint`}
        />
        <span id={`${typedId}-hint`} className={HINT}>
          {purpose === 'product_texture'
            ? 'A product texture uploaded before.'
            : 'A public catalogue image, such as a product’s.'}{' '}
          It is added after the others when you save.
        </span>
      </div>
      <p className={HINT} role="status" aria-live="polite">
        {status}
      </p>
    </fieldset>
  );
}
