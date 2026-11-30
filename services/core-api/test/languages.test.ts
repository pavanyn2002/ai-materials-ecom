// Languages at runtime (docs/design/adaptability.md §9, §13, §14; R3-34) with a sample Tamil pack
// (tests only, D42: no language is enabled): a pack's broken placeholder, unknown key or wrong
// script is refused at import with the key; a pack that fits is drafted in the register (one
// person, or two when it carries templates or is newly reviewed) and served per app with its
// coverage; a pack in force keeps serving when a release drops a key (per-key fallback, not A5's
// disabling); a runtime language is live only with a reviewed pack (D42); the public routes answer
// with ETags; the pack's templates become `<key>.ta` drafts in Templates.
import { buildAppManifest, type I18nManifest } from '@platform/contracts/i18n-manifest';
import { languagesFrom } from '@platform/contracts/locales';
import { AppError } from '@platform/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { coreModules } from '../src/app';
import { disablePlan } from '../src/modules/customise';
import {
  createLanguages,
  I18N_LANGUAGES,
  MAX_PACK_BYTES,
  packItemProblems,
  TRANSLATION_PACK,
  withoutProviderRefs,
} from '../src/modules/languages';
import { MESSAGE_TRANSLATIONS } from '../src/modules/templates';
import type {
  SettingDefinition,
  SettingsReader,
  SettingType,
  ValueOf,
} from '../src/modules/settings';
import { PRINCIPALS, startHarness, type Harness } from './harness';

/** A build's manifest, made from two small catalogues (the real ones are the apps' tests'). */
const MANIFEST: I18nManifest = {
  web: buildAppManifest('web', [
    {
      namespace: 'site',
      en: {
        navServices: 'Services',
        language: 'Language',
        cityYours: 'Your city: {city}. Choose another city',
      },
    },
  ]),
  pro: buildAppManifest('pro', [{ namespace: 'app', en: { language: 'Language' } }]),
};

const TAMIL_SITE = {
  navServices: 'சேவைகள்',
  cityYours: 'உங்கள் நகரம்: {city}. வேறு நகரத்தைத் தேர்ந்தெடுக்கவும்',
};

const pack = (extra: Record<string, unknown> = {}) => ({
  format: 'brand:translation-pack/1',
  lang: 'ta',
  tag: 'ta-IN',
  endonym: 'தமிழ்',
  script: 'Tamil',
  apps: { web: { site: TAMIL_SITE } },
  reviewStatus: 'draft-machine',
  ...extra,
});

/** A Tamil text in place of each run of Hindi: the Hindi template's shape, in Tamil script. */
const tamilOf = (value: unknown): unknown => {
  if (typeof value === 'string') return value.replace(/[ऀ-ॿ]+/g, 'தமிழ்');
  if (Array.isArray(value)) return value.map(tamilOf);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, tamilOf(v)]));
  }
  return value;
};
const REPLIED_TA = tamilOf(MESSAGE_TRANSLATIONS['support.ticket.replied']!.hi);

/** The language list as `i18n.languages.list` would hold it; the rest of the register as shipped. */
const listed = (value: unknown): SettingsReader => ({
  at: <T extends SettingType>(d: SettingDefinition<T>) =>
    (d.key === I18N_LANGUAGES.key ? value : d.default) as ValueOf<T>,
  ref: (d) => ({ key: d.key, rowId: null, value: d.default }),
});

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const actorOf = (token: string) => {
  const principal = PRINCIPALS[token] as unknown as { userId: string; permissions: string[] };
  return { id: principal.userId, permissions: principal.permissions as never };
};
const languagesWith = (list: unknown = [{ code: 'ta', status: 'draft' }]) =>
  createLanguages({
    settings: listed(list),
    customise: h.deps.customise,
    templates: coreModules(h.deps).templateService,
    manifest: MANIFEST,
  });
const problemsOf = async (work: Promise<unknown>) =>
  work.then(
    () => [],
    (error: unknown) =>
      error instanceof AppError
        ? ((error.details as { problems?: string[] } | undefined)?.problems ?? [error.code])
        : [String(error)],
  );
const inject = (method: 'GET' | 'POST', url: string, token?: string, payload?: unknown) =>
  h.app.inject({
    method,
    url,
    ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
    ...(payload === undefined ? {} : { payload: payload as object }),
  });

describe('importing a pack (§9, §13)', () => {
  it('refuses a broken placeholder with the key and the difference', async () => {
    const languages = languagesWith();
    const broken = pack({
      apps: { web: { site: { ...TAMIL_SITE, cityYours: 'உங்கள் நகரம்: {town}' } } },
    });
    expect(await problemsOf(languages.import(broken, actorOf('staff-customise')))).toEqual([
      'web.site.cityYours: has {town} where the English has {city}',
    ]);
  });

  it('refuses an unknown key and a message in the wrong script', async () => {
    const languages = languagesWith();
    const odd = pack({
      apps: {
        web: { site: { ...TAMIL_SITE, refund: 'பணம்' } },
        pro: { app: { language: 'Language' } },
      },
    });
    expect(await problemsOf(languages.import(odd, actorOf('staff-customise')))).toEqual([
      'web.site.refund: not a key (a pack never adds one)',
    ]);
    const english = pack({
      apps: { web: { site: { cityYours: 'Your city: {city}. Pick again' } } },
    });
    expect(languages.check(english).problems).toEqual([
      'web.site.cityYours: is not written in Tamil',
    ]);
    expect(languages.check({ ...pack(), lang: 'en' }).ok).toBe(false);
  });

  it('drafts a pack that fits under its language, one person, served with its coverage', async () => {
    const languages = languagesWith();
    const { item, coverage } = await languages.import(pack(), actorOf('staff-customise'));
    expect(item).toMatchObject({ kind: 'translation_pack', key: 'ta', status: 'active' });
    expect(item.twoPerson).toBe(false);
    expect(coverage?.web).toMatchObject({ translated: 2, total: 3, percent: 66.6 });
    expect(coverage?.web.namespaces['site']?.missing).toEqual(['language']);
    await h.deps.customise.reload();
    const served = languages.pack('ta', 'web');
    expect(served).toMatchObject({
      lang: 'ta',
      tag: 'ta-IN',
      revision: 1,
      reviewStatus: 'draft-machine',
      coverage: 66.6,
      messages: { site: TAMIL_SITE },
    });
    // Built and hashed once per revision: the same copy and ETag on every request.
    const tagged = languages.servedPack('ta', 'web');
    expect(tagged.pack).toBe(served);
    expect(tagged.etag).toMatch(/^"[\w-]{27}"$/);
    expect(languages.servedPack('ta', 'web')).toBe(tagged);
    // The language's pack for Pro has nothing yet: Pro shows English.
    expect(languages.pack('ta', 'pro').messages).toEqual({});
    expect(languages.coverage('ta')?.apps.pro.percent).toBe(0);
  });

  it('needs a second person for a pack with templates, or newly reviewed (D-ADAPT-3)', async () => {
    const languages = languagesWith();
    const withTemplates = await languages.import(
      pack({ templates: { 'support.ticket.replied': REPLIED_TA } }),
      actorOf('staff-customise'),
    );
    expect(withTemplates.item).toMatchObject({ status: 'draft', twoPerson: true });
    // A body as the register parses it (no templates: an empty record).
    const body = (extra: Record<string, unknown> = {}) =>
      ({ templates: {}, ...pack(extra) }) as never;
    const reviewed = (apps: unknown, extra: Record<string, unknown> = {}) =>
      body({ reviewStatus: 'reviewed', reviewer: 'K', apps, ...extra });
    const same = pack().apps;
    expect(TRANSLATION_PACK.twoPerson(reviewed(same), null)).toBe(true);
    expect(TRANSLATION_PACK.twoPerson(reviewed(same), reviewed(same))).toBe(false);
    // A reviewed runtime language's text changing is two people's too: it may be live on it.
    const changed = { web: { site: { ...TAMIL_SITE, navServices: 'பணிகள்' } } };
    expect(TRANSLATION_PACK.twoPerson(reviewed(changed), reviewed(same))).toBe(true);
    expect(
      TRANSLATION_PACK.twoPerson(reviewed(same, { endonym: 'தமிழ் மொழி' }), reviewed(same)),
    ).toBe(true);
    // So is a draft-machine pack replacing it (Ops' spreadsheet re-import, R3-11 I18N-1): its
    // readers would see the new text at once. Its status alone going back is one person's, and
    // a draft-machine pack over a draft-machine one stays a correction.
    expect(TRANSLATION_PACK.twoPerson(body({ apps: changed }), reviewed(same))).toBe(true);
    expect(
      TRANSLATION_PACK.twoPerson(body({ apps: same, endonym: 'தமிழ் மொழி' }), reviewed(same)),
    ).toBe(true);
    expect(TRANSLATION_PACK.twoPerson(body({ apps: same }), reviewed(same))).toBe(false);
    expect(TRANSLATION_PACK.twoPerson(body({ apps: changed }), body({ apps: same }))).toBe(false);
    // A shipped language's catalogues are its own review: its pack's corrections are one person's.
    const hindi = (site: Record<string, string>) =>
      reviewed(
        { web: { site } },
        { lang: 'hi', tag: 'hi-IN', script: 'Devanagari', endonym: 'हिन्दी' },
      );
    expect(TRANSLATION_PACK.twoPerson(hindi({ navServices: 'सेवाएँ' }), hindi({}))).toBe(false);
  });

  it('refuses a template that breaks its English one, or one only staff get', async () => {
    const languages = languagesWith();
    const replied = REPLIED_TA as { channels: { push: { body: string } } };
    const broken = {
      ...replied,
      channels: { ...replied.channels, push: { ...replied.channels.push, body: 'தமிழ் {{ref}}' } },
    };
    const problems = languages.check(
      pack({ templates: { 'support.ticket.replied': broken } }),
    ).problems;
    expect(problems).toEqual([
      expect.stringMatching(/^templates\.support\.ticket\.replied\.push\.body: has \{\{ref\}\}/),
    ]);
    expect(
      languages.check(pack({ templates: { 'support.ticket.sla_breached': REPLIED_TA } })).problems,
    ).toEqual([
      'templates.support.ticket.sla_breached: not a message customers or vendors get in their language',
    ]);
  });

  it('refuses raw output, a block, a partial or a comment the English template lacks', () => {
    const languages = languagesWith();
    const replied = REPLIED_TA as { channels: Record<string, Record<string, string>> };
    const withEmailBody = (body: string) =>
      languages.check(
        pack({
          templates: {
            'support.ticket.replied': {
              ...replied,
              channels: { ...replied.channels, email: { ...replied.channels['email'], body } },
            },
          },
        }),
      ).problems;
    const english = replied.channels['email']!['body']!;
    for (const body of [
      english.replace('{{reference}}', '{{{reference}}}'),
      english.replace('{{reference}}', '{{& reference}}'),
      english.replace('{{reference}}', '{{#if reference}}{{reference}}{{/if}}'),
      `${english}{{> footer}}`,
      `${english}{{! note }}`,
    ]) {
      expect(withEmailBody(body), body).toEqual([
        expect.stringMatching(/^templates\.support\.ticket\.replied\.email\.body: has /),
      ]);
    }
    expect(withEmailBody(`${english}{{#if}}`)).toEqual([
      'templates.support.ticket.replied.email.body: is not a valid template',
    ]);
    expect(withEmailBody(english)).toEqual([]);
  });
});

describe('a pack in force', () => {
  it('is not disabled when a release drops a key: that key alone falls back (§9)', () => {
    const body = { ...pack(), templates: {} };
    expect(packItemProblems(body as never, { key: 'ta', standing: true })).toEqual([]);
    const plan = disablePlan(
      [
        {
          id: 'cfi_1',
          kind: 'translation_pack',
          key: 'ta',
          status: 'active',
          body: pack({ apps: { web: { gone: { a: 'அ' } } } }),
        },
      ],
      new Map([[TRANSLATION_PACK.kind, TRANSLATION_PACK]]),
      new Date(),
    );
    expect(plan).toEqual([]);
    // A key that is not the pack's language is refused even then.
    expect(packItemProblems(body as never, { key: 'te', standing: true })).toEqual([
      "the key is the pack's language, ta",
    ]);
  });

  it('makes its templates drafts of `<key>.ta` in Templates (U8)', async () => {
    const languages = languagesWith();
    const { item } = await languages.import(
      pack({ templates: { 'support.ticket.replied': REPLIED_TA } }),
      actorOf('staff-customise'),
    );
    await h.deps.customise.activate(item.id, actorOf('staff-customise-second'));
    await h.deps.customise.reload();
    const first = await languages.draftTemplates('ta', {
      userId: 'usr_01M4T0000000000000000STAFF',
    });
    expect(first).toEqual({ created: ['support.ticket.replied.ta'], kept: [] });
    const again = await languages.draftTemplates('ta', {
      userId: 'usr_01M4T0000000000000000STAFF',
    });
    expect(again).toEqual({ created: [], kept: ['support.ticket.replied.ta'] });
  });

  it('drafts a template without a provider’s template id: Ops register each language’s own', () => {
    const content = {
      category: 'transactional' as const,
      channels: {
        sms: { body: 'தமிழ் {{reference}}', providerTemplateRef: 'DLT-1107' },
        whatsapp: { body: 'தமிழ் {{reference}}', providerTemplateRef: 'wa_replied' },
        push: { title: '{{brand.name}}', body: 'தமிழ் {{reference}}' },
      },
    };
    expect(withoutProviderRefs(content)).toEqual({
      category: 'transactional',
      channels: {
        sms: { body: 'தமிழ் {{reference}}' },
        whatsapp: { body: 'தமிழ் {{reference}}' },
        push: { title: '{{brand.name}}', body: 'தமிழ் {{reference}}' },
      },
    });
    // The pack's own copy is left as it was.
    expect(content.channels.sms.providerTemplateRef).toBe('DLT-1107');
  });
});

describe('the language list (D42)', () => {
  it('serves a runtime language live only while a reviewed pack of it is in force', async () => {
    const languages = languagesWith([{ code: 'ta', status: 'live' }]);
    const statusOf = () => languages.languages().find((l) => l.code === 'ta')?.status;
    expect(statusOf()).toBe('draft');
    await languages.import(pack(), actorOf('staff-customise'));
    await h.deps.customise.reload();
    expect(statusOf()).toBe('draft');
    const reviewed = await languages.import(
      pack({ reviewStatus: 'reviewed', reviewer: 'K. Selvi' }),
      actorOf('staff-customise'),
    );
    // A minute on: a revision activated in the same instant as the one before starts just after it.
    h.clock.advance(60_000);
    await h.deps.customise.activate(reviewed.item.id, actorOf('staff-customise-second'));
    await h.deps.customise.reload();
    expect(statusOf()).toBe('live');
    // R3-11 I18N-1: a spreadsheet re-import (draft-machine) of the live language's text waits
    // for a second person; until then the reviewed text stays in force and the language live.
    const reimported = await languages.import(
      pack({ apps: { web: { site: { ...TAMIL_SITE, navServices: 'பணிகள்' } } } }),
      actorOf('staff-customise'),
    );
    expect(reimported.item).toMatchObject({ status: 'draft', twoPerson: true });
    await h.deps.customise.reload();
    expect(statusOf()).toBe('live');
    expect(languages.pack('ta', 'web').messages['site']?.['navServices']).toBe(
      TAMIL_SITE.navServices,
    );
    // Hindi and Kannada follow the setting alone: their catalogues ship.
    expect(languagesWith([{ code: 'hi', status: 'live' }]).languages()[1]).toMatchObject({
      code: 'hi',
      status: 'live',
    });
  });

  it('serves no pack for a language not listed or hidden', () => {
    expect(() => languagesWith([]).pack('ta', 'web')).toThrow(AppError);
    expect(() => languagesWith([{ code: 'ta', status: 'hidden' }]).pack('ta', 'web')).toThrow(
      AppError,
    );
    expect(() => languagesWith().pack('en', 'web')).toThrow(AppError);
    expect(languagesWith().pack('hi', 'web')).toMatchObject({ revision: 0, messages: {} });
  });
});

describe('the routes', () => {
  it('lists today’s three languages publicly, with an ETag', async () => {
    const res = await inject('GET', '/v1/i18n/languages');
    expect(res.statusCode).toBe(200);
    const body = res.json() as { languages: { code: string; status: string }[] };
    expect(body.languages.map((l) => [l.code, l.status])).toEqual([
      ['en', 'live'],
      ['hi', 'draft'],
      ['kn', 'draft'],
    ]);
    expect(languagesFrom(body.languages).map((l) => l.code)).toEqual(['en', 'hi', 'kn']);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    const again = await h.app.inject({
      method: 'GET',
      url: '/v1/i18n/languages',
      headers: { 'if-none-match': String(res.headers['etag']) },
    });
    expect(again.statusCode).toBe(304);
  });

  it('serves a shipped language’s pack (none yet) and refuses one not served', async () => {
    const hindi = await inject('GET', '/v1/i18n/hi/web');
    expect(hindi.statusCode).toBe(200);
    expect(hindi.json()).toMatchObject({ lang: 'hi', revision: 0, messages: {} });
    expect(hindi.headers['cache-control']).toBe('public, max-age=300');
    const etag = String(hindi.headers['etag']);
    expect((await inject('GET', '/v1/i18n/hi/web')).headers['etag']).toBe(etag);
    const held = await h.app.inject({
      method: 'GET',
      url: '/v1/i18n/hi/web',
      headers: { 'if-none-match': etag },
    });
    expect(held.statusCode).toBe(304);
    expect((await inject('GET', '/v1/i18n/ta/web')).statusCode).toBe(404);
    expect((await inject('GET', '/v1/i18n/hi/seller')).statusCode).toBe(400);
  });

  it('checks and imports a pack for the console, by permission', async () => {
    const empty = pack({ apps: {} });
    const checked = await inject('POST', '/admin/i18n/packs/check', 'staff-customise-reader', {
      pack: pack({ apps: { web: { ghosts: { a: 'அ' } } } }),
    });
    expect(checked.statusCode).toBe(200);
    expect(checked.json()).toMatchObject({
      ok: false,
      problems: ['web.ghosts: not a namespace of web'],
    });
    // A check's body is no larger than a pack may be.
    const huge = await inject('POST', '/admin/i18n/packs/check', 'staff-customise-reader', {
      pack: pack({ endonym: 'அ'.repeat(MAX_PACK_BYTES / 2) }),
    });
    expect(huge.statusCode).toBe(413);
    expect(
      (await inject('POST', '/admin/i18n/packs', 'staff-customise-reader', { pack: empty }))
        .statusCode,
    ).toBe(403);
    const imported = await inject('POST', '/admin/i18n/packs', 'staff-customise', { pack: empty });
    expect(imported.statusCode, imported.body).toBe(201);
    expect(imported.json()).toMatchObject({
      item: { key: 'ta', revision: 1, status: 'active', twoPerson: false },
    });
    await h.deps.customise.reload();
    const coverage = await inject('GET', '/admin/i18n/packs/ta/coverage', 'staff-customise-reader');
    expect(coverage.statusCode).toBe(200);
    expect(coverage.json()).toMatchObject({ revision: 1, reviewStatus: 'draft-machine' });
    expect(
      (await inject('GET', '/admin/i18n/packs/te/coverage', 'staff-customise')).statusCode,
    ).toBe(404);
  });
});

// Last in the file: the limit's window outlives h.reset(), so no check or import may follow it.
describe('the packs’ rate limit (R3-11 I18N-2)', () => {
  const PACK_CHECKS_PER_MINUTE = 10;
  const statusesOf = async (n: number, send: () => ReturnType<typeof inject>) => {
    const statuses: number[] = [];
    for (let i = 0; i < n; i += 1) statuses.push((await send()).statusCode);
    return statuses;
  };

  it('takes ten checks a minute from one person, then 429, and counts each person apart', async () => {
    const check = (token: string) => () =>
      inject('POST', '/admin/i18n/packs/check', token, { pack: pack() });
    // Nobody else in this file checks as this reader.
    const statuses = await statusesOf(
      PACK_CHECKS_PER_MINUTE + 1,
      check('staff-customise-hyderabad'),
    );
    expect(statuses).toEqual([...Array<number>(PACK_CHECKS_PER_MINUTE).fill(200), 429]);
    const refused = await check('staff-customise-hyderabad')();
    expect(refused.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } });
    // Another reader's own limit (two checks earlier in this file).
    expect((await check('staff-customise-reader')()).statusCode).toBe(200);
  });

  it('takes ten imports a minute from one person, refused or not, then 429', async () => {
    // A pack that does not fit: refused each time, nothing drafted.
    const broken = pack({ apps: { web: { ghosts: { a: 'அ' } } } });
    const statuses = await statusesOf(PACK_CHECKS_PER_MINUTE + 1, () =>
      inject('POST', '/admin/i18n/packs', 'staff-customise-second', { pack: broken }),
    );
    expect(statuses).toEqual([...Array<number>(PACK_CHECKS_PER_MINUTE).fill(422), 429]);
  });
});
