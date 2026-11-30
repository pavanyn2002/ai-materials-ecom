'use client';
// Search by photo (docs/design/visual-search.md §4): take a photo with the phone's camera app or
// the in-app camera (docs/design/pwa.md §6), or choose one, see the products most like it, and
// narrow them with the shop's filters. The photo is scaled to 1,024 px and re-encoded as a JPEG in
// the browser (an iPhone's HEIC arrives as JPEG), kept only in this page's memory, and sent again
// with each change of filter; the preview is that JPEG as a data URL (the CSP allows `data:`
// images, not `blob:`). The status line announces the search and its count; errors are said in
// words. In the site's look (TF-UI-40); the in-app camera is still @brand/ui's.
import { CameraCapture } from '@brand/ui';
import { cn } from '@brand/site-ui';
import { useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { useLocale, useT } from '../../i18n/client';
import { discoverSearch } from '../../i18n/messages/discover-search';
import { uiCamera } from '../../i18n/messages/ui';
import {
  fitWithin,
  PHOTO_JPEG_QUALITY,
  photoNotice,
  photoRequest,
  photoResultText,
  searchOf,
  sendPhoto,
  type PhotoError,
} from '../../lib/storefront/photo-search';
import {
  bandChosen,
  bandRange,
  facetValueText,
  hitCard,
  priceParam,
  priceRangeText,
  shipsWithinText,
  sortLabel,
  type SearchRequest,
  type SearchResult,
} from '../../lib/storefront/search';
import { CONTROL, FIELD, FIELD_ERROR, cta } from '../ds/styles';
import {
  CHECK_INPUT,
  CHECK_ROW,
  Count,
  FILTER_LEGEND,
  FILTER_SET,
  NOTE,
  ShopEmpty,
} from './shop-ds';
import { CardGrid } from './product-card';
import { messagesIn } from '../../i18n/catalogue';

/** A photo picker's label, styled as a button: the ring follows the hidden input's focus. */
// i18n-ignore: class names
const PICK = 'cursor-pointer has-focus-visible:ring-3 has-focus-visible:ring-focus-ring';

export interface PhotoCategory {
  slug: string;
  name: string;
}

interface Photo {
  blob: Blob;
  preview: string;
  width: number;
  height: number;
}

type Status =
  | { kind: 'idle' }
  | { kind: 'reading' }
  | { kind: 'searching' }
  | { kind: 'done' }
  | { kind: 'error'; error: PhotoError };

/** The orders a photo search offers besides "most alike first", its default. */
const PHOTO_SORTS = ['price_asc', 'price_desc', 'dispatch'] as const;

/** The photo upright, scaled and re-encoded as a JPEG; null when the browser cannot read it. */
async function prepared(file: Blob): Promise<Photo | null> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const { width, height } = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    // A transparent PNG reads as on white, as Search reads it.
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', PHOTO_JPEG_QUALITY),
    );
    return blob ? { blob, preview: canvas.toDataURL('image/jpeg', 0.7), width, height } : null;
  } catch {
    return null;
  }
}

export function PhotoSearch({
  categories,
  dispatchWindows,
}: {
  /** The shop's top categories, to narrow to one. */
  categories: readonly PhotoCategory[];
  /** The "ships within" choices in force. */
  dispatchWindows: readonly number[];
}) {
  const t = useT(discoverSearch);
  const locale = useLocale();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [request, setRequest] = useState<SearchRequest>(() => photoRequest({}));
  const [result, setResult] = useState<SearchResult | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  /** Only the latest search's answer is shown. */
  const latest = useRef(0);

  async function run(blob: Blob, next: SearchRequest) {
    latest.current += 1;
    const turn = latest.current;
    setStatus({ kind: 'searching' });
    const answer = await sendPhoto(blob, next);
    if (turn !== latest.current) return;
    if (answer.ok) {
      setResult(answer.result);
      setStatus({ kind: 'done' });
    } else {
      setResult(null);
      setStatus({ kind: 'error', error: answer.error });
    }
  }

  async function chosen(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    // Cleared, so the same photo can be chosen again; the page keeps only its JPEG.
    event.currentTarget.value = '';
    await searchWith(file);
  }

  /** A photo chosen, taken in the camera app or taken here with the in-app camera (pwa.md §6). */
  async function searchWith(file: Blob | undefined) {
    if (!file) return;
    setStatus({ kind: 'reading' });
    const ready = await prepared(file);
    setPhoto(ready);
    if (!ready) {
      setResult(null);
      setStatus({ kind: 'error', error: 'unreadable' });
      return;
    }
    await run(ready.blob, request);
  }

  /** The filters as the form holds them now: the same photo is sent again with them. */
  function filtered(form: HTMLFormElement) {
    const next = photoRequest(searchOf(new FormData(form)));
    setRequest(next);
    if (photo) void run(photo.blob, next);
  }

  const said =
    status.kind === 'reading'
      ? t('reading')
      : status.kind === 'searching'
        ? t('finding')
        : status.kind === 'done' && result
          ? photoResultText(result, locale)
          : '';

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {/* The in-app camera is @brand/ui's (not rebuilt yet), so this section is no ds root: its
          own parts are, and the camera sits beside them (legacy-base.css). */}
      <section
        className="flex min-w-0 flex-col gap-4 rounded-3xl border border-border bg-surface p-5 shadow-sm sm:p-6"
        aria-labelledby="photo-search-pick"
      >
        <h2
          id="photo-search-pick"
          className="m-0 font-heading text-lg font-semibold text-ink sm:text-xl"
        >
          {t('yourPhoto')}
        </h2>
        {photo ? (
          <img
            className="block h-auto max-h-80 w-auto max-w-full self-start rounded-2xl border border-border object-contain"
            src={photo.preview}
            alt={t('photoAlt')}
            width={photo.width}
            height={photo.height}
          />
        ) : (
          <p data-ds className={NOTE}>
            {t('photoIntro')}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <label className={cn(cta('signal', 'md'), PICK)}>
            <input
              className="sr-only"
              type="file"
              accept="image/*"
              capture="environment"
              onChange={chosen}
            />
            {t('takePhoto')}
          </label>
          <CameraCapture
            label={t('cameraHere')}
            accept="image/*"
            onCapture={(photo) => void searchWith(photo)}
            text={messagesIn(locale, uiCamera)}
          />
          <label className={cn(cta('outline', 'md'), PICK)}>
            <input className="sr-only" type="file" accept="image/*" onChange={chosen} />
            {t('choosePhoto')}
          </label>
        </div>
        <p data-ds className="text-xs leading-relaxed text-ink-muted">
          {t('privacy')}
        </p>
      </section>

      <div data-ds className="flex min-w-0 flex-col gap-6">
        <p className="text-sm font-medium text-ink" role="status">
          {said}
        </p>
        {status.kind === 'error' ? (
          <p className={FIELD_ERROR} role="alert">
            {photoNotice(status.error, locale)}
          </p>
        ) : null}

        {result ? (
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[16rem_minmax(0,1fr)]">
            <PhotoFilters
              request={request}
              result={result}
              categories={categories}
              dispatchWindows={dispatchWindows}
              onChange={filtered}
            />
            <div className="flex min-w-0 flex-col gap-5" aria-busy={status.kind === 'searching'}>
              {result.hits.length > 0 ? (
                <CardGrid
                  cards={result.hits.map((hit) => hitCard(hit, locale))}
                  label={t('similar')}
                  locale={locale}
                />
              ) : (
                <ShopEmpty>{t('noMatch')}</ShopEmpty>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** A choice in the photo's filters: the box first, then its words and its count. */
function Choice({ input, children }: { input: ReactNode; children: ReactNode }) {
  return (
    <label className={CHECK_ROW}>
      {input}
      {children}
    </label>
  );
}

/**
 * The shop's filters for the products like the photo, with their counts: the same field names as
 * the search page's form, read by the same parser, so a change sends the photo again with them.
 * `data-slot="photo-filters"` is the disclosure's stable hook.
 */
function PhotoFilters({
  request,
  result,
  categories,
  dispatchWindows,
  onChange,
}: {
  request: SearchRequest;
  result: SearchResult;
  categories: readonly PhotoCategory[];
  dispatchWindows: readonly number[];
  onChange: (form: HTMLFormElement) => void;
}) {
  const t = useT(discoverSearch);
  const locale = useLocale();
  // React reports a checkbox's or a radio's change on its click: cancelling that event would undo
  // the tick, so only a submit (Enter in the form) is cancelled.
  const changed = (event: FormEvent<HTMLFormElement>) => onChange(event.currentTarget);
  const submitted = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onChange(event.currentTarget);
  };
  const bands = (result.price ?? []).filter((band) => band.count > 0 || bandChosen(request, band));
  const facets = result.facets.filter((facet) => facet.values.length > 0);
  return (
    <details
      data-slot="photo-filters"
      className="group min-w-0 rounded-2xl border border-border bg-surface shadow-xs"
    >
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-[inherit] px-4 text-sm font-semibold text-ink outline-none after:inline-block after:text-ink-muted after:transition-transform after:content-['▾'_/_''] group-open:after:rotate-180 focus-visible:ring-3 focus-visible:ring-focus-ring motion-reduce:after:transition-none [&::-webkit-details-marker]:hidden">
        {t('filters')}
      </summary>
      <form
        className="flex min-w-0 flex-col gap-5 border-t border-border px-2 pt-4 pb-4"
        onChange={changed}
        onSubmit={submitted}
      >
        <label className={cn(FIELD, 'px-2')}>
          <span>{t('category')}</span>
          <select className={CONTROL} name="category" defaultValue={request.category ?? ''}>
            <option value="">{t('allCategories')}</option>
            {categories.map((category) => (
              <option key={category.slug} value={category.slug}>
                {category.name}
              </option>
            ))}
          </select>
        </label>
        <label className={cn(FIELD, 'px-2')}>
          <span>{t('order')}</span>
          <select className={CONTROL} name="sort" defaultValue={request.sort ?? ''}>
            <option value="">{t('mostAlike')}</option>
            {PHOTO_SORTS.map((sort) => (
              <option key={sort} value={sort}>
                {sortLabel(sort, locale)}
              </option>
            ))}
          </select>
        </label>
        {bands.length > 0 ? (
          <fieldset className={FILTER_SET}>
            <legend className={FILTER_LEGEND}>{t('price')}</legend>
            <Choice
              input={
                <input
                  className={CHECK_INPUT}
                  type="radio"
                  name="price"
                  value=""
                  defaultChecked={!request.price}
                />
              }
            >
              <span className="min-w-0">{t('anyPrice')}</span>
            </Choice>
            {bands.map((band) => (
              <Choice
                key={`${band.from}-${band.to}`}
                input={
                  <input
                    className={CHECK_INPUT}
                    type="radio"
                    name="price"
                    value={priceParam(bandRange(band))}
                    defaultChecked={bandChosen(request, band)}
                  />
                }
              >
                <span className="min-w-0">{priceRangeText(bandRange(band), locale)}</span>
                <Count>{band.count}</Count>
              </Choice>
            ))}
          </fieldset>
        ) : null}
        <fieldset className={FILTER_SET}>
          <legend className={FILTER_LEGEND}>{t('availability')}</legend>
          <Choice
            input={
              <input
                className={CHECK_INPUT}
                type="checkbox"
                name="inStock"
                value="true"
                defaultChecked={request.inStock}
              />
            }
          >
            <span className="min-w-0">{t('inStock')}</span>
            <Count>{result.inStock ?? ''}</Count>
          </Choice>
        </fieldset>
        <fieldset className={FILTER_SET}>
          <legend className={FILTER_LEGEND}>{t('dispatch')}</legend>
          <Choice
            input={
              <input
                className={CHECK_INPUT}
                type="radio"
                name="dispatchWithin"
                value=""
                defaultChecked={request.dispatchWithin === null}
              />
            }
          >
            <span className="min-w-0">{t('anyTime')}</span>
          </Choice>
          {dispatchWindows.map((days) => (
            <Choice
              key={days}
              input={
                <input
                  className={CHECK_INPUT}
                  type="radio"
                  name="dispatchWithin"
                  value={days}
                  defaultChecked={request.dispatchWithin === days}
                />
              }
            >
              <span className="min-w-0">{shipsWithinText(days, locale)}</span>
            </Choice>
          ))}
        </fieldset>
        {facets.map((facet) => (
          <fieldset key={facet.key} className={FILTER_SET}>
            <legend className={FILTER_LEGEND}>{facet.label}</legend>
            {facet.values.map((v) => (
              <Choice
                key={v.value}
                input={
                  <input
                    className={CHECK_INPUT}
                    type="checkbox"
                    name={`f.${facet.key}`}
                    value={v.value}
                    defaultChecked={v.selected}
                  />
                }
              >
                <span className="min-w-0 break-words">
                  {facetValueText(facet, v.value, locale)}
                </span>
                <Count>{v.count}</Count>
              </Choice>
            ))}
          </fieldset>
        ))}
        {result.brands.length > 0 ? (
          <fieldset className={FILTER_SET}>
            <legend className={FILTER_LEGEND}>{t('brand')}</legend>
            {result.brands.map((b) => (
              <Choice
                key={b.value}
                input={
                  <input
                    className={CHECK_INPUT}
                    type="checkbox"
                    name="brand"
                    value={b.value}
                    defaultChecked={b.selected}
                  />
                }
              >
                <span className="min-w-0 break-words">{b.value}</span>
                <Count>{b.count}</Count>
              </Choice>
            ))}
          </fieldset>
        ) : null}
      </form>
    </details>
  );
}
