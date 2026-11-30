'use client';
// "Use a photo of your room" (docs/design/own-photo-visualiser.md §5): the signed-in customer takes
// or chooses a photo, it goes up through the site's own upload route as their private room photo,
// and while Media processes it the segmentation provider may find the floor. The customer then
// marks the floor's four corners on the photo (or keeps the ones found; or types them as
// percentages), gives its real width and depth, and the room joins the visualiser as a scene: the
// marked floor is its perspective, the sizes its scale. Every control is native and labelled. In
// the site's look (TF-UI-40): its own `data-ds` root; `data-slot="own-room-mark"` is the marking's
// stable hook.
import { cn, Disclosure } from '@brand/site-ui';
import { useEffect, useRef, useState } from 'react';
import {
  createOwnRoom,
  deleteOwnRoom,
  markOwnRoom,
  readOwnRoom,
} from '../../app/actions/own-rooms';
import { hasKey } from '../../i18n/catalogue';
import { useLocale, useT } from '../../i18n/client';
import { discoverOwnRoom } from '../../i18n/messages/discover-own-room';
import { PhotoRefused, uploadPhoto } from '../../lib/account/photo-upload';
import {
  DEFAULT_WALL_MM,
  finding,
  floorSurface,
  foundFloor,
  markProblem,
  markProblemText,
  ownPhotoPath,
  pointOn,
  wallSurface,
  type MarkProblem,
  type OwnRoom,
  type Point,
} from '../../lib/visualiser/own-room';
import { CHECK, CHECK_BOX, CONTROL, cta, FIELD, FIELDSET, HINT, LEGEND } from '../ds/styles';
import { LINK_BUTTON } from './shop-ds';

/** How often the page asks whether the photo is processed and its surfaces found. */
const POLL_MS = 1500;
/** How long it keeps asking before saying the photo is slow (a minute and a half). */
const POLL_LIMIT = 60;

type Phase = 'start' | 'uploading' | 'processing' | 'marking' | 'saving';
type Slots = readonly (Point | null)[];

const EMPTY: Slots = [null, null, null, null];
const CORNER_KEYS = ['corner1', 'corner2', 'corner3', 'corner4'] as const;

/** A photo picker: the hidden file input's label, shown as a button with its focus ring. */
// i18n-ignore: class names
const PICK = cn(
  cta('outline', 'md'),
  'has-focus-visible:ring-focus-ring has-disabled:cursor-not-allowed has-disabled:opacity-50 has-focus-visible:ring-3',
);

/** A size in millimetres: its words above, the field below, side by side as they fit. */
// i18n-ignore: class names
const SIZE_FIELD = cn(FIELD, 'flex-[1_1_12rem]');

/** What went wrong, kept as a code and worded when shown (in the reader's language). */
type Failure = { failure: string } | { problem: MarkProblem };

/** The floor's corners as marked so far, in the order clicked (slots fill first to last). */
const filled = (slots: Slots): Point[] => slots.filter((p): p is Point => p !== null);
const slotsOf = (points: readonly Point[]): Slots => EMPTY.map((_, i) => points[i] ?? null);
const percent = (n: number | undefined) =>
  n === undefined ? '' : String(Math.round(n * 1000) / 10);

export interface OwnRoomPanelProps {
  /** A room to mark again; none to start from a new photo. */
  existing?: OwnRoom | null;
  onMarked: (room: OwnRoom) => void;
  onDeleted: (roomId: string) => void;
}

export function OwnRoomPanel({ existing = null, onMarked, onDeleted }: OwnRoomPanelProps) {
  const t = useT(discoverOwnRoom);
  const locale = useLocale();
  const [phase, setPhase] = useState<Phase>(existing ? 'marking' : 'start');
  const [room, setRoom] = useState<OwnRoom | null>(existing);
  const startFloor = existing?.surfaces.find((s) => s.kind === 'floor');
  const [slots, setSlots] = useState<Slots>(() =>
    startFloor ? slotsOf(startFloor.corners.map(([x, y]) => [x!, y!] as Point)) : EMPTY,
  );
  const [touched, setTouched] = useState(Boolean(startFloor));
  const [widthMm, setWidthMm] = useState(startFloor ? String(startFloor.widthMm) : '');
  const [depthMm, setDepthMm] = useState(startFloor ? String(startFloor.heightMm) : '');
  const [wallMm, setWallMm] = useState(String(DEFAULT_WALL_MM));
  const [useWall, setUseWall] = useState(true);
  const [error, setError] = useState<Failure | null>(null);
  const polls = useRef(0);
  const failureText = (code: string) => {
    const key = `failure_${code}`;
    return hasKey(discoverOwnRoom, key) ? t(key) : t('failed');
  };
  const errorText = (shown: Failure) =>
    'problem' in shown ? markProblemText(shown.problem, locale) : failureText(shown.failure);

  // While the photo is processed or its surfaces are being found, ask again every moment.
  useEffect(() => {
    if (!room || (phase !== 'processing' && !(phase === 'marking' && finding(room)))) return;
    if (polls.current >= POLL_LIMIT) {
      if (phase === 'processing') setError({ failure: 'slow' });
      return;
    }
    const timer = setTimeout(async () => {
      polls.current += 1;
      const read = await readOwnRoom(room.id);
      if (!read.ok) return setError({ failure: read.code });
      setRoom(read.room);
      if (read.room.photo.ready && phase === 'processing') setPhase('marking');
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [room, phase]);

  // The floor the provider found starts the marking, unless the customer has begun.
  const found = room ? foundFloor(room) : [];
  useEffect(() => {
    if (!touched && found.length === 4) setSlots(slotsOf(found));
    // `found` is derived from `room`; the room's answer is what changes it.
  }, [room, touched]);

  const points = filled(slots);
  const wall = room ? wallSurface(room, Number(widthMm), Number(wallMm), locale) : null;

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setPhase('uploading');
    try {
      const mediaId = await uploadPhoto(file, fetch, 'room_photo');
      const made = await createOwnRoom(mediaId);
      if (!made.ok) throw new PhotoRefused(made.code);
      polls.current = 0;
      setRoom(made.room);
      setTouched(false);
      setSlots(EMPTY);
      setPhase(made.room.photo.ready ? 'marking' : 'processing');
    } catch (failure) {
      setError({ failure: failure instanceof PhotoRefused ? failure.code : 'failed' });
      setPhase('start');
    }
  };

  const mark = (point: Point) => {
    setTouched(true);
    const at = slots.indexOf(null);
    if (at >= 0) setSlots(slots.map((p, i) => (i === at ? point : p)));
  };

  const typed = (corner: number, axis: 0 | 1, value: string) => {
    setTouched(true);
    const n = Number(value) / 100;
    if (!Number.isFinite(n) || n < 0 || n > 1) return;
    setSlots(
      slots.map((p, i) => {
        if (i !== corner) return p;
        const next: Point = p ? [p[0], p[1]] : [0.5, 0.5];
        next[axis] = n;
        return next;
      }),
    );
  };

  const lay = async () => {
    if (!room) return;
    const problem = markProblem(points, Number(widthMm), Number(depthMm));
    if (problem) return setError({ problem });
    const floor = floorSurface(points, Number(widthMm), Number(depthMm), locale);
    const surfaces = useWall && wall ? [floor, wall] : [floor];
    setError(null);
    setPhase('saving');
    const marked = await markOwnRoom(room.id, surfaces);
    if (!marked.ok) {
      setError({ failure: marked.code });
      return setPhase('marking');
    }
    setRoom(marked.room);
    setPhase('marking');
    onMarked(marked.room);
  };

  const remove = async () => {
    if (!room) return;
    if (await deleteOwnRoom(room.id)) {
      onDeleted(room.id);
      setRoom(null);
      setSlots(EMPTY);
      setPhase('start');
    } else setError({ failure: 'failed' });
  };

  return (
    <section
      data-ds
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-dashed border-border-strong bg-surface-sunken p-4"
      aria-labelledby="own-room-title"
    >
      <h3 id="own-room-title" className="font-heading text-lg font-semibold text-ink">
        {t('title')}
      </h3>
      {phase === 'start' || phase === 'uploading' ? (
        <>
          <p className={HINT}>{t('privacy')}</p>
          <div className="flex flex-wrap items-center gap-3">
            <label className={PICK}>
              {t('takePhoto')}
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="sr-only"
                disabled={phase === 'uploading'}
                onChange={(event) => void upload(event.target.files?.[0])}
              />
            </label>
            <label className={PICK}>
              {t('choosePhoto')}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/heic"
                className="sr-only"
                disabled={phase === 'uploading'}
                onChange={(event) => void upload(event.target.files?.[0])}
              />
            </label>
          </div>
        </>
      ) : null}
      {room && phase !== 'start' && phase !== 'uploading' && phase !== 'processing' ? (
        <div
          data-slot="own-room-mark"
          data-corners={points.length}
          className="flex min-w-0 flex-col gap-3"
        >
          <p id="own-room-how" className="text-sm text-ink">
            {found.length === 4 && !touched ? t('foundFloor') : t('tapCorners')}{' '}
            {t('marked', { n: points.length })}
          </p>
          <button
            type="button"
            className="relative block w-full cursor-crosshair overflow-hidden rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-focus-ring [&>img]:w-full"
            aria-describedby="own-room-how"
            aria-label={t('photoLabel')}
            onClick={(event) =>
              mark(
                pointOn(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY),
              )
            }
          >
            <img src={ownPhotoPath(room.id)} alt="" />
            <svg
              viewBox="0 0 1 1"
              preserveAspectRatio="none"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 size-full"
            >
              {points.length === 4 ? (
                <polygon
                  points={points.map(([x, y]) => `${x},${y}`).join(' ')}
                  strokeWidth={0.004}
                  className="fill-signal/20 stroke-signal"
                />
              ) : null}
              {points.map(([x, y], i) => (
                <circle
                  key={i}
                  cx={x}
                  cy={y}
                  r={0.012}
                  strokeWidth={0.004}
                  className="fill-signal stroke-surface"
                />
              ))}
            </svg>
          </button>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <button
              type="button"
              className={LINK_BUTTON}
              onClick={() => {
                setTouched(true);
                setSlots(EMPTY);
              }}
            >
              {t('restartCorners')}
            </button>
            {found.length === 4 ? (
              <button
                type="button"
                className={LINK_BUTTON}
                onClick={() => {
                  setTouched(true);
                  setSlots(slotsOf(found));
                }}
              >
                {t('useFound')}
              </button>
            ) : null}
          </div>
          <Disclosure summary={t('percentages')}>
            {CORNER_KEYS.map((corner, i) => (
              <fieldset key={corner} className={FIELDSET}>
                <legend className={LEGEND}>{t(corner)}</legend>
                <div className="flex flex-wrap gap-3">
                  <label className={FIELD}>
                    {t('across')}
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={0.1}
                      value={percent(slots[i]?.[0])}
                      onChange={(event) => typed(i, 0, event.target.value)}
                      className={cn(CONTROL, 'w-28')}
                    />
                  </label>
                  <label className={FIELD}>
                    {t('down')}
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={0.1}
                      value={percent(slots[i]?.[1])}
                      onChange={(event) => typed(i, 1, event.target.value)}
                      className={cn(CONTROL, 'w-28')}
                    />
                  </label>
                </div>
              </fieldset>
            ))}
          </Disclosure>
          <div className="flex min-w-0 flex-wrap items-end gap-3">
            <div className={SIZE_FIELD}>
              <label htmlFor="own-room-width">{t('floorWidth')}</label>
              <input
                id="own-room-width"
                type="number"
                inputMode="numeric"
                min={500}
                max={30000}
                value={widthMm}
                onChange={(event) => setWidthMm(event.target.value)}
                className={CONTROL}
              />
            </div>
            <div className={SIZE_FIELD}>
              <label htmlFor="own-room-depth">{t('floorDepth')}</label>
              <input
                id="own-room-depth"
                type="number"
                inputMode="numeric"
                min={500}
                max={30000}
                value={depthMm}
                onChange={(event) => setDepthMm(event.target.value)}
                className={CONTROL}
              />
            </div>
            {wall ? (
              <>
                <label className={cn(CHECK, 'min-h-11 items-center')}>
                  <input
                    type="checkbox"
                    checked={useWall}
                    onChange={(event) => setUseWall(event.target.checked)}
                    className={cn(CHECK_BOX, 'mt-0')}
                  />
                  {t('alsoWall')}
                </label>
                <div className={SIZE_FIELD}>
                  <label htmlFor="own-room-wall">{t('wallHeight')}</label>
                  <input
                    id="own-room-wall"
                    type="number"
                    inputMode="numeric"
                    min={500}
                    max={30000}
                    value={wallMm}
                    onChange={(event) => setWallMm(event.target.value)}
                    className={CONTROL}
                  />
                </div>
              </>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <button
              type="button"
              className={cta('brand', 'md')}
              disabled={phase === 'saving'}
              onClick={() => void lay()}
            >
              {t('layIt')}
            </button>
            <button type="button" className={LINK_BUTTON} onClick={() => void remove()}>
              {t('deletePhoto')}
            </button>
          </div>
        </div>
      ) : null}
      <p className="min-h-5 text-sm text-ink-muted" role="status" aria-live="polite">
        {error
          ? errorText(error)
          : phase === 'uploading'
            ? t('uploading')
            : phase === 'processing'
              ? t('preparing')
              : phase === 'saving'
                ? t('laying')
                : room && finding(room) && phase === 'marking'
                  ? t('looking')
                  : ''}
      </p>
    </section>
  );
}
