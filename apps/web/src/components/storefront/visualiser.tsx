'use client';
// The room visualiser (docs/design/room-visualiser.md §1, §5): a preset room with its products laid
// on the floor and walls at their real scale, drawn on a canvas in the browser (U10). The shopper
// picks a room, picks what goes on each surface (a product, or one of its variants with its own
// texture), and saves the one in view (with the SKU the page or board asked for, unless a variant
// with its own look is shown) to a board through the shop's save action. Fetched only when
// opened (V7). Every control is a native radio, select or button; the picture is described in
// words, and each surface exposes its repeat (V5) as data attributes. A signed-in customer may
// also use a photo of their own room (own-photo-visualiser.md): marked, it is one more room here,
// saved to a board as laid; where the browser supports WebXR, the floor's product can be seen in AR.
// In the site's look (TF-UI-40): its own `data-ds` root; `data-slot="visualiser-stage"` is the
// picture's stable hook.
import { cn } from '@brand/site-ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { saveOwnRoom } from '../../app/actions/own-rooms';
import { saveToBoard } from '../../app/actions/storefront';
import { useLocale, useT } from '../../i18n/client';
import { discoverVisualiser } from '../../i18n/messages/discover-visualiser';
import { layoutEntries, ownScene, type OwnRoom } from '../../lib/visualiser/own-room';
import {
  cornersInPixels,
  failureReason,
  hexRgb,
  mipChain,
  NO_CANVAS,
  paintSurface,
  type DrawFailure,
  type Pixels,
} from '../../lib/visualiser/render';
import {
  choiceOf,
  describe,
  fillLayout,
  inView,
  lay,
  optionsFor,
  optionValue,
  placed,
  repeatText,
  scenePhotoPath,
  texturePath,
  type Asked,
  type Layout,
  type Scene,
  type VisualProduct,
} from '../../lib/visualiser/scene';
import { CONTROL, cta, FIELDSET, HINT, LEGEND } from '../ds/styles';
import { ArPreview } from './ar-preview';
import { BoardFields } from './board-fields';
import { LINK_BUTTON } from './shop-ds';
import { OwnRoomPanel } from './own-room';
import type { BoardChoice } from './save-to-board';

/** A save to a board: its fields side by side as they fit, the button at their foot. */
// i18n-ignore: class names
const SAVE_FORM = 'flex min-w-0 flex-wrap items-end gap-3';

/** A room to choose: its picture and name, the chosen one in the brand's colour. */
// i18n-ignore: class names
const ROOM_CHOICE =
  'border-border text-ink hover:border-border-strong has-checked:border-brand has-checked:bg-brand-soft has-checked:text-brand-ink has-focus-visible:ring-focus-ring flex min-h-10 cursor-pointer flex-col items-start gap-1.5 rounded-xl border p-2 text-sm has-checked:font-semibold has-focus-visible:ring-3';

/** A surface: its name, what lies on it, and its scale; one column on a phone. */
// i18n-ignore: class names
const SURFACE_ROW =
  'text-ink grid min-w-0 grid-cols-1 gap-1.5 text-sm font-semibold sm:grid-cols-[minmax(6rem,auto)_minmax(0,1fr)] sm:items-center sm:gap-x-3';

/** The photo is drawn at most this wide, and a texture at most this size each way. */
const MAX_PHOTO_PX = 1280;
const MAX_TEXTURE_PX = 1024;

export interface VisualiserProps {
  scenes: readonly Scene[];
  products: readonly VisualProduct[];
  /** The product page's product (its slug), laid first; null on a board (its first product). */
  current: string | null;
  /** The SKU the product page or each board item asked for, by slug: what a save posts. */
  asked: Asked;
  /** The customer's boards; null for a guest (saved on this device). */
  boards: readonly BoardChoice[] | null;
  /** Where the save action comes back to. */
  returnTo: string;
  /** The customer's own rooms to show (a board's saved ones); none elsewhere. */
  ownRooms?: readonly OwnRoom[] | undefined;
}

type DrawState = 'loading' | 'ready' | 'failed';

/** An image the canvas may read: CORS-enabled, so the canvas is not tainted. */
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`could not load ${src}`));
    image.src = src;
  });
}

/** The image's pixels at most `max` wide (and `max` tall for a texture); throws when tainted. */
function pixelsOf(image: HTMLImageElement, maxWidth: number, maxHeight = Infinity): Pixels {
  const scale = Math.min(1, maxWidth / image.naturalWidth, maxHeight / image.naturalHeight);
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error(NO_CANVAS);
  context.drawImage(image, 0, 0, width, height);
  return { width, height, data: context.getImageData(0, 0, width, height).data };
}

/** The layout carried to another room: what fits there stays, else the room is filled afresh. */
function carried(layout: Layout, scene: Scene | undefined, props: VisualiserProps): Layout {
  if (!scene) return {};
  const kept = scene.surfaces.reduce<Layout>(
    (next, surface) =>
      layout[surface.key] &&
      optionsFor(surface, props.products).some((o) => o.value === optionValue(layout[surface.key]!))
        ? lay(next, surface.key, layout[surface.key]!)
        : next,
    {},
  );
  if (Object.keys(kept).length > 0) return kept;
  return fillLayout(scene, props.products, props.asked, props.current);
}

/** A saved own room's layout, as the visualiser lays it: what is still on sale here. */
function savedLayout(room: OwnRoom, scene: Scene, props: VisualiserProps): Layout | null {
  const laid = room.layout.reduce<Layout>((layout, entry) => {
    const product = props.products.find((p) => p.slug === entry.productSlug);
    const fits = scene.surfaces.some((s) => s.key === entry.surfaceKey);
    return product && fits
      ? lay(layout, entry.surfaceKey, { slug: product.slug, sku: entry.sku, save: entry.sku })
      : layout;
  }, {});
  return Object.keys(laid).length > 0 ? laid : null;
}

export function Visualiser(props: VisualiserProps & { onClose: () => void }) {
  const { scenes, products, asked, boards, returnTo, onClose } = props;
  const t = useT(discoverVisualiser);
  const locale = useLocale();
  const [own, setOwn] = useState<readonly OwnRoom[]>(props.ownRooms ?? []);
  const ownScenes = useMemo(
    () => own.flatMap((room, i) => ownScene(room, i, locale) ?? []),
    [own, locale],
  );
  const allScenes = useMemo(() => [...ownScenes, ...scenes], [ownScenes, scenes]);
  const [sceneId, setSceneId] = useState(allScenes[0]?.id ?? '');
  const scene: Scene | undefined = allScenes.find((s) => s.id === sceneId) ?? allScenes[0];
  const ownRoom = scene?.own ? own.find((r) => r.id === scene.id) : undefined;
  const [layout, setLayout] = useState<Layout>(() => {
    const first = own[0];
    const opened = first && scene?.id === first.id ? savedLayout(first, scene, props) : null;
    return opened ?? carried({}, scene, props);
  });
  /** The surface the shopper last laid a product on; what a save posts while it still shows one. */
  const [lastSurface, setLastSurface] = useState<string | null>(null);
  /** Marking a new photo (or this room's floor again); straight away when there is no room. */
  const [marking, setMarking] = useState<'new' | 'again' | null>(scene || !boards ? null : 'new');
  const [state, setState] = useState<DrawState>('loading');
  const [reason, setReason] = useState<DrawFailure | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const region = useRef<HTMLElement>(null);
  const images = useRef(new Map<string, Promise<HTMLImageElement>>());
  const mips = useRef(new Map<string, Pixels[]>());
  const rows = useMemo(
    () => (scene ? placed(scene, layout, products) : []),
    [scene, layout, products],
  );

  const image = (src: string) => {
    let found = images.current.get(src);
    if (!found) {
      found = loadImage(src);
      found.catch(() => images.current.delete(src));
      images.current.set(src, found);
    }
    return found;
  };

  /** A texture's mip chain, made once per image. */
  const mipsOf = async (src: string) => {
    const made = mips.current.get(src);
    if (made) return made;
    const chain = mipChain(pixelsOf(await image(src), MAX_TEXTURE_PX, MAX_TEXTURE_PX));
    mips.current.set(src, chain);
    return chain;
  };

  // Focus comes into the visualiser when it opens.
  useEffect(() => {
    region.current?.focus();
  }, []);

  // Redrawn whenever the room or what is laid changes; a later draw supersedes an earlier one. The
  // photo and textures come through the site's relay (same origin), so the canvas is never tainted.
  useEffect(() => {
    if (!scene) return;
    let current = true;
    let stage: 'photo' | 'texture' = 'photo';
    setState('loading');
    setReason(null);
    (async () => {
      const photo = pixelsOf(await image(scenePhotoPath(scene)), MAX_PHOTO_PX);
      const out: Pixels = { ...photo, data: new Uint8ClampedArray(photo.data) };
      stage = 'texture';
      for (const row of rows) {
        if (!row.texture || !row.product) continue;
        const corners = cornersInPixels(row.surface.corners, photo.width, photo.height);
        if (row.texture.image && row.repeat) {
          const chain = await mipsOf(texturePath(row.product.slug, row.texture.sku));
          paintSurface(out, photo, corners, {
            kind: 'texture',
            mips: chain,
            repeatX: row.repeat.across,
            repeatY: row.repeat.down,
          });
        } else if (row.texture.colour) {
          paintSurface(out, photo, corners, { kind: 'colour', rgb: hexRgb(row.texture.colour) });
        }
      }
      const target = canvas.current;
      const context = target?.getContext('2d');
      if (!current || !target || !context) return;
      target.width = out.width;
      target.height = out.height;
      const frame = context.createImageData(out.width, out.height);
      frame.data.set(out.data);
      context.putImageData(frame, 0, 0);
      setState('ready');
    })().catch((error: unknown) => {
      if (!current) return;
      setState('failed');
      setReason(failureReason(error, stage));
    });
    return () => {
      current = false;
    };
    // `image` and `mipsOf` only read refs, so the room and the layout are what redraw.
  }, [scene, rows]);

  /** Shows a room: a saved own room as it was saved, else what fits carried over. */
  const show = (next: Scene, rooms: readonly OwnRoom[] = own) => {
    setSceneId(next.id);
    const saved = rooms.find((r) => r.id === next.id);
    setLayout((saved && savedLayout(saved, next, props)) ?? carried(layout, next, props));
    setLastSurface(null);
  };

  const chooseScene = (id: string) => {
    const next = allScenes.find((s) => s.id === id);
    if (next) show(next);
  };

  /** A photo marked: it joins (or replaces) the customer's rooms and is shown at once. */
  const marked = (room: OwnRoom) => {
    const rooms = own.some((r) => r.id === room.id)
      ? own.map((r) => (r.id === room.id ? room : r))
      : [room, ...own];
    setOwn(rooms);
    setMarking(null);
    const next = ownScene(
      room,
      rooms.findIndex((r) => r.id === room.id),
      locale,
    );
    if (next) show(next, rooms);
  };

  /** A photo deleted: its room leaves the visualiser. */
  const deleted = (roomId: string) => {
    const rooms = own.filter((r) => r.id !== roomId);
    setOwn(rooms);
    setMarking(null);
    if (sceneId !== roomId) return;
    const next = rooms.flatMap((r, i) => ownScene(r, i, locale) ?? [])[0] ?? scenes[0];
    if (next) show(next, rooms);
    else setSceneId('');
  };

  const choose = (surfaceKey: string, value: string) => {
    const choice = choiceOf(value, products, asked);
    setLayout(lay(layout, surfaceKey, choice));
    if (choice) setLastSurface(surfaceKey);
  };

  // What the save button saves: only ever a product the room shows now (§1).
  const saving = inView(rows, layout, lastSurface);
  const savingProduct = saving ? products.find((p) => p.slug === saving.slug) : undefined;
  // The customer's own room is saved whole, with what it shows now (R5).
  const shown: Layout = Object.fromEntries(
    rows.flatMap((r) => {
      const choice = layout[r.surface.key];
      return r.product && choice ? [[r.surface.key, choice] as const] : [];
    }),
  );
  // The floor's product, for AR: an image laid at its real size (R7).
  const floor = rows.find((r) => r.surface.kind === 'floor' && r.product && r.texture?.image);
  const arTexture = floor?.texture;

  return (
    <section
      ref={region}
      tabIndex={-1}
      data-ds
      className="flex min-w-0 flex-col gap-4 rounded-container border border-border bg-surface p-4 shadow-raised outline-none focus-visible:ring-3 focus-visible:ring-focus-ring sm:p-6"
      aria-labelledby="visualiser-title"
      data-scene={scene?.id ?? ''}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2
          id="visualiser-title"
          className="font-heading text-xl leading-snug font-semibold text-ink sm:text-2xl"
        >
          {t('title')}
        </h2>
        <button type="button" className={LINK_BUTTON} onClick={onClose}>
          {t('close')}
        </button>
      </div>
      {allScenes.length > 1 ? (
        <fieldset className={FIELDSET}>
          <legend className={LEGEND}>{t('room')}</legend>
          <div className="flex flex-wrap gap-3">
            {allScenes.map((s) => (
              <label key={s.id} className={ROOM_CHOICE}>
                {s.image.thumb ? (
                  <img
                    src={s.image.thumb}
                    alt=""
                    width={96}
                    height={64}
                    loading="lazy"
                    className="h-16 w-24 rounded-lg object-cover"
                  />
                ) : null}
                <span className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="visualiser-room"
                    value={s.id}
                    checked={s.id === scene?.id}
                    onChange={() => chooseScene(s.id)}
                    className="size-4 shrink-0 accent-brand"
                  />
                  <span>{s.name}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : scene ? (
        <p className="font-semibold text-ink">{scene.name}</p>
      ) : null}
      {!boards ? (
        <p className={HINT}>{t('signIn')}</p>
      ) : marking ? (
        <OwnRoomPanel
          key={marking === 'again' ? (ownRoom?.id ?? 'again') : 'new'}
          existing={marking === 'again' ? (ownRoom ?? null) : null}
          onMarked={marked}
          onDeleted={deleted}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={cta('outline', 'md')} onClick={() => setMarking('new')}>
            {t('usePhoto')}
          </button>
          {ownRoom ? (
            <button type="button" className={LINK_BUTTON} onClick={() => setMarking('again')}>
              {t('markAgain')}
            </button>
          ) : null}
        </div>
      )}
      {scene ? (
        <>
          <div
            data-slot="visualiser-stage"
            data-state={state}
            data-reason={reason ?? undefined}
            className="group overflow-hidden rounded-xl bg-surface-sunken"
          >
            <canvas
              ref={canvas}
              className="block h-auto w-full transition-opacity duration-150 ease-out group-data-[state=loading]:opacity-60 motion-reduce:transition-none"
              role="img"
              aria-label={describe(scene, rows, locale)}
              width={MAX_PHOTO_PX}
              height={Math.round((MAX_PHOTO_PX * 2) / 3)}
            />
          </div>
          <p className="min-h-5 text-sm text-ink-muted" role="status" aria-live="polite">
            {state === 'loading' ? t('laying') : state === 'failed' ? t('failed') : ''}
          </p>
          <ul className="flex flex-col gap-4" aria-label={t('surfaces')}>
            {rows.map(({ surface, product, texture, repeat }) => {
              const id = `visualiser-${surface.key}`;
              const options = optionsFor(surface, products);
              const chosen = layout[surface.key];
              return (
                <li
                  key={surface.key}
                  className={SURFACE_ROW}
                  data-surface={surface.key}
                  data-product={product?.slug ?? ''}
                  data-sku={texture?.sku ?? ''}
                  data-tiles-across={repeat ? repeatText(repeat.across) : ''}
                  data-tiles-down={repeat ? repeatText(repeat.down) : ''}
                >
                  <label htmlFor={id}>{surface.label}</label>
                  <select
                    id={id}
                    value={chosen && product ? optionValue(chosen) : ''}
                    onChange={(event) => choose(surface.key, event.target.value)}
                    className={cn(CONTROL, 'font-normal')}
                  >
                    <option value="">{t('asPhotographed')}</option>
                    {options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <span className="font-normal text-ink-muted sm:col-start-2">
                    {options.length === 0
                      ? t('nothingSuits')
                      : repeat && texture
                        ? t('repeat', {
                            across: repeatText(repeat.across),
                            down: repeatText(repeat.down),
                            width: texture.widthMm,
                            height: texture.heightMm,
                          })
                        : texture
                          ? t('painted')
                          : t('sizeMetres', {
                              width: (surface.widthMm / 1000).toFixed(1),
                              height: (surface.heightMm / 1000).toFixed(1),
                            })}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
      {floor?.product && arTexture?.widthMm && arTexture.heightMm ? (
        <ArPreview
          textureSrc={texturePath(floor.product.slug, arTexture.sku)}
          widthMm={arTexture.widthMm}
          heightMm={arTexture.heightMm}
          title={floor.product.title}
        />
      ) : null}
      {scene?.own && boards && Object.keys(shown).length > 0 ? (
        <form action={saveOwnRoom} className={SAVE_FORM}>
          <input type="hidden" name="roomId" value={scene.id} />
          <input type="hidden" name="layout" value={JSON.stringify(layoutEntries(shown))} />
          <input type="hidden" name="returnTo" value={returnTo} />
          <BoardFields boards={boards} prefix="visualiser-room" locale={locale} />
          <button type="submit" className={cta('brand', 'md')}>
            {t('saveRoom')}
          </button>
        </form>
      ) : !scene?.own && saving && savingProduct ? (
        <form action={saveToBoard} className={SAVE_FORM}>
          <input type="hidden" name="productId" value={savingProduct.id} />
          <input type="hidden" name="productSlug" value={saving.slug} />
          <input type="hidden" name="sku" value={saving.save ?? ''} />
          <input type="hidden" name="returnTo" value={returnTo} />
          {boards ? (
            <BoardFields boards={boards} prefix="visualiser" locale={locale} />
          ) : (
            <input type="hidden" name="boardId" value="guest" />
          )}
          <button type="submit" className={cta('brand', 'md')}>
            {t('saveProduct', { title: savingProduct.title })}
          </button>
        </form>
      ) : null}
    </section>
  );
}
