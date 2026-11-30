// The parts of a service page (services-and-pages.md §2; content.md §2), shared by the CMS's pages
// and those Ops write: the service card (a real photo when Ops gave one, else a drawn material),
// the page's photos at a fixed 3:2, plain-text paragraphs, highlights, steps, FAQs and Catalogue's
// work items. Ops content is plain text rendered as text: nothing to sanitise (§9 Q3). The words
// around it are in the page's language, and links keep it (R3-02). The look is TB-02's re-skin
// (docs/design/re-skin.md, "Landing pages"): solid ruled surfaces on the semantic tokens; each part
// is its own `data-ds` root, as the story beside it may be legacy.
import { ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { publicServices } from '../i18n/messages/public-services';
import { requestLocale, serverHref, serverT } from '../i18n/server';
import { unitLabel } from '../lib/catalogue';
import { RichText } from '../lib/rich-text';
import type { IndexSection, ServiceListing, SiteServicePage } from '../lib/service-pages';
import type { Image } from '../lib/image';
import { cn } from '@brand/site-ui';
import { PROSE_FLOW } from './public/page-parts';
import { CtaBanner, FaqList, SectionHead, StepCards, cta } from './public/sections';
import { MATERIALS, Swatch } from './showroom';

/** Widths of Media's variants (media.md: thumb 320, medium 1280). */
const THUMB = 320;
const MEDIUM = 1280;

const srcSetOf = (image: Image) =>
  [
    image.thumb ? `${image.thumb} ${THUMB}w` : null,
    image.medium ? `${image.medium} ${MEDIUM}w` : null,
  ]
    .filter(Boolean)
    .join(', ');

/** The heading level of a card's title: 3 under a section's heading, 2 straight under the page's. */
type CardLevel = 2 | 3;

/**
 * A service card: one link around the card (it has no other action), the picture on top, the
 * name as the card's heading, a line, and where it leads.
 */
export function ServiceCard({
  service,
  index = 0,
  level = 3,
}: {
  service: ServiceListing;
  index?: number;
  level?: CardLevel;
}) {
  const image = service.image;
  const srcSet = image ? srcSetOf(image) : '';
  const t = serverT(publicServices);
  const Heading = level === 2 ? 'h2' : 'h3';
  return (
    <Link
      data-ds
      href={serverHref(service.href)}
      className="group block h-full rounded-container outline-none focus-visible:ring-3 focus-visible:ring-focus-ring"
    >
      {/* A div, not an article: a landmark inside the link hides its name from Chrome. */}
      <div className="flex h-full flex-col overflow-clip rounded-container border border-border bg-surface transition-colors group-hover:border-border-strong motion-reduce:transition-none">
        {image ? (
          <img
            className="service-card__photo aspect-[4/3] w-full bg-surface-sunken object-cover transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
            src={image.thumb ?? image.medium ?? image.url}
            {...(srcSet
              ? {
                  srcSet,
                  // i18n-ignore: an image sizes list
                  sizes: '(min-width: 64rem) 20rem, 50vw',
                }
              : {})}
            alt=""
            width={320}
            height={240}
            loading="lazy"
            decoding="async"
          />
        ) : (
          <span className="block aspect-[4/3] bg-surface-sunken [&>.swatch]:block [&>.swatch]:size-full">
            <Swatch material={MATERIALS[index % MATERIALS.length]!} />
          </span>
        )}
        <Heading className="px-4 pt-4 font-heading text-base font-semibold text-ink group-hover:text-brand-ink">
          {service.title}
        </Heading>
        <p className="line-clamp-3 px-4 pt-1.5 text-sm leading-relaxed text-ink-muted">
          {service.summary}
        </p>
        <span
          className="mt-auto px-4 pt-3 pb-4 text-sm font-semibold text-signal-ink"
          aria-hidden="true"
        >
          {t('seeService')}
        </span>
      </div>
    </Link>
  );
}

/** Service cards in a grid: one on a small phone, two from 420 px, up to four on a wide screen. */
export function ServiceGrid({
  services,
  label,
  level,
}: {
  services: readonly ServiceListing[];
  label?: string;
  level?: CardLevel;
}) {
  return (
    <ul
      data-ds
      className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
      aria-label={label}
    >
      {services.map((service, index) => (
        <li key={service.slug}>
          <ServiceCard service={service} index={index} level={level} />
        </li>
      ))}
    </ul>
  );
}

/**
 * `/services`: with more than one group, a row of links to each (with its count); then each group
 * under its own heading, linked to its page, with its count and summary; then the services in no
 * group and R1's CMS pages; a designed empty state when there are none yet.
 */
export function ServiceSections({
  groups,
  more,
}: {
  groups: readonly IndexSection[];
  more: readonly ServiceListing[];
}) {
  const t = serverT(publicServices);
  if (groups.length === 0 && more.length === 0) {
    return (
      <p
        data-ds
        className="rounded-container border border-dashed border-border-strong p-8 text-center text-ink-muted"
      >
        {t('empty')}
      </p>
    );
  }
  return (
    <div data-ds className="flex flex-col gap-12">
      {groups.length > 1 ? (
        <nav aria-label={t('jumpLabel')}>
          <ul className="flex flex-wrap gap-2">
            {groups.map((group) => (
              <li key={group.slug}>
                <a
                  href={`#group-${group.slug}`}
                  className="inline-flex min-h-11 items-center gap-2 rounded-control border border-border bg-surface px-4 text-sm font-semibold text-ink outline-none hover:border-border-strong hover:text-brand-ink focus-visible:ring-3 focus-visible:ring-focus-ring"
                >
                  {group.name}
                  <span className="font-normal text-ink-subtle tabular-nums">
                    {t('groupCount', { n: group.services.length })}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
      {groups.map((group) => (
        <section
          key={group.slug}
          aria-labelledby={`group-${group.slug}`}
          className="scroll-mt-24 border-t border-border pt-6"
        >
          <header className="mb-5 flex flex-col gap-1">
            <h2
              id={`group-${group.slug}`}
              className="font-heading text-2xl font-bold tracking-tight text-ink"
            >
              <Link
                href={serverHref(group.href)}
                className="underline-offset-4 hover:text-brand-ink hover:underline"
              >
                {group.name}
              </Link>
            </h2>
            <p className="text-sm text-ink-subtle">
              {t('groupCount', { n: group.services.length })}
            </p>
            {group.summary ? (
              <p className="max-w-2xl text-sm text-ink-muted">{group.summary}</p>
            ) : null}
          </header>
          <ServiceGrid services={group.services} />
        </section>
      ))}
      {more.length > 0 ? (
        <section aria-labelledby="group-more" className="border-t border-border pt-6">
          <header className="mb-5">
            <h2 id="group-more" className="font-heading text-2xl font-bold tracking-tight text-ink">
              {groups.length > 0 ? t('moreServices') : t('allServices')}
            </h2>
          </header>
          <ServiceGrid services={more} />
        </section>
      ) : null}
    </div>
  );
}

/** The page's photos ("Our work"), in Ops' order, at 3:2 so nothing shifts as they load. */
export function ServicePhotos({ images, title }: { images: readonly Image[]; title: string }) {
  if (images.length === 0) return null;
  const t = serverT(publicServices);
  return (
    <ul
      data-ds
      className="mb-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
      aria-label={t('photosOf', { title: title.toLowerCase() })}
    >
      {images.map((image, index) => {
        const srcSet = srcSetOf(image);
        return (
          <li key={image.id} className={index === 0 ? 'sm:col-span-2 lg:row-span-2' : undefined}>
            <figure className="h-full overflow-clip rounded-container bg-surface-sunken">
              <img
                className="aspect-[3/2] size-full object-cover"
                src={image.medium ?? image.thumb ?? image.url}
                {...(srcSet ? { srcSet, sizes: '(min-width: 60rem) 40vw, 100vw' } : {})}
                alt={
                  images.length === 1
                    ? title
                    : t('photoOf', { title, n: index + 1, total: images.length })
                }
                width={1280}
                height={853}
                loading={index === 0 ? 'eager' : 'lazy'}
                decoding="async"
              />
            </figure>
          </li>
        );
      })}
    </ul>
  );
}

/** A service page's story: the CMS's rich text, or Ops' plain paragraphs. */
export function ServiceBody({ body }: { body: SiteServicePage['body'] }) {
  if (body.kind === 'rich') return <RichText value={body.value} />;
  if (body.paragraphs.length === 0) return null;
  return (
    <div data-ds className={PROSE_FLOW}>
      {body.paragraphs.map((paragraph, index) => (
        <p key={index}>{paragraph}</p>
      ))}
    </div>
  );
}

/** "What you get": a ticked list on hairline rules, two columns on a wide screen. */
export function Highlights({ items }: { items: readonly string[] }) {
  if (items.length === 0) return null;
  return (
    <section data-ds aria-labelledby="highlights" className="mt-10">
      <SectionHead id="highlights" title={serverT(publicServices)('whatYouGet')} />
      <ul className="grid border-t border-border sm:grid-cols-2 sm:gap-x-8">
        {items.map((item) => (
          <li
            key={item}
            className="flex items-start gap-3 border-b border-border py-3 text-sm text-ink"
          >
            <span
              className="flex size-5 shrink-0 items-center justify-center rounded-control bg-success-bg text-xs text-success-fg"
              aria-hidden="true"
            >
              ✓
            </span>
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "How the work goes": numbered steps on a rule. */
export function Steps({ steps }: { steps: readonly { title: string; text: string }[] }) {
  if (steps.length === 0) return null;
  return (
    <section data-ds aria-labelledby="steps" className="mt-10">
      <SectionHead id="steps" title={serverT(publicServices)('howWorkGoes')} />
      <StepCards steps={steps} />
    </section>
  );
}

/** The questions homeowners ask, on disclosures that open without scripts. */
export function Faqs({ faqs }: { faqs: readonly { question: string; answer: string }[] }) {
  if (faqs.length === 0) return null;
  return (
    <section data-ds className="mt-10" aria-labelledby="faqs">
      <SectionHead id="faqs" title={serverT(publicServices)('faqs')} />
      <FaqList faqs={faqs} />
    </section>
  );
}

/** Catalogue's billable lines for the service: what a quote prices, per unit. */
export function WorkItems({
  items,
  children,
}: {
  items: readonly { id: string; name: string; unit: string }[] | null | undefined;
  children?: ReactNode;
}) {
  if (!items || items.length === 0) return null;
  const t = serverT(publicServices);
  const locale = requestLocale();
  return (
    <aside
      data-ds
      className="flex flex-col gap-4 rounded-container border border-t-4 border-border border-t-brand bg-surface p-5 lg:sticky lg:top-24"
      aria-labelledby="included"
    >
      <h2 id="included" className="font-heading text-lg font-semibold text-ink">
        {t('whatWePrice')}
      </h2>
      <ul className="flex flex-col divide-y divide-border text-sm">
        {items.map((item) => (
          <li key={item.id} className="flex items-baseline justify-between gap-4 py-2.5">
            <span className="text-ink">{item.name}</span>
            <span className="shrink-0 text-ink-muted">
              {t('perUnit', { unit: unitLabel(item.unit, locale) })}
            </span>
          </li>
        ))}
      </ul>
      {children}
    </aside>
  );
}

/**
 * How the money is kept safe on a service page: the escrow policy's facts (R1 plan §5.3), the same
 * on every service, on a quiet ruled panel.
 */
export function ServiceAssurance() {
  const t = serverT(publicServices);
  const items = [t('assurance1'), t('assurance2'), t('assurance3')];
  return (
    <section
      data-ds
      aria-labelledby="assurance"
      className="mt-10 rounded-container border border-border bg-surface-sunken p-5 sm:p-6"
    >
      <h2 id="assurance" className="font-heading text-lg font-semibold text-ink">
        {t('assuranceTitle')}
      </h2>
      <ul className="mt-4 grid gap-3 sm:grid-cols-3">
        {items.map((item) => (
          <li key={item} className="flex items-start gap-2 text-sm text-ink">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-brand-ink" aria-hidden="true" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The final call to action on a landing page: back up to the lead card, or call. */
export function ServiceReady({ service, phone }: { service: string; phone: string }) {
  const t = serverT(publicServices);
  return (
    <CtaBanner
      id="service-ready"
      title={t('readyTitle', { service: service.toLowerCase() })}
      text={t('readyText')}
    >
      <a className={cta('signal')} href="#lead">
        {t('askToCall')}
      </a>
      <a className={cn(cta('outline'), 'border-transparent')} href={`tel:${phone}`}>
        {t('callUs', { phone })}
      </a>
    </CtaBanner>
  );
}
