// The build's i18n manifest and translation packs (R3-34, docs/design/adaptability.md §9, §13):
// the manifest is deterministic and keeps each key's shape; a pack's message with a broken
// placeholder, an unknown key or the wrong script is refused with the key and what differs; a
// select keeps its options and a plural uses the language's categories; coverage counts what fits.
import { describe, expect, it } from 'vitest';
import {
  buildAppManifest,
  fingerprint,
  I18N_MANIFEST,
  manifestKey,
  packCoverage,
  packProblems,
  servablePackMessages,
  TranslationPack,
  type I18nManifest,
} from '../src/i18n-manifest';

const ORDERS = {
  namespace: 'orders',
  en: {
    title: 'Your orders',
    count: '{n, plural, one {# order} other {# orders}}',
    help: 'Read <link>how returns work</link>.',
    status: '{state, select, open {Open} closed {Closed} other {Unknown}}',
    code: 'GST',
  },
};
const MENU = { namespace: 'menu', en: { home: 'Home page', cart: 'Your cart' } };

const MANIFEST: I18nManifest = {
  web: buildAppManifest('web', [ORDERS, MENU]),
  pro: buildAppManifest('pro', [{ namespace: 'jobs', en: { today: 'Jobs today' } }]),
};

const pack = (apps: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  TranslationPack.parse({
    format: 'brand:translation-pack/1',
    lang: 'ta',
    tag: 'ta-IN',
    endonym: 'தமிழ்',
    script: 'Tamil',
    apps,
    reviewStatus: 'draft-machine',
    ...extra,
  });

const GOOD = {
  web: {
    orders: {
      title: 'உங்கள் ஆர்டர்கள்',
      count: '{n, plural, one {# ஆர்டர்} other {# ஆர்டர்கள்}}',
      help: '<link>திருப்பி அனுப்புவது எப்படி</link> படியுங்கள்.',
      status: '{state, select, open {திறந்தது} closed {மூடியது} other {தெரியாது}}',
    },
  },
};

describe('the manifest (R3-34)', () => {
  it('keeps each key’s shape, options and whether it is prose, sorted and fingerprinted', () => {
    const web = MANIFEST.web;
    expect(Object.keys(web.namespaces)).toEqual(['menu', 'orders']);
    expect(Object.keys(web.namespaces['orders']!.keys)).toEqual([
      'code',
      'count',
      'help',
      'status',
      'title',
    ]);
    expect(web.namespaces['orders']!.keys['count']).toEqual({
      shape: ['{n, plural}'],
      options: { n: { kind: 'plural', options: ['one', 'other'] } },
      // Its branches are sentences: a translation of them is in the language's script.
      prose: true,
      // The English, for translators' spreadsheets (R3-35).
      en: '{n, plural, one {# order} other {# orders}}',
    });
    expect(manifestKey('{n} × {size}').prose).toBe(false);
    expect(manifestKey('Read <link>how returns work</link>.')).toMatchObject({
      shape: ['<link>'],
      prose: true,
    });
    expect(web.format).toBe('brand:i18n-manifest/1');
    expect(web.hash).toMatch(/^[0-9a-f]{16}$/);
    // The same catalogues in another order give the same manifest.
    expect(buildAppManifest('web', [MENU, ORDERS])).toEqual(web);
    // An English text that changes no key or shape leaves the hash alone; a new key moves it.
    const reworded = buildAppManifest('web', [
      ORDERS,
      { ...MENU, en: { ...MENU.en, home: 'Start' } },
    ]);
    expect(reworded.namespaces['menu']!.keys['home']!.prose).toBe(false);
    expect(reworded.namespaces['menu']!.keys['cart']).toEqual(web.namespaces['menu']!.keys['cart']);
    // Rewording keeps the hash: the English is carried for translators, never fingerprinted.
    const rephrased = buildAppManifest('web', [
      ORDERS,
      { ...MENU, en: { ...MENU.en, cart: 'Your basket' } },
    ]);
    expect(rephrased.namespaces['menu']!.keys['cart']!.en).toBe('Your basket');
    expect(rephrased.hash).toBe(web.hash);
    const grown = buildAppManifest('web', [ORDERS, { ...MENU, en: { ...MENU.en, more: 'More' } }]);
    expect(grown.hash).not.toBe(web.hash);
    expect(() => buildAppManifest('web', [MENU, MENU])).toThrow(/declared twice/);
  });

  it('fingerprints texts stably', () => {
    expect(fingerprint('abc')).toBe(fingerprint('abc'));
    expect(fingerprint('abc')).not.toBe(fingerprint('abd'));
    expect(fingerprint('')).toMatch(/^[0-9a-f]{16}$/);
  });

  it('is generated for each app the tree has, the customer site always', () => {
    expect(I18N_MANIFEST.web.app).toBe('web');
    for (const [app, manifest] of Object.entries(I18N_MANIFEST)) expect(manifest.app).toBe(app);
  });

  it('treats an app the tree does not have as one with no keys', () => {
    const webOnly = { web: MANIFEST.web };
    expect(packProblems(pack({ pro: { jobs: { today: 'இன்று' } } }), webOnly)).toEqual([
      'pro.jobs: not a namespace of pro',
    ]);
    const coverage = packCoverage(pack({}), webOnly);
    expect(coverage.pro).toEqual({ translated: 0, total: 0, percent: 0, namespaces: {} });
    expect(
      servablePackMessages(pack({ pro: { jobs: { today: 'இன்று' } } }), 'pro', webOnly),
    ).toEqual({});
  });
});

describe('a translation pack (R3-34)', () => {
  it('fits when every message keeps its English shape and is in its script', () => {
    expect(packProblems(pack(GOOD), MANIFEST)).toEqual([]);
  });

  it('refuses a broken placeholder with the key and the difference', () => {
    const broken = pack({
      web: { orders: { ...GOOD.web.orders, count: '{count, plural, other {# ஆர்டர்கள்}}' } },
    });
    expect(packProblems(broken, MANIFEST)).toEqual([
      'web.orders.count: has {count, plural} where the English has {n, plural}',
    ]);
    const unparsable = pack({ web: { orders: { title: 'உங்கள் {ஆர்டர்' } } });
    expect(packProblems(unparsable, MANIFEST)[0]).toMatch(/^web\.orders\.title: does not parse/);
    const lostTag = pack({ web: { orders: { help: 'திருப்பி அனுப்புவது எப்படி படியுங்கள்.' } } });
    expect(packProblems(lostTag, MANIFEST)).toEqual([
      'web.orders.help: has nothing where the English has <link>',
    ]);
  });

  it('refuses an unknown key or namespace: a pack never adds one', () => {
    const extra = pack({ web: { orders: { refund: 'பணம் திரும்ப' }, ghosts: { a: 'ஆ' } } });
    expect(packProblems(extra, MANIFEST)).toEqual([
      'web.orders.refund: not a key (a pack never adds one)',
      'web.ghosts: not a namespace of web',
    ]);
    // Inherited names are not keys either.
    expect(packProblems(pack({ web: { orders: { toString: 'x' } } }), MANIFEST)).toHaveLength(1);
  });

  it('refuses a namespace named like an inherited member instead of crashing', () => {
    const odd = pack({ web: { constructor: { a: 'ஆ' }, toString: { b: 'ஆ' } } });
    expect(packProblems(odd, MANIFEST)).toEqual([
      'web.constructor: not a namespace of web',
      'web.toString: not a namespace of web',
    ]);
    expect(servablePackMessages(odd, 'web', MANIFEST)).toEqual({});
    expect(packCoverage(odd, MANIFEST).web.translated).toBe(0);
  });

  it('refuses a sentence in the wrong script, but not a code that is the same everywhere', () => {
    const wrong = pack({ web: { orders: { title: 'Your orders', code: 'GST' } } });
    expect(packProblems(wrong, MANIFEST)).toEqual(['web.orders.title: is not written in Tamil']);
    const hindi = pack({ web: { orders: { title: 'आपके ऑर्डर' } } });
    expect(packProblems(hindi, MANIFEST)).toEqual(['web.orders.title: is not written in Tamil']);
  });

  it('keeps a select’s options and a plural within the language’s categories', () => {
    const select = pack({
      web: { orders: { status: '{state, select, open {திறந்தது} other {தெரியாது}}' } },
    });
    expect(packProblems(select, MANIFEST)).toEqual([
      'web.orders.status: {state, select} has open other, not closed open other',
    ]);
    const plural = pack({
      web: { orders: { count: '{n, plural, one {# ஆர்டர்} few {# ஆர்டர்} other {# ஆர்டர்கள்}}' } },
    });
    expect(packProblems(plural, MANIFEST)).toEqual([
      'web.orders.count: {n, plural} has few, not a category of ta-IN',
    ]);
    const exact = pack({ web: { orders: { count: '{n, plural, =0 {இல்லை} other {# ஆர்டர்}}' } } });
    expect(packProblems(exact, MANIFEST)).toEqual([]);
  });

  it('checks its language: known, not English, its own tag and script, a reviewer when reviewed', () => {
    const parse = (extra: Record<string, unknown>) =>
      TranslationPack.safeParse({
        format: 'brand:translation-pack/1',
        lang: 'ta',
        tag: 'ta-IN',
        endonym: 'தமிழ்',
        script: 'Tamil',
        apps: {},
        reviewStatus: 'draft-machine',
        ...extra,
      });
    expect(parse({}).success).toBe(true);
    expect(parse({}).data?.templates).toEqual({});
    expect(parse({ lang: 'en', tag: 'en-IN', script: 'Latin' }).success).toBe(false);
    expect(parse({ lang: 'xx' }).success).toBe(false);
    expect(parse({ tag: 'ta-LK' }).success).toBe(false);
    expect(parse({ script: 'Devanagari' }).success).toBe(false);
    expect(parse({ reviewStatus: 'reviewed' }).success).toBe(false);
    expect(parse({ reviewStatus: 'reviewed', reviewer: 'K. Selvi' }).success).toBe(true);
    expect(parse({ apps: { seller: {} } }).success).toBe(false);
    expect(parse({ apps: { web: { orders: { title: '' } } } }).success).toBe(false);
  });

  it('reports coverage per app and namespace, with what is missing', () => {
    const half = pack({
      web: { orders: { title: GOOD.web.orders.title, count: '{x}' } },
      pro: { jobs: { today: 'இன்றைய வேலைகள்' } },
    });
    const coverage = packCoverage(half, MANIFEST);
    expect(coverage.web).toMatchObject({ translated: 1, total: 7, percent: 14.2 });
    expect(coverage.web.namespaces['orders']).toEqual({
      translated: 1,
      total: 5,
      missing: ['code', 'count', 'help', 'status'],
    });
    expect(coverage.web.namespaces['menu']!.missing).toEqual(['cart', 'home']);
    expect(coverage.pro).toMatchObject({ translated: 1, total: 1, percent: 100 });
    expect(packCoverage(pack(GOOD), MANIFEST).web.percent).toBe(57.1);
  });

  it('reports an app with nothing to translate as 0 percent, not 100', () => {
    const empty: I18nManifest = { web: MANIFEST.web, pro: buildAppManifest('pro', []) };
    expect(packCoverage(pack(GOOD), empty).pro).toMatchObject({
      translated: 0,
      total: 0,
      percent: 0,
    });
  });

  it('serves only the messages that fit this release, so a changed key falls back alone', () => {
    const old = pack({
      web: { orders: { ...GOOD.web.orders, removed: 'பழையது' }, gone: { a: 'ஆ' } },
    });
    const served = servablePackMessages(old, 'web', MANIFEST);
    expect(served).toEqual({ orders: GOOD.web.orders });
    expect(servablePackMessages(old, 'pro', MANIFEST)).toEqual({});
  });
});
