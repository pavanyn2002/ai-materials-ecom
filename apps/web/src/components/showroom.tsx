// Showroom pieces (ui-direction.md §1, §2) in the site's look (TF-UI-40): material swatches drawn
// as the surfaces they stand for, and the money line, which says where a milestone's money is in
// words and on a track. The swatches' textures are drawn artwork (`swatch--*` in showroom.css:
// gradients no token expresses); their place in a wall is a class, not an inline style. Bundled for
// the browser too (the product card uses the swatch): the money line takes the page's language as a
// prop (R3-02).
import { cn } from '@brand/site-ui';
import { translator, type Locale } from '../i18n/catalogue';
import { publicShowroom } from '../i18n/messages/public-showroom';

export const MATERIALS = [
  'terracotta',
  'marble',
  'oak',
  'terrazzo',
  'slate',
  'sage',
  'travertine',
  'walnut',
  'clay-hex',
] as const;
export type Material = (typeof MATERIALS)[number];

/** A tile's place in a wall (`--i`), which staggers the wall's laying in showroom.css. */
// i18n-ignore: class names
const PLACE = [
  '[--i:0]',
  '[--i:1]',
  '[--i:2]',
  '[--i:3]',
  '[--i:4]',
  '[--i:5]',
  '[--i:6]',
  '[--i:7]',
  '[--i:8]',
] as const;

/** A material, as a tile. Decorative: what it shows is named by the text beside it. */
export function Swatch({ material, index = 0 }: { material: Material; index?: number }) {
  return (
    <span
      className={cn('swatch', `swatch--${material}`, PLACE[index % PLACE.length])}
      aria-hidden="true"
    />
  );
}

/** The hero's wall: nine tiles laid one after another, the way a tiler works a row. */
export function TileWall() {
  return (
    <div
      data-ds
      className="grid grid-cols-3 gap-1.5 rounded-2xl bg-surface-sunken p-1.5 shadow-xl [&>.swatch]:aspect-square [&>.swatch]:rounded-md"
      aria-hidden="true"
    >
      {MATERIALS.map((material, index) => (
        <Swatch key={material} material={material} index={index} />
      ))}
    </div>
  );
}

const STEPS = ['funded', 'held', 'released'] as const;

/** How far the track is filled for each state reached. */
// i18n-ignore: class names
const FILLED = { 1: 'w-0', 2: 'w-1/3', 3: 'w-2/3' } as const;

/**
 * Money in plain words (§1): the sentence first, then the track. `play` fills the track from
 * funded to released once, for the homepage's example; elsewhere it shows the given state.
 */
export function MoneyLine({
  amount,
  sentence,
  reached,
  play = false,
  locale,
}: {
  amount: string;
  sentence: string;
  reached: 1 | 2 | 3;
  play?: boolean;
  locale: Locale;
}) {
  const t = translator(locale, publicShowroom);
  return (
    <figure
      data-ds
      data-play={play ? 'true' : undefined}
      className="flex flex-col gap-1 rounded-2xl border border-border bg-surface px-6 py-5 shadow-xl"
    >
      <p className="font-heading text-2xl font-semibold tracking-tight text-ink">{amount}</p>
      <figcaption className="mb-3 text-sm leading-snug text-ink-muted">{sentence}</figcaption>
      <div className="relative">
        <span
          className="absolute inset-x-[16.67%] top-[5px] h-0.5 rounded-full bg-border"
          aria-hidden="true"
        />
        <span
          className={cn(
            'absolute top-[5px] left-[16.67%] h-0.5 origin-left rounded-full bg-brand',
            FILLED[reached],
            // `track-fill` (showroom.css) grows it from nothing, once, after the page settles.
            play && 'motion-safe:animate-[track-fill_1.8s_ease-in-out_1.5s_both]',
          )}
          aria-hidden="true"
        />
        <ol className="relative grid grid-cols-3 text-xs font-semibold tracking-wide text-ink-muted uppercase">
          {STEPS.map((step, index) => (
            <li
              key={step}
              data-done={index < reached ? 'true' : undefined}
              className="flex flex-col items-center gap-2 data-[done=true]:text-brand-ink"
            >
              <span
                className={cn(
                  'size-3 rounded-full border-2',
                  index < reached
                    ? 'border-brand bg-brand ring-4 ring-brand-soft'
                    : 'border-border-strong bg-surface',
                )}
                aria-hidden="true"
              />
              {t(step)}
            </li>
          ))}
        </ol>
      </div>
    </figure>
  );
}
