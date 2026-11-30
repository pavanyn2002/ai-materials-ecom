'use client';
// Marking a scene's floor and walls (room-visualiser.md V2): each surface's four corners on the
// photo, top left, top right, bottom right, bottom left of the real surface, with its real size and
// the materials it takes. Click the photo to place the chosen corner (the next corner is chosen
// after it), or type each corner as percentages of the photo: every step works by keyboard. The
// chosen surface's corners are tagged TL, TR, BR, BL on the photo: a rotated order would turn the
// texture. The surfaces post as one JSON field in their order, the order the site draws them in;
// the scene's form holds them, so a refused save keeps what was marked.
// In the admin's look (TF-UI-40): kit buttons and the admin's native fields, each surface a
// bordered block; the corner tags drawn in SVG, so no inline style.
import { useId, useState, type MouseEvent } from 'react';
import {
  CHECK,
  CHECK_BOX,
  FIELD,
  FIELDSET,
  HINT,
  LEGEND,
  OPS_CONTROL,
} from '../../../../../components/ds';
import { Button } from '../../../../../components/kit';
import {
  CORNER_NAMES,
  CORNER_TAGS,
  MATERIALS,
  MAX_SURFACES,
  moveCorner,
  newSurface,
  percent,
  SURFACE_KINDS,
  SURFACE_MM,
  type Material,
  type SceneSurface,
  type SurfaceKind,
} from '../../../../../lib/visualiser';

const COLOURS = ['#d9480f', '#1971c2', '#2f9e44', '#9c36b5', '#e67700', '#0c8599'];

/** A layer over the photo, as large as it, that clicks pass through. */
// i18n-ignore: class names
const OVERLAY = 'pointer-events-none absolute inset-0 size-full overflow-visible';

/** A label over its native control. */
// i18n-ignore: class names
const BOX = 'flex min-w-0 flex-col gap-1.5';

/** A corner's row: its button, then the two percentages. */
// i18n-ignore: class names
const CORNER_ROW = 'grid grid-cols-[7.5rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-1';

export function SurfaceEditor({
  photoUrl,
  surfaces,
  onChange,
}: {
  /** Ops' own link to the photo; null until Media has it. */
  photoUrl: string | null;
  surfaces: readonly SceneSurface[];
  onChange: (next: SceneSurface[]) => void;
}) {
  const uid = useId();
  const [chosen, setChosen] = useState({ surface: 0, corner: 0 });
  const [status, setStatus] = useState('');
  const current = surfaces[chosen.surface];

  const update = (index: number, change: (s: SceneSurface) => SceneSurface) =>
    onChange(surfaces.map((s, i) => (i === index ? change(s) : s)));

  const place = (event: MouseEvent<HTMLDivElement>) => {
    if (!current) return;
    const box = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width;
    const y = (event.clientY - box.top) / box.height;
    update(chosen.surface, (s) => moveCorner(s, chosen.corner, x, y));
    setStatus(
      `${current.label}: ${CORNER_NAMES[chosen.corner]} placed at ${percent(x)}%, ${percent(y)}%.`,
    );
    setChosen({ surface: chosen.surface, corner: (chosen.corner + 1) % 4 });
  };

  const add = (kind: SurfaceKind) => {
    const made = newSurface(
      kind,
      surfaces.map((s) => s.key),
    );
    onChange([...surfaces, made]);
    setChosen({ surface: surfaces.length, corner: 0 });
    setStatus(`${made.label} added. Place its top left corner on the photo.`);
  };

  const remove = (index: number) => {
    onChange(surfaces.filter((_, i) => i !== index));
    setChosen({ surface: 0, corner: 0 });
    setStatus('Surface removed. Save to keep the change.');
  };

  const move = (index: number, delta: -1 | 1) => {
    const next = [...surfaces];
    const [taken] = next.splice(index, 1);
    next.splice(index + delta, 0, taken!);
    onChange(next);
    setStatus(
      `Moved to position ${index + 1 + delta}; later surfaces are drawn over earlier ones.`,
    );
  };

  const toggleMaterial = (index: number, material: Material, on: boolean) =>
    update(index, (s) => ({
      ...s,
      materials: on
        ? SURFACE_KINDS[s.kind].materials.filter((m) => m === material || s.materials.includes(m))
        : s.materials.filter((m) => m !== material),
    }));

  return (
    <fieldset className={FIELDSET}>
      <legend className={LEGEND}>Surfaces</legend>
      <input type="hidden" name="surfaces" value={JSON.stringify(surfaces)} />
      {photoUrl ? (
        <div className="relative max-w-3xl cursor-crosshair" onClick={place} role="presentation">
          <img
            src={photoUrl}
            alt="The room photo with its marked surfaces"
            className="block h-auto w-full rounded-sm"
          />
          <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true" className={OVERLAY}>
            {surfaces.map((s, i) => (
              <polygon
                key={i}
                points={s.corners.map((p) => p.join(',')).join(' ')}
                fill={COLOURS[i % COLOURS.length]}
                fillOpacity={i === chosen.surface ? 0.35 : 0.15}
                stroke={COLOURS[i % COLOURS.length]}
                strokeWidth={0.004}
              />
            ))}
            {current?.corners.map((p, c) => (
              <circle
                key={c}
                cx={p[0]}
                cy={p[1]}
                r={c === chosen.corner ? 0.014 : 0.009}
                fill={c === chosen.corner ? '#fff' : COLOURS[chosen.surface % COLOURS.length]}
                stroke="#000"
                strokeWidth={0.002}
              />
            ))}
          </svg>
          {/* The tags in the photo's own pixels (no viewBox), so the words are never stretched;
              placed by percentages, so no inline style. */}
          <svg aria-hidden="true" className={OVERLAY}>
            {current?.corners.map((p, c) => (
              <text
                key={c}
                x={`${(p[0] ?? 0) * 100}%`}
                y={`${(p[1] ?? 0) * 100}%`}
                dy={-10}
                textAnchor="middle"
                fontSize={11}
                fontWeight={700}
                fill="#fff"
                stroke="rgb(0 0 0 / 70%)"
                strokeWidth={3}
                strokeLinejoin="round"
                paintOrder="stroke"
              >
                {CORNER_TAGS[c]}
              </text>
            ))}
          </svg>
        </div>
      ) : (
        <p className={HINT}>
          The photo is still being processed; reload in a minute to mark its surfaces.
        </p>
      )}
      <p className={HINT} role="status" aria-live="polite">
        {current
          ? `Placing ${current.label}: ${CORNER_NAMES[chosen.corner]}. ${status}`
          : status || 'Add a floor or a wall to mark it.'}
      </p>
      <ol className="flex flex-col gap-4">
        {surfaces.map((s, i) => {
          const id = `${uid}-${i}`;
          const name = s.label || `Surface ${i + 1}`;
          const isChosen = (c: number) => chosen.surface === i && chosen.corner === c;
          return (
            // By place, not key: typing a new key must not remount the fields being typed in.
            <li
              key={i}
              className="flex min-w-0 flex-col gap-4 rounded-control border border-border p-4"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className={BOX}>
                  <label className={FIELD} htmlFor={`${id}-label`}>
                    Label
                  </label>
                  <input
                    id={`${id}-label`}
                    className={OPS_CONTROL}
                    value={s.label}
                    maxLength={40}
                    onChange={(e) => update(i, (x) => ({ ...x, label: e.target.value }))}
                  />
                </div>
                <div className={BOX}>
                  <label className={FIELD} htmlFor={`${id}-key`}>
                    Key
                  </label>
                  <input
                    id={`${id}-key`}
                    className={OPS_CONTROL}
                    value={s.key}
                    pattern="[a-z][a-z0-9_]{0,29}"
                    maxLength={30}
                    onChange={(e) => update(i, (x) => ({ ...x, key: e.target.value }))}
                  />
                </div>
                <div className={BOX}>
                  <label className={FIELD} htmlFor={`${id}-kind`}>
                    Kind
                  </label>
                  <select
                    id={`${id}-kind`}
                    className={OPS_CONTROL}
                    value={s.kind}
                    onChange={(e) => {
                      const kind = e.target.value as SurfaceKind;
                      update(i, (x) => ({
                        ...x,
                        kind,
                        materials: [...SURFACE_KINDS[kind].materials],
                      }));
                    }}
                  >
                    {Object.entries(SURFACE_KINDS).map(([kind, k]) => (
                      <option key={kind} value={kind}>
                        {k.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <fieldset className={FIELDSET}>
                <legend className={LEGEND}>{name}: materials it takes</legend>
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {SURFACE_KINDS[s.kind].materials.map((m) => (
                    <label key={m} className={CHECK}>
                      <input
                        type="checkbox"
                        className={CHECK_BOX}
                        checked={s.materials.includes(m)}
                        onChange={(e) => toggleMaterial(i, m, e.target.checked)}
                      />
                      <span>{MATERIALS[m]}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {(['widthMm', 'heightMm'] as const).map((field) => (
                  <div key={field} className={BOX}>
                    <label className={FIELD} htmlFor={`${id}-${field}`}>
                      {field === 'widthMm' ? 'Real width (mm)' : 'Real height or depth (mm)'}
                    </label>
                    <input
                      id={`${id}-${field}`}
                      className={OPS_CONTROL}
                      type="number"
                      min={SURFACE_MM.min}
                      max={SURFACE_MM.max}
                      step={10}
                      value={s[field]}
                      onChange={(e) =>
                        update(i, (x) => ({ ...x, [field]: Number(e.target.value) }))
                      }
                    />
                  </div>
                ))}
              </div>
              <fieldset className={FIELDSET}>
                <legend className={LEGEND}>
                  {name}: corners, as % of the photo across and down
                </legend>
                <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                  {s.corners.map((p, c) => (
                    <div key={c} className={CORNER_ROW}>
                      <Button
                        variant={isChosen(c) ? 'secondary' : 'ghost'}
                        size="sm"
                        aria-pressed={isChosen(c)}
                        onClick={() => setChosen({ surface: i, corner: c })}
                      >
                        {CORNER_NAMES[c]}
                      </Button>
                      {([0, 1] as const).map((axis) => (
                        <input
                          key={axis}
                          className={OPS_CONTROL}
                          type="number"
                          min={0}
                          max={100}
                          step={0.1}
                          aria-label={`${name}, ${CORNER_NAMES[c]}: % ${axis === 0 ? 'across' : 'down'}`}
                          value={percent(p[axis] ?? 0)}
                          onChange={(e) => {
                            const v = Number(e.target.value) / 100;
                            update(i, (x) =>
                              moveCorner(
                                x,
                                c,
                                axis === 0 ? v : (p[0] ?? 0),
                                axis === 1 ? v : (p[1] ?? 0),
                              ),
                            );
                          }}
                        />
                      ))}
                    </div>
                  ))}
                </div>
              </fieldset>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={i === 0}
                  aria-label={`Move ${name} up`}
                  onClick={() => move(i, -1)}
                >
                  Up
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={i === surfaces.length - 1}
                  aria-label={`Move ${name} down`}
                  onClick={() => move(i, 1)}
                >
                  Down
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove ${name}`}
                  onClick={() => remove(i)}
                >
                  Remove
                </Button>
              </div>
            </li>
          );
        })}
      </ol>
      {surfaces.length < MAX_SURFACES && (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => add('floor')}>
            Add a floor
          </Button>
          <Button variant="secondary" size="sm" onClick={() => add('wall')}>
            Add a wall
          </Button>
        </div>
      )}
    </fieldset>
  );
}
