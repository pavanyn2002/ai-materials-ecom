// The homepage's hero (docs/design/re-skin.md, "Landing pages"): the city, the title (the CMS's,
// else ours), the line under it, the service search and the two calls to action, then the facts
// the page read (only those above zero). Beside it, an example project's money line: three
// milestones, each with its state and its paid in → held → released track, on a solid ruled panel
// under a strip of the materials. The example is decorative (the words say it again in "How
// payment works"), so it is hidden from screen readers. No glass, no gradient: the surfaces are
// the tokens' own, so the palette follows the brand. Without Projects (editions.md §4.4) the hero
// says what the shop does (its own title and line) above its facts: the service search, the calls
// to action and the example go.
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import { publicHome } from '../../i18n/messages/public-home';
import { requestLocale, serverHref, serverT } from '../../i18n/server';
import type { HomeFact, HomeFactKey } from '../../lib/home';
import { COLUMN, Eyebrow, cta } from '../public/sections';
import { ServiceSearch } from '../public/service-search';
import { MATERIALS, Swatch } from '../showroom';

const FACT_LABEL = {
  services: 'factServices',
  cities: 'factCities',
  categories: 'factCategories',
  quickJobs: 'factQuickJobs',
} as const satisfies Record<HomeFactKey, string>;

type ExampleState = 'stateReleased' | 'stateHeld' | 'stateNext';

/** The example's milestones: how far along the track each one's money is (0 to 3). */
const EXAMPLE = [
  { title: 'exampleM1', note: 'exampleM1Note', state: 'stateReleased', reached: 3 },
  { title: 'exampleM2', note: 'exampleM2Note', state: 'stateHeld', reached: 2 },
  { title: 'exampleM3', note: 'exampleM3Note', state: 'stateNext', reached: 0 },
] as const satisfies readonly {
  title: string;
  note: string;
  state: ExampleState;
  reached: number;
}[];

const TRACK = ['trackPaid', 'trackHeld', 'trackReleased'] as const;

// i18n-ignore: class names
const STATE_TONE: Record<ExampleState, string> = {
  stateReleased: 'bg-success-bg text-success-fg',
  stateHeld: 'bg-highlight-soft text-highlight-ink',
  stateNext: 'bg-surface-sunken text-ink-muted',
};

/** The facts the page read, as a ruled row of large numbers; nothing when there are none. */
export function HomeFacts({ facts }: { facts: readonly HomeFact[] }) {
  if (facts.length === 0) return null;
  const t = serverT(publicHome);
  const number = new Intl.NumberFormat(`${requestLocale()}-IN`);
  return (
    <dl
      aria-label={t('factsLabel')}
      className="flex flex-wrap gap-x-10 gap-y-5 border-t border-border pt-6"
    >
      {facts.map((fact) => (
        <div key={fact.key} className="flex flex-col-reverse gap-1">
          <dt className="text-sm text-ink-muted">{t(FACT_LABEL[fact.key], { n: fact.count })}</dt>
          <dd className="font-heading text-3xl font-bold tracking-tight text-ink tabular-nums">
            {number.format(fact.count)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** One milestone's money: paid in, held, released, filled as far as it has reached. */
function MoneyTrack({ reached }: { reached: number }) {
  const t = serverT(publicHome);
  return (
    <ol className="grid grid-cols-3 gap-1.5">
      {TRACK.map((step, index) => (
        <li key={step} className="flex flex-col gap-1">
          <span
            className={cn(
              'block h-1.5 rounded-full',
              index < reached ? 'bg-brand' : 'bg-surface-sunken',
            )}
          />
          <span className="text-[11px] text-ink-subtle">{t(step)}</span>
        </li>
      ))}
    </ol>
  );
}

/** The decorative example project beside the hero's words. */
export function ExampleProject() {
  const t = serverT(publicHome);
  return (
    <div aria-hidden="true" className="flex min-w-0 flex-col gap-3 self-center">
      <div className="grid grid-cols-6 gap-1.5 [&>.swatch]:block [&>.swatch]:aspect-square [&>.swatch]:rounded-control">
        {MATERIALS.slice(0, 6).map((material, index) => (
          <Swatch key={material} material={material} index={index} />
        ))}
      </div>
      <div className="rounded-container border border-border-strong bg-surface shadow-raised">
        <p className="border-b border-border px-5 py-3 text-xs font-semibold tracking-[0.14em] text-ink-muted uppercase">
          {t('exampleLabel')}
        </p>
        <ol className="divide-y divide-border">
          {EXAMPLE.map((milestone, index) => (
            <li key={milestone.title} className="flex flex-col gap-2 px-5 py-4">
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-sm font-semibold text-ink">
                  <span className="mr-2 text-ink-subtle tabular-nums">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  {t(milestone.title)}
                </p>
                <span
                  className={cn(
                    'shrink-0 rounded-control px-2 py-0.5 text-xs font-semibold',
                    STATE_TONE[milestone.state],
                  )}
                >
                  {t(milestone.state)}
                </span>
              </div>
              <p className="text-xs leading-snug text-ink-muted">{t(milestone.note)}</p>
              <MoneyTrack reached={milestone.reached} />
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

export function HomeHero({
  title,
  text,
  city,
  facts,
  hasProjects = true,
}: {
  /** The CMS's own title, or null for ours. */
  title: string | null;
  /** The CMS's own line under the title, or null for ours. */
  text: string | null;
  city: string;
  facts: readonly HomeFact[];
  /** Whether Projects is part of the edition: its search, calls to action and example show. */
  hasProjects?: boolean;
}) {
  const t = serverT(publicHome);
  return (
    <section data-ds aria-labelledby="hero-title" className="border-b border-border bg-surface">
      <div
        className={cn(
          COLUMN,
          'grid grid-cols-1 gap-10 py-10 sm:py-14 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:gap-16 lg:py-20',
        )}
      >
        <div className="flex min-w-0 flex-col gap-6">
          <Eyebrow>{t('heroEyebrow', { city })}</Eyebrow>
          <h1
            id="hero-title"
            className="font-heading text-4xl leading-[1.05] font-extrabold tracking-tight text-balance text-ink sm:text-5xl lg:text-6xl"
          >
            {title ??
              t.rich(hasProjects ? 'heroTitleRich' : 'heroShopTitleRich', {
                em: (chunks) => (
                  <span className="text-brand-ink underline decoration-highlight decoration-4 underline-offset-[0.2em]">
                    {chunks}
                  </span>
                ),
              })}
          </h1>
          <p className="max-w-xl text-base leading-relaxed text-pretty text-ink-muted sm:text-lg">
            {text ?? t(hasProjects ? 'heroText' : 'heroShopText')}
          </p>
          {hasProjects ? (
            <>
              <div className="max-w-xl">
                <ServiceSearch
                  id="hero-search"
                  action={serverHref('/services')}
                  label={t('searchLabel')}
                  placeholder={t('searchPlaceholder')}
                  button={t('searchButton')}
                />
              </div>
              <div className="flex flex-wrap gap-3">
                <Link className={cta('signal')} href={serverHref('/#lead')}>
                  {t('startProject')}
                </Link>
                <Link className={cta('outline')} href={serverHref('/#how')}>
                  {t('seePayment')}
                </Link>
              </div>
            </>
          ) : null}
          <HomeFacts facts={facts} />
        </div>
        {hasProjects ? <ExampleProject /> : null}
      </div>
    </section>
  );
}
