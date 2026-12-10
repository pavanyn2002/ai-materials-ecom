// Services Ops add in the admin panel, on the public site (services-and-pages.md §1, §4, §6, §7):
// core-api's reads, cached five minutes; the merge with R1's CMS pages by slug (Ops win); what
// `/services/<slug>` is; plain-text paragraphs; the CMS fallback; and the parts as they render.
import { renderToStaticMarkup } from 'react-dom/server';
import { partsOf } from '@platform/kernel';
import { describe, expect, it, vi } from 'vitest';
import {
  Faqs,
  Highlights,
  ServiceAssurance,
  ServiceBody,
  ServiceCard,
  ServiceGrid,
  ServicePhotos,
  ServiceSections,
  Steps,
  WorkItems,
} from '../src/components/service-parts';
import {
  bodyParagraphs,
  contentDoc,
  found,
  fromCms,
  fromOps,
  pickSitePage,
  groupListings,
  homeServices,
  imageOf,
  mergeServices,
  opsPageSeo,
  opsServicePage,
  photosOf,
  resolveService,
  serviceGroup,
  serviceIndex,
  searchIndex,
  serviceQuery,
  servicesIndex,
  type Lookup,
  type OpsServicePage,
  type ServiceCardDto,
  type ServiceGroup,
  type ServiceIndex,
} from '../src/lib/service-pages';
import { sitemapEntries } from '../src/lib/sitemap';

const CORE = 'http://core.test';
const EPOCH = new Date(0).toISOString();

const photo = (id: string) => ({
  id,
  url: `https://media.test/${id}.jpg`,
  variants: {
    thumb: `https://media.test/${id}-320.webp`,
    medium: `https://media.test/${id}-1280.webp`,
  },
});

const card = (slug: string, name: string, extra: Partial<ServiceCardDto> = {}): ServiceCardDto => ({
  slug,
  serviceCode: slug.replace(/-/g, '_'),
  name,
  headline: `${name}, done properly`,
  summary: `${name} by checked vendors.`,
  image: null,
  ...extra,
});

const energy: ServiceGroup = {
  slug: 'energy',
  name: 'Energy',
  summary: 'Power for the house.',
  image: photo('med_group'),
  pages: [
    card('solar', 'Solar', { image: photo('med_solar') }),
    card('home-automation', 'Home automation'),
  ],
};

const index: ServiceIndex = {
  groups: [energy, { slug: 'outdoors', name: 'Outdoors', summary: null, image: null, pages: [] }],
  ungrouped: [card('packers-movers', 'Packers and movers')],
};

const cmsPage = (slug: string, title: string) => ({
  slug,
  serviceCode: slug,
  title,
  summary: `${title} from the CMS.`,
  updatedAt: '2026-10-01T00:00:00.000Z',
});

const page: OpsServicePage = {
  slug: 'solar',
  headline: 'Rooftop solar, from survey to net meter',
  summary: 'Panels sized to your bills.',
  body: 'We survey the roof.\r\nThen we size the system.\n\n  \n\nNet metering is filed for you.',
  images: [photo('med_a'), { id: 'med_b', url: null, variants: {} }, photo('med_c')],
  highlights: ['Tier-1 panels'],
  steps: [{ title: 'Survey', text: 'A visit to the roof.' }],
  faqs: [{ question: 'How long does it take?', answer: 'Two weeks.' }],
  seoTitle: 'Rooftop solar in Bengaluru',
  seoDescription: null,
  publishedAt: '2026-10-18T00:00:00.000Z',
  updatedAt: '2026-10-18T00:00:00.000Z',
  service: { code: 'solar', name: 'Solar' },
  group: { slug: 'energy', name: 'Energy' },
  workItems: [
    { id: 'wi_1', name: 'Panel mounting', unit: 'nos', description: '', includesMaterials: true },
  ],
};

/** A fake fetch answering one body with one status, recording the calls. */
const answer = (status: number, body: unknown) =>
  vi.fn(async (_input: string, _init: RequestInit & { next?: unknown }) =>
    Response.json(body, { status }),
  );

describe('reading core-api (§4, §6)', () => {
  it('reads the index, a group and a page, cached five minutes under their tags', async () => {
    const list = answer(200, index);
    expect(await serviceIndex(CORE, list)).toEqual({ status: 'found', value: index });
    expect(list).toHaveBeenCalledWith('http://core.test/v1/catalogue/service-groups', {
      next: { tags: ['catalogue:service-pages'], revalidate: 300 },
    });

    const group = answer(200, energy);
    expect(found(await serviceGroup(CORE, 'energy', group))).toEqual(energy);
    expect(group).toHaveBeenCalledWith('http://core.test/v1/catalogue/service-groups/energy', {
      next: { tags: ['catalogue:service-pages', 'service-group:energy'], revalidate: 300 },
    });

    const one = answer(200, page);
    expect(found(await opsServicePage(CORE, 'solar', one))).toEqual(page);
    expect(one).toHaveBeenCalledWith('http://core.test/v1/catalogue/service-pages/solar', {
      next: { tags: ['catalogue:service-pages', 'service-page:solar'], revalidate: 300 },
    });
  });

  it('tells a page that is not there from core-api not answering', async () => {
    expect(await opsServicePage(CORE, 'gone', answer(404, {}))).toEqual({ status: 'missing' });
    expect(await opsServicePage(CORE, 'solar', answer(503, {}))).toEqual({ status: 'failed' });
    expect(await serviceIndex(CORE, answer(200, { groups: 'nope' }))).toEqual({
      status: 'failed',
    });
    const down = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    expect(await serviceIndex(CORE, down)).toEqual({ status: 'failed' });
    expect(found({ status: 'failed' })).toBeNull();
  });

  it('never asks for a malformed slug', async () => {
    const never = answer(200, page);
    expect(await opsServicePage(CORE, '../admin', never)).toEqual({ status: 'missing' });
    expect(await serviceGroup(CORE, 'Energy', never)).toEqual({ status: 'missing' });
    expect(never).not.toHaveBeenCalled();
  });
});

describe('page content (S5, §9 Q3)', () => {
  it('splits plain text into paragraphs on blank lines, joining single line breaks', () => {
    expect(bodyParagraphs(page.body)).toEqual([
      'We survey the roof. Then we size the system.',
      'Net metering is filed for you.',
    ]);
    expect(bodyParagraphs('')).toEqual([]);
    expect(bodyParagraphs('\n\n  \n')).toEqual([]);
    expect(bodyParagraphs('One <b>line</b>')).toEqual(['One <b>line</b>']);
  });

  it('takes Media’s variants as the shop’s images, leaving out photos not ready', () => {
    expect(imageOf(null)).toBeNull();
    expect(imageOf({ id: 'med_x', url: null, variants: {} })).toBeNull();
    expect(imageOf({ id: 'med_x', url: 'https://media.test/x.jpg', variants: {} })).toEqual({
      id: 'med_x',
      url: 'https://media.test/x.jpg',
      thumb: null,
      medium: null,
    });
    expect(photosOf(page.images).map((i) => i.id)).toEqual(['med_a', 'med_c']);
    expect(photosOf(page.images)[0]?.medium).toBe('https://media.test/med_a-1280.webp');
  });

  it('gives the page’s SEO fields and first photo to the metadata', () => {
    expect(opsPageSeo(page)).toEqual({
      title: 'Rooftop solar in Bengaluru',
      description: null,
      image: { url: 'https://media.test/med_a-1280.webp' },
    });
    expect(opsPageSeo({ ...page, images: [] }).image).toBeNull();
    expect(contentDoc({ slug: 'solar', title: 'Solar', updatedAt: EPOCH })).toEqual({
      id: 0,
      slug: 'solar',
      title: 'Solar',
      updatedAt: EPOCH,
      createdAt: EPOCH,
      meta: {},
    });
  });

  it('renders an Ops page and a CMS page the same way on the city pages', () => {
    const ops = fromOps(page);
    expect(ops).toMatchObject({
      source: 'ops',
      slug: 'solar',
      serviceCode: 'solar',
      title: 'Solar',
      body: { kind: 'plain' },
      workItems: page.workItems,
    });
    const cms = fromCms({ ...cmsPage('tiling', 'Tiling'), body: null, faqs: null });
    expect(cms).toMatchObject({ source: 'cms', title: 'Tiling', faqs: [], workItems: null });
    expect(cms.body).toEqual({ kind: 'rich', value: null });
  });
});

describe('merging with R1’s CMS pages (§1, S4)', () => {
  const cms = [
    cmsPage('tiling', 'Tiling'),
    cmsPage('solar', 'Solar (CMS)'),
    cmsPage('energy', 'X'),
  ];

  it('lists Ops pages first in their order, then CMS pages they have not replaced, by title', () => {
    const merged = mergeServices(index, [cmsPage('waterproofing', 'Waterproofing'), ...cms]);
    expect(merged.map((s) => `${s.source}:${s.slug}`)).toEqual([
      'ops:solar',
      'ops:home-automation',
      'ops:packers-movers',
      'cms:tiling',
      'cms:waterproofing',
    ]);
    expect(merged[0]).toEqual({
      source: 'ops',
      slug: 'solar',
      href: '/services/solar',
      serviceCode: 'solar',
      title: 'Solar',
      summary: 'Solar by checked vendors.',
      image: imageOf(photo('med_solar')),
      updatedAt: EPOCH,
    });
    expect(merged.at(-1)?.updatedAt).toBe('2026-10-01T00:00:00.000Z');
  });

  it('falls back to the CMS’s list when core-api does not answer', () => {
    // By title: "Solar (CMS)", "Tiling", "X".
    expect(mergeServices(null, cms).map((s) => s.slug)).toEqual(['solar', 'tiling', 'energy']);
  });

  it('lists a page once even if core-api repeats it', () => {
    const twice = { groups: [energy], ungrouped: [card('solar', 'Solar')] };
    expect(mergeServices(twice, []).map((s) => s.slug)).toEqual(['solar', 'home-automation']);
  });

  it('builds `/services`: groups with services, then the ungrouped and the CMS’s', () => {
    const view = servicesIndex(index, cms);
    expect(view.groups).toEqual([
      {
        slug: 'energy',
        href: '/services/energy',
        name: 'Energy',
        summary: 'Power for the house.',
        services: groupListings(energy),
      },
    ]);
    expect(view.more.map((s) => s.slug)).toEqual(['packers-movers', 'tiling']);
    expect(servicesIndex(null, cms).groups).toEqual([]);
    expect(servicesIndex(null, cms).more).toHaveLength(3);
  });

  it('shows every Ops page on the homepage and the CMS pages it features', () => {
    const offered = mergeServices(index, cms);
    expect(homeServices(offered, new Set()).map((s) => s.slug)).toHaveLength(4);
    expect(homeServices(offered, new Set(['nothing'])).map((s) => s.slug)).toEqual([
      'solar',
      'home-automation',
      'packers-movers',
    ]);
    expect(homeServices(offered, new Set(['tiling'])).at(-1)?.slug).toBe('tiling');
  });
});

describe('what `/services/<slug>` is (§7)', () => {
  const missing = async (): Promise<Lookup<never>> => ({ status: 'missing' });
  const failed = async (): Promise<Lookup<never>> => ({ status: 'failed' });
  const tiling = cmsPage('tiling', 'Tiling');

  it('is the Ops page, else the group, else the CMS page, else nothing', async () => {
    const both = {
      page: async () => ({ status: 'found', value: page }) as const,
      group: async () => ({ status: 'found', value: energy }) as const,
      cms: async () => tiling,
    };
    expect(await resolveService(both)).toEqual({ kind: 'ops-page', page });
    expect(await resolveService({ ...both, page: missing })).toEqual({
      kind: 'group',
      group: energy,
    });
    expect(await resolveService({ ...both, page: missing, group: missing })).toEqual({
      kind: 'cms',
      page: tiling,
    });
    expect(await resolveService({ page: missing, group: missing, cms: async () => null })).toEqual({
      kind: 'none',
    });
  });

  it('still renders a CMS page without core-api, and is an error, not a 404, otherwise', async () => {
    expect(await resolveService({ page: failed, group: failed, cms: async () => tiling })).toEqual({
      kind: 'cms',
      page: tiling,
    });
    await expect(
      resolveService({ page: failed, group: missing, cms: async () => null }),
    ).rejects.toThrow('core-api');
    await expect(
      resolveService({ page: missing, group: failed, cms: async () => null }),
    ).rejects.toThrow('core-api');
  });
});

describe('the sitemap', () => {
  // Services are in the sitemap only where the install has them (editions.md §4.4).
  it('lists the services index and Ops’ groups where the install has services', () => {
    const urls = sitemapEntries(
      'https://brand.example',
      {
        pages: { 'service-pages': mergeServices(index, []) },
        cities: [{ id: 1, slug: 'bengaluru', updatedAt: EPOCH, served: true }],
        localities: [],
        services: mergeServices(index, []),
        serviceGroups: index.groups,
      },
      { edition: 'combined', parts: partsOf('combined') },
    ).map((e) => e.url.replace('https://brand.example', ''));
    expect(urls).toEqual(
      expect.arrayContaining([
        '/services',
        '/services/energy',
        '/services/outdoors',
        '/services/solar',
        '/bengaluru/packers-movers',
      ]),
    );
  });
});

describe('the parts as they render', () => {
  const [solar, automation] = groupListings(energy);

  it('leads a card with Ops’ photo from Media’s variants, else a drawn material', () => {
    const withPhoto = renderToStaticMarkup(<ServiceCard service={solar!} />);
    expect(withPhoto).toContain('href="/services/solar"');
    expect(withPhoto).toContain('class="service-card__photo ');
    expect(withPhoto).toContain('src="https://media.test/med_solar-320.webp"');
    expect(withPhoto).toContain(
      'srcSet="https://media.test/med_solar-320.webp 320w, https://media.test/med_solar-1280.webp 1280w"',
    );
    expect(withPhoto).not.toContain('class="swatch');
    const plain = renderToStaticMarkup(<ServiceCard service={automation!} index={1} />);
    expect(plain).toContain('swatch swatch--');
    expect(plain).toContain('Home automation');
    const bare = renderToStaticMarkup(
      <ServiceCard
        service={{ ...solar!, image: { id: 'm', url: '/x.jpg', thumb: null, medium: null } }}
      />,
    );
    expect(bare).toContain('src="/x.jpg"');
    expect(bare).not.toContain('srcSet');
  });

  it('lists groups under linked headings, then more services, or says none are open yet', () => {
    const view = servicesIndex(index, [cmsPage('tiling', 'Tiling')]);
    const html = renderToStaticMarkup(<ServiceSections {...view} />);
    expect(html).toMatch(/<a [^>]*href="\/services\/energy"[^>]*>Energy<\/a>/);
    expect(html).toContain('Power for the house.');
    expect(html).toContain('More services');
    expect(html).not.toContain('Outdoors');
    const onlyCms = renderToStaticMarkup(<ServiceSections groups={[]} more={view.more} />);
    expect(onlyCms).toContain('All services');
    const groupOnly = renderToStaticMarkup(<ServiceSections groups={view.groups} more={[]} />);
    expect(groupOnly).not.toContain('More services');
    expect(renderToStaticMarkup(<ServiceSections groups={[]} more={[]} />)).toContain(
      'Services appear here as they open in your city.',
    );
    expect(renderToStaticMarkup(<ServiceGrid services={[solar!]} label="Energy" />)).toContain(
      'aria-label="Energy"',
    );
  });

  it('wraps a card in one link, its name a heading at the level it sits under (TB-02)', () => {
    const card = renderToStaticMarkup(<ServiceCard service={solar!} />);
    expect(card).toMatch(/^<a [^>]*href="\/services\/solar"[^>]*><div /);
    expect(card).toMatch(/<h3 [^>]*>Solar<\/h3>/);
    const top = renderToStaticMarkup(<ServiceGrid services={[automation!]} level={2} />);
    expect(top).toMatch(/<h2 [^>]*>Home automation<\/h2>/);
    expect(top).not.toContain('<h3');
  });

  it('jumps to each group, with its count, when there is more than one (TB-02)', () => {
    const view = servicesIndex(index, []);
    const one = renderToStaticMarkup(<ServiceSections {...view} />);
    expect(one).not.toContain('aria-label="Service groups"');
    expect(one).toContain('2 services');
    const outdoors = {
      slug: 'outdoors',
      href: '/services/outdoors',
      name: 'Outdoors',
      summary: null,
      services: [automation!],
    };
    const two = renderToStaticMarkup(
      <ServiceSections groups={[...view.groups, outdoors]} more={[]} />,
    );
    expect(two).toContain('<nav aria-label="Service groups">');
    expect(two).toMatch(/<a href="#group-energy"[^>]*>Energy<span[^>]*>2 services<\/span><\/a>/);
    expect(two).toMatch(/<a href="#group-outdoors"[^>]*>Outdoors<span[^>]*>1 service<\/span><\/a>/);
    expect(two).toContain('id="group-outdoors"');
  });

  it('says how the money is kept safe on every service page (TB-02)', () => {
    const html = renderToStaticMarkup(<ServiceAssurance />);
    expect(html).toMatch(/<section [^>]*aria-labelledby="assurance"/);
    expect(html).toMatch(/<h2 id="assurance"[^>]*>How your money is kept safe<\/h2>/);
    expect(html.match(/<li /g)).toHaveLength(3);
    expect(html).toContain('Each milestone is held until you approve the work');
  });

  it('shows the page’s photos at 3:2, the first eager, each named', () => {
    expect(renderToStaticMarkup(<ServicePhotos images={[]} title="Solar" />)).toBe('');
    const photos = photosOf([photo('a'), photo('b')]);
    const html = renderToStaticMarkup(<ServicePhotos images={photos} title="Solar" />);
    expect(html).toContain('aria-label="Photos of solar"');
    expect(html).toContain('alt="Solar, photo 2 of 2"');
    expect(html.match(/loading="eager"/g)).toHaveLength(1);
    const one = renderToStaticMarkup(
      <ServicePhotos
        images={[{ id: 'c', url: '/c.jpg', thumb: null, medium: null }]}
        title="Solar"
      />,
    );
    expect(one).toContain('alt="Solar"');
    expect(one).toContain('src="/c.jpg"');
    expect(one).not.toContain('srcSet');
  });

  it('renders Ops’ text as text, never as HTML', () => {
    const html = renderToStaticMarkup(
      <ServiceBody body={{ kind: 'plain', paragraphs: ['First.', 'A <script>x</script> tag.'] }} />,
    );
    expect(html).toMatch(
      /^<div data-ds[^>]*><p>First\.<\/p><p>A &lt;script&gt;x&lt;\/script&gt; tag\.<\/p><\/div>$/,
    );
    expect(renderToStaticMarkup(<ServiceBody body={{ kind: 'plain', paragraphs: [] }} />)).toBe('');
    const rich = {
      root: {
        children: [{ type: 'paragraph', children: [{ type: 'text', text: 'From the CMS' }] }],
      },
    };
    expect(renderToStaticMarkup(<ServiceBody body={{ kind: 'rich', value: rich }} />)).toContain(
      'From the CMS',
    );
  });

  it('lists highlights, numbered steps, FAQs and the work items, or nothing when empty', () => {
    expect(renderToStaticMarkup(<Highlights items={['Tier-1 panels']} />)).toMatch(
      /<li [^>]*>.*<span>Tier-1 panels<\/span><\/li>/,
    );
    const steps = renderToStaticMarkup(<Steps steps={page.steps} />);
    expect(steps).toMatch(/>01<\/span><h3[^>]*>Survey<\/h3><p[^>]*>A visit to the roof.<\/p>/);
    const faqs = renderToStaticMarkup(<Faqs faqs={page.faqs} />);
    expect(faqs).toMatch(
      /<summary[^>]*>How long does it take\?<span[^>]*>\+<\/span><\/summary><p[^>]*>Two weeks.<\/p>/,
    );
    const items = renderToStaticMarkup(
      <WorkItems items={page.workItems}>
        <p>More</p>
      </WorkItems>,
    );
    expect(items).toMatch(/<span[^>]*>Panel mounting<\/span><span[^>]*>per piece<\/span>/);
    expect(items).toContain('<p>More</p>');
    for (const empty of [
      <Highlights key="h" items={[]} />,
      <Steps key="s" steps={[]} />,
      <Faqs key="f" faqs={[]} />,
      <WorkItems key="w" items={[]} />,
      <WorkItems key="n" items={null} />,
    ]) {
      expect(renderToStaticMarkup(empty)).toBe('');
    }
  });
});

describe('pickSitePage (services-and-pages.md §7)', () => {
  const cmsPage = { slug: 'tiling' } as never;
  it('prefers Ops, then the CMS, and errs rather than 404 when core-api fails alone', () => {
    expect(pickSitePage({ status: 'missing' }, cmsPage)).toBe(cmsPage);
    expect(pickSitePage({ status: 'failed' }, cmsPage)).toBe(cmsPage);
    expect(pickSitePage({ status: 'missing' }, null)).toBeNull();
    expect(() => pickSitePage({ status: 'failed' }, null)).toThrow(/core-api/);
  });
});

describe('searching /services (TF-UI-10)', () => {
  const view = servicesIndex(index, [cmsPage('tiling', 'Tiling')]);
  const titles = (result: ReturnType<typeof searchIndex>) => ({
    groups: result.groups.map((g) => `${g.name}: ${g.services.map((s) => s.title).join(', ')}`),
    more: result.more.map((s) => s.title),
  });

  it('takes a trimmed search of at most 80 characters, or none', () => {
    expect(serviceQuery('  tiling ')).toBe('tiling');
    expect(serviceQuery('   ')).toBeNull();
    expect(serviceQuery(undefined)).toBeNull();
    expect(serviceQuery('x'.repeat(200))).toHaveLength(80);
  });

  it('keeps every service without a search', () => {
    expect(titles(searchIndex(view, null))).toEqual(titles(view));
  });

  it('narrows to the services that match, keeping their group', () => {
    expect(titles(searchIndex(view, 'SOLAR'))).toEqual({ groups: ['Energy: Solar'], more: [] });
    expect(titles(searchIndex(view, 'sólar'))).toEqual({ groups: ['Energy: Solar'], more: [] });
    expect(titles(searchIndex(view, 'packers movers'))).toEqual({
      groups: [],
      more: ['Packers and movers'],
    });
    expect(titles(searchIndex(view, 'tiling cms'))).toEqual({ groups: [], more: ['Tiling'] });
  });

  it('keeps a whole group whose name matches, and finds nothing for a stranger word', () => {
    expect(titles(searchIndex(view, 'power'))).toEqual({
      groups: ['Energy: Solar, Home automation'],
      more: [],
    });
    expect(titles(searchIndex(view, 'zebra'))).toEqual({ groups: [], more: [] });
  });
});
