// Languages in the console (adaptability.md §9, R3-35): the list in words and the changes its steps
// draft; D42 (a language added here goes live only with a reviewed pack); coverage per namespace;
// core-api's problems by key and line; spreadsheets out (English beside each key, blanks for
// missing ones, formulas defused) and back in (quotes, line breaks, separators, defused cells,
// names an object inherits refused); a pack file read for import.
import { buildAppManifest, type I18nManifest } from '@platform/contracts/i18n-manifest';
import { describe, expect, it } from 'vitest';
import {
  addableLanguages,
  appCoverageText,
  appsFromCsv,
  coverageRows,
  languageMoves,
  languageName,
  languagesPath,
  listChanges,
  MAX_PACK_BYTES,
  packCsv,
  packFileName,
  packFileText,
  packFits,
  packJson,
  packMoves,
  packOf,
  parseCsv,
  percentOf,
  percentText,
  problemList,
  problemsByKey,
  readPackFile,
  restoredCell,
  reviewedPack,
  reviewerFrom,
  revisionFrom,
  servedStatus,
  shownApps,
  withStatus,
  type AppsCoverage,
  type PackBody,
} from '../src/lib/languages';

const HEADER = 'app,namespace,key,English,translation';

const MANIFEST: I18nManifest = {
  web: buildAppManifest('web', [
    {
      namespace: 'orders',
      en: {
        title: 'Your orders',
        formula: '=SUM(A1)',
        quote: 'Say "hi", then go',
      },
    },
  ]),
  pro: buildAppManifest('pro', [{ namespace: 'jobs', en: { today: 'Jobs today' } }]),
};

const TAMIL = { code: 'ta' as const };

describe('languages in words and the list', () => {
  it('names a language in English with its own name, English alone', () => {
    expect(languageName('ta')).toBe('Tamil (தமிழ்)');
    expect(languageName('ta', 'Tamizh')).toBe('Tamil (Tamizh)');
    expect(languageName('en')).toBe('English');
  });

  it('serves a runtime language set live as a draft until its pack is reviewed (D42)', () => {
    expect(servedStatus({ code: 'ta', status: 'live' }, null)).toBe('draft');
    expect(servedStatus({ code: 'ta', status: 'live' }, 'draft-machine')).toBe('draft');
    expect(servedStatus({ code: 'ta', status: 'live' }, 'reviewed')).toBe('live');
    expect(servedStatus({ code: 'hi', status: 'live' }, null)).toBe('live');
    expect(servedStatus({ code: 'ta', status: 'hidden' }, 'reviewed')).toBe('hidden');
  });

  it('drafts the whole list with one language set, and refuses steps the list does not take', () => {
    expect(withStatus(undefined, 'ta', 'draft')).toEqual([
      { code: 'en', status: 'live' },
      { code: 'hi', status: 'draft' },
      { code: 'kn', status: 'draft' },
      { code: 'ta', status: 'draft' },
    ]);
    const listed = [{ code: 'ta', status: 'draft', endonym: 'Tamizh' }];
    expect(withStatus(listed, 'ta', 'live')).toContainEqual({
      code: 'ta',
      status: 'live',
      endonym: 'Tamizh',
    });
    expect(withStatus(undefined, 'hi', 'live')).toContainEqual({ code: 'hi', status: 'live' });
    // English is always live; Hindi and Kannada ship, so they are never hidden.
    expect(withStatus(undefined, 'en', 'draft')).toBeNull();
    expect(withStatus(undefined, 'hi', 'hidden')).toBeNull();
    // Not a language, not a status, or no change at all.
    expect(withStatus(undefined, 'xx', 'draft')).toBeNull();
    expect(withStatus(undefined, 'ta', 'gone')).toBeNull();
    expect(withStatus(undefined, 'hi', 'draft')).toBeNull();
  });

  it('offers the known languages not on the list, by English name', () => {
    const addable = addableLanguages([{ code: 'ta', status: 'draft' }]);
    expect(addable.map((a) => a.value)).not.toContain('ta');
    expect(addable.map((a) => a.value)).not.toContain('en');
    expect(addable.map((a) => a.value)).not.toContain('hi');
    expect(addable).toHaveLength(19);
    expect(addable[0]).toEqual({ value: 'as', label: 'Assamese (অসমীয়া)' });
  });

  it('says what a drafted list changes, one line a language', () => {
    const before = [
      { code: 'ta', status: 'draft' },
      { code: 'te', status: 'live' },
      { code: 'ml', status: 'draft' },
    ];
    const after = [
      { code: 'ta', status: 'live' },
      { code: 'ml', status: 'draft', endonym: 'Malayalam' },
      { code: 'mr', status: 'draft' },
    ];
    expect(listChanges(before, after)).toEqual([
      'Tamil (தமிழ்): Draft → Live',
      'Malayalam (മലയാളം): renamed Malayalam',
      'Marathi (मराठी): added as Draft',
      'Telugu (తెలుగు): left out',
    ]);
    expect(listChanges(before, before)).toEqual([]);
  });

  it('offers status steps, live only with a reviewed pack for a runtime language', () => {
    const none = { live: false, draft: false, hide: false };
    expect(languageMoves({ code: 'en', status: 'live' }, null, true)).toEqual(none);
    expect(languageMoves({ code: 'ta', status: 'draft' }, 'reviewed', false)).toEqual(none);
    expect(languageMoves({ code: 'hi', status: 'draft' }, null, true)).toEqual({
      live: true,
      draft: false,
      hide: false,
    });
    expect(languageMoves({ code: 'ta', status: 'draft' }, null, true)).toEqual({
      live: false,
      draft: false,
      hide: true,
      liveBlocked: expect.stringMatching(/marked reviewed/),
    });
    expect(languageMoves({ code: 'ta', status: 'draft' }, 'reviewed', true)).toEqual({
      live: true,
      draft: false,
      hide: true,
    });
    expect(languageMoves({ code: 'ta', status: 'live' }, 'reviewed', true)).toEqual({
      live: false,
      draft: true,
      hide: true,
    });
    expect(languageMoves({ code: 'ta', status: 'hidden' }, 'draft-machine', true)).toMatchObject({
      live: false,
      draft: true,
      hide: false,
      liveBlocked: expect.any(String),
    });
  });

  it('returns forms to the list or a language, never elsewhere', () => {
    expect(languagesPath('/settings/languages')).toBe('/settings/languages');
    expect(languagesPath('/settings/languages/ta')).toBe('/settings/languages/ta');
    expect(languagesPath('/settings/languages/ta/x')).toBe('/settings/languages');
    expect(languagesPath('https://evil.example')).toBe('/settings/languages');
    expect(languagesPath(null)).toBe('/settings/languages');
  });
});

describe('coverage', () => {
  it('counts as core-api does: rounded down to one decimal, nothing is 0', () => {
    expect(percentOf(23, 25)).toBe(92);
    expect(percentOf(12, 13)).toBe(92.3);
    expect(percentOf(2, 3)).toBe(66.6);
    expect(percentOf(0, 0)).toBe(0);
    expect(percentText(92)).toBe('92%');
    expect(percentText(92.3)).toBe('92.3%');
  });

  it('lists each app’s namespaces, the least covered first', () => {
    const apps: AppsCoverage = {
      web: {
        translated: 24,
        total: 27,
        percent: 88.8,
        namespaces: {
          site: { translated: 23, total: 25, missing: ['a', 'b'] },
          menu: { translated: 1, total: 2, missing: ['c'] },
        },
      },
      pro: { translated: 0, total: 0, percent: 0, namespaces: {} },
    };
    expect(coverageRows(apps)).toEqual([
      { app: 'web', namespace: 'menu', translated: 1, total: 2, missing: ['c'], percent: 50 },
      {
        app: 'web',
        namespace: 'site',
        translated: 23,
        total: 25,
        missing: ['a', 'b'],
        percent: 92,
      },
    ]);
    expect(appCoverageText('web', apps.web)).toBe('Website 88.8% (24 of 27 keys)');
    const withPro: AppsCoverage = {
      ...apps,
      pro: {
        translated: 1,
        total: 1,
        percent: 100,
        namespaces: { jobs: { translated: 1, total: 1, missing: [] } },
      },
    };
    expect(coverageRows(withPro, ['web']).map((r) => r.app)).toEqual(['web', 'web']);
  });

  it('shows Pro only where the edition has the Pro app (FE-09)', () => {
    expect(shownApps({ 'app.pro': true })).toEqual(['web', 'pro']);
    expect(shownApps({ 'app.pro': false })).toEqual(['web']);
    // A view without the part (an older core-api) hides nothing.
    expect(shownApps({})).toEqual(['web', 'pro']);
  });
});

describe('problems', () => {
  it('puts core-api’s problems by key, with the spreadsheet line of each', () => {
    expect(
      problemsByKey(
        [
          'web.orders.title: has nothing where the English has {city}',
          'apps.web.orders: Invalid key',
          'and 3 more',
        ],
        { 'web.orders.title': 4 },
      ),
    ).toEqual([
      { key: 'web.orders.title', message: 'has nothing where the English has {city}', line: 4 },
      { key: 'web.orders', message: 'Invalid key' },
      { key: 'pack', message: 'and 3 more' },
    ]);
  });

  it('reads every problem of a refusal, strings only', () => {
    const many = Array.from({ length: 250 }, (_, i) => `web.a.k${i}: wrong`);
    expect(problemList({ error: { details: { problems: many } } })).toHaveLength(201);
    expect(problemList({ error: { details: { problems: ['a: b', 7] } } })).toEqual(['a: b']);
    expect(problemList({ error: {} })).toEqual([]);
    expect(problemList(undefined)).toEqual([]);
  });
});

describe('spreadsheets', () => {
  it('parses RFC 4180: quotes, doubled quotes, line breaks in a cell, CRLF, empty lines', () => {
    const rows = parseCsv('a,b\r\n"x, y","He said ""hi""\nthere"\n\n c ,d');
    expect(rows).toEqual([
      { line: 1, cells: ['a', 'b'] },
      { line: 2, cells: ['x, y', 'He said "hi"\nthere'] },
      { line: 5, cells: [' c ', 'd'] },
    ]);
  });

  it('drops a byte-order mark and reads tab or semicolon separators', () => {
    expect(parseCsv('﻿a,b')).toEqual([{ line: 1, cells: ['a', 'b'] }]);
    expect(parseCsv('a\tb\nc\td')[1]).toEqual({ line: 2, cells: ['c', 'd'] });
    expect(parseCsv('a;b\nc;d')[1]).toEqual({ line: 2, cells: ['c', 'd'] });
    expect(parseCsv('ab"c')).toEqual([{ line: 1, cells: ['ab"c'] }]);
    expect(parseCsv('')).toEqual([]);
  });

  it('reads back a cell the export defused', () => {
    expect(restoredCell("'=SUM(A1)")).toBe('=SUM(A1)');
    expect(restoredCell("'-5 days")).toBe('-5 days');
    expect(restoredCell("'quoted'")).toBe("'quoted'");
  });

  it('reads translations by app, namespace and key; a blank one is missing', () => {
    const read = appsFromCsv(
      [
        'App,Namespace,Key,english,Translation',
        'web,orders,title,Your orders,உங்கள் ஆர்டர்கள்',
        'web,orders,help,"Read <link>how</link>.",',
        "pro,jobs,today,Jobs today,'=இன்று",
      ].join('\r\n'),
    );
    expect(read).toEqual({
      ok: true,
      apps: { web: { orders: { title: 'உங்கள் ஆர்டர்கள்' } }, pro: { jobs: { today: '=இன்று' } } },
      lines: { 'web.orders.title': 2, 'web.orders.help': 3, 'pro.jobs.today': 4 },
      translated: 2,
    });
  });

  it('skips rows a spreadsheet saved blank, and keeps line breaks in a cell as LF', () => {
    const read = appsFromCsv(
      [HEADER, ',,,,', 'web,orders,title,Your orders,"ஒன்று\r\nஇரண்டு"', ' , , , , '].join('\r\n'),
    );
    expect(read).toEqual({
      ok: true,
      apps: { web: { orders: { title: 'ஒன்று\nஇரண்டு' } } },
      lines: { 'web.orders.title': 3 },
      translated: 1,
    });
  });

  it('refuses a quote never closed, naming the line it opened on', () => {
    const read = appsFromCsv(
      [HEADER, 'web,orders,title,,"உங்கள்', 'web,orders,quote,,x', 'pro,jobs,today,,y'].join('\n'),
    );
    expect(read).toEqual({
      ok: false,
      problems: [{ line: 2, message: expect.stringMatching(/never closed/) }],
    });
  });

  it('refuses a file without the columns, and too many rows', () => {
    expect(appsFromCsv('')).toEqual({
      ok: false,
      problems: [{ line: 0, message: expect.stringMatching(/names the columns/) }],
    });
    expect(appsFromCsv('key,translation\nx,y')).toMatchObject({
      ok: false,
      problems: [{ line: 1 }],
    });
    const huge = `${HEADER}${'\nweb,a,b,,'.repeat(40_001)}`;
    expect(appsFromCsv(huge)).toMatchObject({ ok: false, problems: [{ line: 0 }] });
  });

  it('names each row’s problem by line, and stops after fifty', () => {
    const read = appsFromCsv(
      [
        HEADER,
        'site,orders,title,,x',
        'web,__proto__,polluted,,x',
        'web,orders,constructor,,x',
        'web,orders,bad key,,x',
        'web,orders,title,,one',
        'web,orders,title,,two',
        `web,orders,long,,${'அ'.repeat(4_001)}`,
      ].join('\n'),
    );
    expect(read).toEqual({
      ok: false,
      problems: [
        { line: 2, message: '“site” is not an app: web or pro.' },
        { line: 3, message: 'The namespace or key is not one as exported.' },
        { line: 4, message: 'The namespace or key is not one as exported.' },
        { line: 5, message: 'The namespace or key is not one as exported.' },
        { line: 7, message: 'web.orders.title is already on line 6.' },
        { line: 8, message: 'web.orders.long: at most 4000 characters.' },
      ],
    });
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    const many = appsFromCsv([HEADER, ...Array.from({ length: 60 }, () => 'x,a,b,,c')].join('\n'));
    expect(many.ok).toBe(false);
    if (!many.ok) {
      expect(many.problems).toHaveLength(51);
      expect(many.problems[50]).toEqual({ line: 0, message: 'and 10 more' });
    }
  });

  it('exports every key with its English, the translation or a blank, formulas defused', () => {
    const pack: PackBody = {
      apps: { web: { orders: { title: 'உங்கள் ஆர்டர்கள்', formula: '-5 நாட்கள்' } } },
    };
    const csv = packCsv(MANIFEST, pack);
    expect(csv.split('\r\n')).toEqual([
      HEADER,
      "web,orders,formula,'=SUM(A1),'-5 நாட்கள்",
      'web,orders,quote,"Say ""hi"", then go",',
      'web,orders,title,Your orders,உங்கள் ஆர்டர்கள்',
      'pro,jobs,today,Jobs today,',
      '',
    ]);
    // Back in, the same translations: a spreadsheet round trip loses nothing.
    expect(appsFromCsv(csv)).toMatchObject({ ok: true, apps: pack.apps, translated: 2 });
    expect(packCsv(MANIFEST, null).split('\r\n')).toHaveLength(6);
    // A tree without Pro (a Materials product) has no Pro manifest: no Pro rows.
    expect(packCsv({ web: MANIFEST.web }, null)).not.toContain('pro,');
    expect(packCsv({ web: MANIFEST.web }, null).split('\r\n')).toHaveLength(5);
  });

  it('builds a pack from a spreadsheet: the language’s facts, the templates in force, not reviewed', () => {
    expect(packOf(TAMIL, { web: { orders: { title: 'x' } } })).toEqual({
      format: 'brand:translation-pack/1',
      lang: 'ta',
      tag: 'ta-IN',
      endonym: 'தமிழ்',
      script: 'Tamil',
      apps: { web: { orders: { title: 'x' } } },
      templates: {},
      reviewStatus: 'draft-machine',
    });
    const kept = packOf(
      { ...TAMIL, endonym: 'Tamizh', inForce: { templates: { 'hold.held': { category: 'x' } } } },
      {},
    );
    expect(kept).toMatchObject({
      endonym: 'Tamizh',
      templates: { 'hold.held': { category: 'x' } },
    });
  });

  it('exports JSON as the pack in force, or an empty pack to fill', () => {
    expect(JSON.parse(packJson(TAMIL, null))).toMatchObject({ lang: 'ta', apps: {} });
    expect(JSON.parse(packJson(TAMIL, { lang: 'ta', reviewer: 'Meena' }))).toEqual({
      lang: 'ta',
      reviewer: 'Meena',
    });
    expect(packFileName('ta', 'csv', new Date('2026-10-27T20:00:00Z'))).toBe(
      'pack-ta-2026-10-28.csv',
    );
  });
});

describe('a pack file for import', () => {
  const csv = `${HEADER}\nweb,orders,title,Your orders,உங்கள்`;

  it('builds a spreadsheet into a pack, keeping its lines', () => {
    const read = readPackFile('ta.csv', csv, TAMIL);
    expect(read).toMatchObject({
      ok: true,
      from: 'csv',
      pack: { lang: 'ta', apps: { web: { orders: { title: 'உங்கள்' } } } },
      lines: { 'web.orders.title': 2 },
    });
    expect(readPackFile('ta.csv', 'nope', TAMIL)).toMatchObject({
      ok: false,
      error: 'language_pack_csv',
    });
  });

  it('takes a JSON pack as is, only for its own language', () => {
    expect(readPackFile('ta.json', '﻿{"lang":"ta","apps":{}}', TAMIL)).toEqual({
      ok: true,
      pack: { lang: 'ta', apps: {} },
      lines: {},
      from: 'json',
    });
    expect(readPackFile('pack', '{"lang":"ta"}', TAMIL)).toMatchObject({ ok: true, from: 'json' });
    expect(readPackFile('pack.json', '{bad', TAMIL)).toEqual({
      ok: false,
      error: 'language_pack_file',
      problems: [],
    });
    expect(readPackFile('pack.json', '{"lang":"hi"}', TAMIL)).toEqual({
      ok: false,
      error: 'language_pack_lang',
      problems: [{ line: 0, message: 'This pack is for Hindi (हिन्दी), not Tamil (தமிழ்).' }],
    });
    expect(readPackFile('pack.json', '{"lang":"xx"}', TAMIL)).toMatchObject({
      problems: [{ message: 'This pack is for xx, not Tamil (தமிழ்).' }],
    });
  });

  it('keeps a pack within core-api’s size', () => {
    expect(packFits({ lang: 'ta' })).toBe(true);
    expect(packFits({ text: 'a'.repeat(MAX_PACK_BYTES) })).toBe(false);
    // The check's body is `{ pack }`: a pack at the limit does not leave room for it.
    expect(packFits('a'.repeat(MAX_PACK_BYTES - 2))).toBe(false);
    // A value JSON cannot write does not fit, and does not throw.
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;
    expect(packFits(cyclic)).toBe(false);
  });

  it('refuses a JSON pack too large or nested too deep before reading it', () => {
    const large = `{"lang":"ta","x":"${'a'.repeat(MAX_PACK_BYTES)}"}`;
    expect(readPackFile('pack.json', large, TAMIL)).toEqual({
      ok: false,
      error: 'language_pack_large',
      problems: [],
    });
    const deep = `{"lang":"ta","x":${'['.repeat(5_000)}${']'.repeat(5_000)}}`;
    expect(readPackFile('pack.json', deep, TAMIL)).toEqual({
      ok: false,
      error: 'language_pack_file',
      problems: [],
    });
    const named = readPackFile('pack.json', `{"lang":"${'x'.repeat(500)}"}`, TAMIL);
    expect(named.ok).toBe(false);
    if (!named.ok) expect(named.problems[0]!.message.length).toBeLessThan(100);
  });

  it('reads a file as UTF-8, or UTF-16 with its mark; anything else is refused', () => {
    const text = `${HEADER}\nweb,orders,title,Your orders,உங்கள்`;
    expect(packFileText(new TextEncoder().encode(text))).toBe(text);
    const utf16 = new Uint8Array(2 + text.length * 2);
    utf16.set([0xff, 0xfe]);
    for (let i = 0; i < text.length; i += 1) {
      const unit = text.charCodeAt(i);
      utf16[2 + i * 2] = unit & 0xff;
      utf16[3 + i * 2] = unit >> 8;
    }
    expect(packFileText(utf16)).toBe(text);
    // Windows-1252 "é": not UTF-8.
    expect(packFileText(new Uint8Array([0x61, 0xe9, 0x0a]))).toBeNull();
  });
});

describe('review and steps', () => {
  it('names the reviewer, and marks the pack reviewed as a new body', () => {
    expect(reviewerFrom('  Meena S ')).toBe('Meena S');
    expect(reviewerFrom('   ')).toBeNull();
    expect(reviewerFrom('a'.repeat(121))).toBeNull();
    expect(reviewerFrom(5)).toBeNull();
    const pack: PackBody = { lang: 'ta', reviewStatus: 'draft-machine' };
    expect(reviewedPack(pack, 'Meena')).toEqual({
      lang: 'ta',
      reviewStatus: 'reviewed',
      reviewer: 'Meena',
    });
    expect(pack.reviewStatus).toBe('draft-machine');
  });

  it('reads the revision the reviewer saw, or nothing', () => {
    expect(revisionFrom('3')).toBe(3);
    expect(revisionFrom('0')).toBeNull();
    expect(revisionFrom('03')).toBeNull();
    expect(revisionFrom('3.5')).toBeNull();
    expect(revisionFrom('')).toBeNull();
    expect(revisionFrom(null)).toBeNull();
  });

  it('offers import and review to customise:manage, templates to templates:manage', () => {
    const pack: PackBody = { reviewStatus: 'draft-machine', templates: { 'hold.held': {} } };
    expect(packMoves(['customise:manage', 'templates:manage'], pack, false)).toEqual({
      import: true,
      review: true,
      templates: true,
    });
    expect(packMoves(['customise:manage'], pack, true)).toEqual({
      import: true,
      review: false,
      templates: false,
    });
    expect(packMoves(['customise:manage'], { reviewStatus: 'reviewed' }, false).review).toBe(false);
    expect(packMoves(['customise:read', 'templates:manage'], null, false)).toEqual({
      import: false,
      review: false,
      templates: false,
    });
    expect(packMoves(['templates:manage'], { templates: {} }, false).templates).toBe(false);
  });
});
