// `pnpm --filter @svc/search bench` (R1-06's verify, docs/design/search.md §8): loads 5,000
// synthetic products through a rebuild, then times a mix of typical searches through the HTTP
// route (validation, the OpenSearch query and serialisation) and checks each kind's p95 against
// the 200 ms budget (PRD §11). Uses OPENSEARCH_URL when set; otherwise starts a container with a
// 512 MB heap, as docker-compose's, and stops it afterwards.
import { systemClock } from '@platform/kernel';
import { startOpenSearch } from '@platform/testing';
import { buildApp } from '../src/app';
import type { CatalogueCategory, CatalogueSource, SearchDocument } from '../src/documents';
import { createOpenSearch } from '../src/opensearch';
import { createSearch } from '../src/search';

const PRODUCTS = 5_000;
const RUNS_PER_KIND = 300;
const WARM_UP = 100;
const BUDGET_MS = 200;

/** A fixed sequence, so every run measures the same catalogue. */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}
const next = random(42);
const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;

const enumFacet = (key: string, options: string[]) => ({
  key,
  label: key,
  type: 'enum' as const,
  options,
});
const numberFacet = (key: string, unit: string) => ({
  key,
  label: key,
  type: 'number' as const,
  unit,
});
const textFacet = (key: string) => ({ key, label: key, type: 'text' as const });

interface Kind {
  slug: string;
  name: string;
  nouns: string[];
  words: string[];
  facets: CatalogueCategory['facets'];
  values: () => Record<string, (string | number | boolean)[]>;
}

const FINISHES = ['matt', 'glossy', 'satin', 'textured', 'polished'];
const COLOURS = ['white', 'grey', 'beige', 'walnut', 'oak', 'black', 'ivory', 'teak'];
const KINDS: Kind[] = [
  {
    slug: 'plywood-boards',
    name: 'Plywood & boards',
    nouns: ['plywood', 'block board', 'flush door', 'marine plywood'],
    words: ['bwp', 'mr grade', 'waterproof', 'termite proof', 'calibrated'],
    facets: [enumFacet('grade', ['mr', 'bwr', 'bwp', 'marine']), numberFacet('thickness', 'mm')],
    values: () => ({
      grade: [pick(['mr', 'bwr', 'bwp', 'marine'])],
      thickness: [pick([6, 9, 12, 18, 25])],
    }),
  },
  {
    slug: 'tiles',
    name: 'Tiles',
    nouns: ['floor tile', 'wall tile', 'vitrified tile', 'mosaic tile', 'parking tile'],
    words: ['anti skid', 'large format', 'glazed', 'double charge', 'statuario'],
    facets: [enumFacet('finish', FINISHES), textFacet('size'), textFacet('colour')],
    values: () => ({
      finish: [pick(FINISHES), pick(FINISHES)],
      size: [pick(['600 x 600', '600 x 1200', '300 x 300', '800 x 1600'])],
      colour: [pick(COLOURS)],
    }),
  },
  {
    slug: 'laminates-veneers',
    name: 'Laminates & veneers',
    nouns: ['laminate sheet', 'veneer', 'acrylic laminate', 'louver panel'],
    words: ['high gloss', 'suede', 'woodgrain', 'fire retardant', 'anti fingerprint'],
    facets: [
      enumFacet('finish', [...FINISHES, 'suede']),
      numberFacet('thickness', 'mm'),
      textFacet('colour'),
    ],
    values: () => ({
      finish: [pick(FINISHES)],
      thickness: [pick([0.8, 1, 1.25])],
      colour: [pick(COLOURS)],
    }),
  },
  {
    slug: 'faucets',
    name: 'Faucets',
    nouns: ['basin mixer', 'wall mixer', 'shower', 'sink tap', 'pillar cock'],
    words: ['single lever', 'brass', 'chrome plated', 'quarter turn', 'wall mounted'],
    facets: [enumFacet('finish', ['chrome', 'matt_black', 'brushed_gold', 'rose_gold'])],
    values: () => ({ finish: [pick(['chrome', 'matt_black', 'brushed_gold', 'rose_gold'])] }),
  },
  {
    slug: 'kitchen-hardware',
    name: 'Kitchen & hardware',
    nouns: ['soft close hinge', 'drawer channel', 'cabinet handle', 'tandem box', 'corner unit'],
    words: ['stainless steel', 'full extension', 'heavy duty', 'concealed', 'telescopic'],
    facets: [enumFacet('type', ['hinge', 'channel', 'handle', 'basket'])],
    values: () => ({ type: [pick(['hinge', 'channel', 'handle', 'basket'])] }),
  },
  {
    slug: 'lighting',
    name: 'Lighting',
    nouns: ['led panel light', 'downlight', 'strip light', 'pendant lamp', 'tube light'],
    words: ['warm white', 'cool daylight', 'slim', 'surface mounted', 'dimmable'],
    facets: [numberFacet('wattage', 'W'), numberFacet('colour_temperature', 'K')],
    values: () => ({
      wattage: [pick([6, 9, 12, 15, 18, 24])],
      colour_temperature: [pick([3000, 4000, 6500])],
    }),
  },
];
const BRANDS = ['Century', 'Greenply', 'Kajaria', 'Somany', 'Greenlam', 'Merino', 'Jaquar', 'Hindware', 'Hettich', 'Ebco', 'Philips', 'Havells', 'Wipro', 'Orient', 'Asian', 'Nitco', 'Johnson', 'Kitply', 'Durian', 'Cera']; // prettier-ignore

const categories: CatalogueCategory[] = KINDS.map((kind, position) => ({
  id: `cat_${String(position).padStart(26, '0')}`,
  parentId: null,
  slug: kind.slug,
  name: kind.name,
  position,
  facets: kind.facets,
}));

const documents: SearchDocument[] = Array.from({ length: PRODUCTS }, (_, i) => {
  const at = i % KINDS.length;
  const kind = KINDS[at] as Kind;
  const category = categories[at] as CatalogueCategory;
  const brand = pick(BRANDS);
  const noun = pick(kind.nouns);
  const sku = `${brand.slice(0, 3).toUpperCase()}-${String(i).padStart(5, '0')}`;
  return {
    id: `prd_${String(i).padStart(26, '0')}`,
    slug: `${brand}-${noun}-${i}`.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    version: 1,
    title: `${brand} ${pick(kind.words)} ${noun} ${i % 97}`,
    brand,
    description: `${pick(kind.words)} ${noun} by ${brand}, ${pick(kind.words)} and ${pick(kind.words)}, for homes and offices.`,
    category: { id: category.id, slug: category.slug, name: category.name },
    categoryPath: [category.id],
    categoryNames: [category.name],
    facets: kind.values(),
    skus: [sku, `${sku}-B`],
    image: null,
    publishedAt: new Date(Date.UTC(2026, 9, 1) + i * 60_000).toISOString(),
  };
});

const source: CatalogueSource = {
  byIds: async (ids) => ({
    documents: documents.filter((d) => ids.includes(d.id)),
    gone: [],
    next: null,
  }),
  page: async ({ after, limit = 200 }) => {
    const start = after ? documents.findIndex((d) => d.id === after) + 1 : 0;
    const page = documents.slice(start, start + limit);
    return {
      documents: page,
      gone: [],
      next: start + limit < documents.length ? (page.at(-1)?.id ?? null) : null,
    };
  },
  tree: async () => categories,
  // Every product offered, at a spread of prices and dispatch days.
  offerFacts: async (ids) =>
    ids.map((productId) => {
      const n = Number(productId.slice(4));
      return {
        productId,
        offered: true,
        pricePaise: String(10_000 + ((n * 7_919) % 6_000_000)),
        inStock: n % 5 !== 0,
        dispatchDays: [1, 2, 3, 5, 7][n % 5] ?? 2,
        at: '2026-10-18T00:00:00.000Z',
      };
    }),
};

const QUERIES: Record<string, Record<string, string>[]> = {
  words: [
    'century plywood',
    'vitrified floor tile',
    'soft close hinge',
    'basin mixer chrome',
    'led panel light',
    'greenlam laminate sheet',
  ].map((q) => ({ q })),
  typo: ['plywod', 'lamnate sheet', 'vitrifed tile', 'basin mixr', 'downlihgt', 'hetich hinge'].map(
    (q) => ({ q }),
  ),
  synonym: ['ply', 'wp plywood', 'lam', 'tiles', 'marine ply', 'tile'].map((q) => ({ q })),
  facets: [
    { category: 'plywood-boards', 'f.thickness': '18' },
    { q: 'plywood', category: 'plywood-boards', 'f.grade': 'bwp', 'f.thickness': '12' },
    { q: 'floor tile', category: 'tiles', 'f.finish': 'matt' },
    { category: 'lighting', 'f.wattage': '12', brand: 'Philips' },
    { q: 'laminate', category: 'laminates-veneers', 'f.colour': 'walnut' },
  ],
  sku: [{ q: 'CEN-00010' }, { q: 'jaq-00123-b' }],
};

const percentile = (sorted: number[], p: number) =>
  sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;

const container = process.env.OPENSEARCH_URL ? undefined : await startOpenSearch({ heap: '512m' });
const opensearch = createOpenSearch({ url: process.env.OPENSEARCH_URL ?? container?.url ?? '' });
const alias = `bench_${Date.now().toString(36)}`;
const search = createSearch({ opensearch, alias, source, clock: systemClock });
const app = await buildApp({ auth: { authenticate: async () => null }, search });
let failed = false;
try {
  const loadStarted = performance.now();
  const rebuilt = await search.rebuild();
  const loadMs = performance.now() - loadStarted;
  process.stdout.write(
    `Loaded ${rebuilt.documents} products into ${rebuilt.index} in ${(loadMs / 1000).toFixed(1)} s\n`,
  );

  let sent = 0;
  const run = async (query: Record<string, string>) => {
    // Each from its own address: the route's per-client limit is not what is measured.
    sent += 1;
    const remoteAddress = `10.${(sent >> 16) & 255}.${(sent >> 8) & 255}.${sent & 255}`;
    const started = performance.now();
    const res = await app.inject({
      method: 'GET',
      url: '/v1/search/products',
      query,
      remoteAddress,
    });
    const ms = performance.now() - started;
    if (res.statusCode !== 200)
      throw new Error(`${JSON.stringify(query)}: HTTP ${res.statusCode} ${res.body}`);
    return { ms, total: (res.json() as { total: number }).total };
  };
  const all = Object.values(QUERIES).flat();
  for (let i = 0; i < WARM_UP; i += 1) await run(all[i % all.length] as Record<string, string>);

  process.stdout.write(
    `\n${'kind'.padEnd(9)} ${'p50 ms'.padStart(7)} ${'p95 ms'.padStart(7)} ${'max ms'.padStart(7)}  hits (first query)\n`,
  );
  for (const [kind, queries] of Object.entries(QUERIES)) {
    const times: number[] = [];
    let firstTotal = 0;
    for (let i = 0; i < RUNS_PER_KIND; i += 1) {
      const { ms, total } = await run(queries[i % queries.length] as Record<string, string>);
      if (i === 0) firstTotal = total;
      times.push(ms);
    }
    times.sort((a, b) => a - b);
    const p95 = percentile(times, 95);
    if (p95 > BUDGET_MS) failed = true;
    process.stdout.write(
      `${kind.padEnd(9)} ${percentile(times, 50).toFixed(1).padStart(7)} ${p95.toFixed(1).padStart(7)} ${(times.at(-1) ?? 0).toFixed(1).padStart(7)}  ${firstTotal}\n`,
    );
  }
  process.stdout.write(
    failed
      ? `\nOver the ${BUDGET_MS} ms budget.\n`
      : `\nEvery kind's p95 is within ${BUDGET_MS} ms.\n`,
  );
} finally {
  await app.close();
  for (const name of await search.index.versions()) await opensearch.call('DELETE', `/${name}`);
  await container?.stop();
}
process.exit(failed ? 1 : 0);
