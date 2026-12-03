// The homepage's parts as TB-02 re-skins them (docs/design/re-skin.md, "Landing pages"): the facts
// say only what the page counted, the hero keeps its heading, search and calls to action, the
// example project stays out of the accessibility tree, the pillars lead into flows that exist, the
// bands render nothing without data, and the shared sections carry no decorative blobs.
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  CityLinks,
  MaterialIndex,
  OfferPillars,
  QuickJobRates,
} from '../src/components/home/bands';
import { ExampleProject, HomeFacts, HomeHero } from '../src/components/home/hero';
import { CtaBanner, StepCards, TrustStrip } from '../src/components/public/sections';
import type { Offer } from '../src/lib/estimate';
import { HOME_FACTS, homeFacts } from '../src/lib/home';

const html = (node: ReactElement) => renderToStaticMarkup(node);

const job = (overrides: Partial<Offer> = {}): Offer => ({
  slug: 'tile-repair',
  serviceCode: 'tiling',
  name: 'Tile repair',
  summary: 'One cracked tile replaced',
  tier: null,
  kind: 'fixed',
  unit: 'nos',
  minQuantity: '1',
  maxQuantity: '1',
  jobMinutes: 90,
  perUnitPaise: '106200',
  fromTotalPaise: '106200',
  ...overrides,
});

describe('the facts (homeFacts)', () => {
  it('keeps the counts above zero, in their order, as whole numbers', () => {
    expect(homeFacts({ services: 12, cities: 0, categories: 8.7, quickJobs: 3 })).toEqual([
      { key: 'services', count: 12 },
      { key: 'categories', count: 8 },
      { key: 'quickJobs', count: 3 },
    ]);
    expect(HOME_FACTS).toEqual(['services', 'cities', 'categories', 'quickJobs']);
  });

  it('says nothing for a count that is missing, negative or not a number', () => {
    expect(
      homeFacts({ services: Number.NaN, cities: -2, categories: 0, quickJobs: Infinity }),
    ).toEqual([]);
  });

  it('renders each fact as a term and its number, or nothing at all', () => {
    expect(html(<HomeFacts facts={[]} />)).toBe('');
    const facts = html(
      <HomeFacts
        facts={[
          { key: 'services', count: 1 },
          { key: 'cities', count: 2 },
          { key: 'categories', count: 1250 },
          { key: 'quickJobs', count: 4 },
        ]}
      />,
    );
    expect(facts).toContain('aria-label="On the platform today"');
    expect(facts).toMatch(/<dt[^>]*>Service open<\/dt><dd[^>]*>1<\/dd>/);
    expect(facts).toMatch(/<dt[^>]*>Cities live<\/dt><dd[^>]*>2<\/dd>/);
    expect(facts).toMatch(/<dt[^>]*>Material categories<\/dt><dd[^>]*>1,250<\/dd>/);
    expect(facts).toMatch(/<dt[^>]*>Fixed-price jobs<\/dt><dd[^>]*>4<\/dd>/);
  });
});

describe('the hero', () => {
  it('names the section by its heading and keeps the search and both calls to action', () => {
    const hero = html(
      <HomeHero title={null} text="Line under the title." city="Bengaluru" facts={[]} />,
    );
    expect(hero).toMatch(/<section data-ds="true" aria-labelledby="hero-title"/);
    expect(hero).toMatch(/<h1 id="hero-title"[^>]*>Home building work, <span[^>]*>paid for as/);
    expect(hero).toContain('Home building and renovation · Bengaluru');
    expect(hero).toContain('Line under the title.');
    expect(hero).toMatch(/<form [^>]*role="search"[^>]*action="\/services" method="get"/);
    expect(hero).toContain('id="hero-search"');
    expect(hero).toMatch(/<a [^>]*href="\/#lead"[^>]*>Start a project<\/a>/);
    expect(hero).toMatch(/<a [^>]*href="\/#how"[^>]*>See how payment works<\/a>/);
    expect(hero).not.toContain('<dl');
  });

  it('says what the shop does without Projects (the Materials edition), with no projects’ parts', () => {
    const hero = html(
      <HomeHero title={null} text={null} city="Bengaluru" facts={[]} hasProjects={false} />,
    );
    expect(hero).toMatch(
      /<h1 id="hero-title"[^>]*>Building materials, <span[^>]*>delivered to your site\.<\/span><\/h1>/,
    );
    expect(hero).toContain(
      'Building and finishing materials from checked sellers, priced with GST.',
    );
    expect(hero).not.toMatch(/paid for as it gets done|milestone|Start a project|hero-search/);
    // With Projects, the projects' own line when the CMS has none.
    const projects = html(<HomeHero title={null} text={null} city="Bengaluru" facts={[]} />);
    expect(projects).toContain('You pay one milestone at a time');
  });

  it('shows the CMS’s own title as written, and the facts when there are some', () => {
    const hero = html(
      <HomeHero
        title="Our <b>own</b> title"
        text="Text"
        city="Mysuru"
        facts={[{ key: 'services', count: 3 }]}
      />,
    );
    expect(hero).toContain('>Our &lt;b&gt;own&lt;/b&gt; title</h1>');
    expect(hero).toContain('<dl');
  });

  it('keeps the example project out of the accessibility tree, each milestone with its track', () => {
    const example = html(<ExampleProject />);
    expect(example).toMatch(/^<div aria-hidden="true"/);
    expect(example.match(/class="swatch /g)).toHaveLength(6);
    for (const words of ['Released', 'Held', 'Next', 'Demolition and waterproofing', 'Handover']) {
      expect(example).toContain(words);
    }
    // Released fills the whole track, held two thirds, the next milestone none.
    expect(example.match(/bg-brand"/g)).toHaveLength(3 + 2);
    expect(example).not.toMatch(/backdrop-blur|bg-gradient/);
  });
});

describe('the bands', () => {
  it('leads each pillar into a flow that already exists', () => {
    const pillars = html(<OfferPillars />);
    expect(pillars).toContain('aria-labelledby="home-offer"');
    expect(pillars).toContain('Everything a home project needs, in one place');
    const links = [...pillars.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([^<]+)</g)].map(
      ([, href, text]) => [href, text],
    );
    expect(links).toEqual([
      ['/#lead', 'Start a project'],
      ['/products', 'Shop materials'],
      ['/pros', 'Find a professional'],
      ['/#how', 'See how payment works'],
    ]);
    expect(pillars.match(/<h3 /g)).toHaveLength(4);
  });

  it('lists the shop’s categories on swatches, or nothing', () => {
    expect(html(<MaterialIndex categories={[]} />)).toBe('');
    const shop = html(
      <MaterialIndex
        categories={[
          { id: 'c1', slug: 'tiles', name: 'Tiles' },
          { id: 'c2', slug: 'paint', name: 'Paint' },
        ]}
      />,
    );
    expect(shop).toContain('id="materials"');
    expect(shop).toContain('href="/categories/tiles"');
    expect(shop).toContain('>Paint<');
    expect(shop).toMatch(/<a [^>]*href="\/products"[^>]*>All materials/);
    expect(shop.match(/class="swatch /g)).toHaveLength(2);
  });

  it('prices at most six quick jobs on a rate card, or shows nothing', () => {
    expect(html(<QuickJobRates jobs={null} />)).toBe('');
    expect(html(<QuickJobRates jobs={[]} />)).toBe('');
    const jobs = Array.from({ length: 7 }, (_, i) => job({ slug: `job-${i}`, name: `Job ${i}` }));
    const card = html(<QuickJobRates jobs={[job({ jobMinutes: null }), ...jobs.slice(1)]} />);
    expect(card.match(/href="\/quick-jobs\/job-/g)).toHaveLength(5);
    expect(card).toContain('href="/quick-jobs/tile-repair"');
    expect(card).not.toContain('job-6');
    expect(card).toContain('₹1,062 · 1 hour');
    expect(card).toContain('₹1,062 · 1 h 30 min');
    expect(card).toMatch(/<a [^>]*href="\/estimate"[^>]*>What bigger work costs/);
  });

  it('links each live city to its page, or shows nothing', () => {
    expect(html(<CityLinks cities={[]} />)).toBe('');
    const cities = html(<CityLinks cities={[{ slug: 'bengaluru', name: 'Bengaluru' }]} />);
    expect(cities).toMatch(/<a [^>]*href="\/bengaluru"[^>]*>Bengaluru<\/a>/);
    expect(cities).toMatch(/<a [^>]*href="\/cities"[^>]*>All cities/);
  });
});

describe('the shared sections, re-skinned', () => {
  const steps = [
    { title: 'Survey', text: 'A visit.' },
    { title: 'Quote', text: 'Line by line.' },
  ];

  it('numbers steps in a row or in a column, and renders nothing without steps', () => {
    const row = html(<StepCards steps={steps} />);
    expect(row).toMatch(/>01<\/span><h3[^>]*>Survey<\/h3><p[^>]*>A visit.<\/p>/);
    expect(row).toContain('lg:grid-flow-col');
    const column = html(<StepCards steps={steps} layout="column" />);
    expect(column).toMatch(/>02<\/span><h3[^>]*>Quote<\/h3>/);
    expect(column).toContain('row-span-2');
    expect(column).not.toContain('lg:grid-flow-col');
    expect(html(<StepCards steps={[]} />)).toBe('');
  });

  it('draws the call to action and the trust strip on solid surfaces, without blobs', () => {
    const band = html(
      <CtaBanner id="ready" title="Ready" text="Go on.">
        <a href="#lead">Ask</a>
      </CtaBanner>,
    );
    expect(band).toMatch(/<h2 id="ready"[^>]*>Ready<\/h2>/);
    expect(band).not.toContain('rounded-full');
    expect(band).not.toContain('absolute');
    const noText = html(
      <CtaBanner id="ready" title="Ready">
        <a href="#lead">Ask</a>
      </CtaBanner>,
    );
    expect(noText).not.toContain('<p');
    const strip = html(<TrustStrip label="Promises" items={['Held', 'Checked']} />);
    expect(strip).toContain('aria-label="Promises"');
    expect(strip.match(/<svg[^>]*aria-hidden="true"/g)).toHaveLength(2);
  });
});
