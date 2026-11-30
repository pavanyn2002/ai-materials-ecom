import { describe, expect, it } from 'vitest';
import { RESERVED_SLUGS } from '../src/content';
import {
  baseTemplateKey,
  indexedLanguages,
  isPersonLocale,
  KNOWN_LANGUAGES,
  languagesFrom,
  LANGUAGE_CODES,
  localePath,
  localeTag,
  localisedTemplateKey,
  ogLocale,
  parseLocale,
  PERSON_LOCALES,
  prefixedLanguages,
  SCRIPT_LETTERS,
  servedLanguages,
  SHIPPED_LANGUAGES,
  splitLocalePath,
} from '../src/locales';

describe('locales (R3-02)', () => {
  it('parses the three languages in code or tag form, and nothing else', () => {
    expect(parseLocale('hi')).toBe('hi');
    expect(parseLocale('kn-IN')).toBe('kn');
    expect(parseLocale(' EN-in ')).toBe('en');
    for (const value of ['ta', 'hi-US', 'hindi', '<script>', '', 'kn-IN-x', null, 3, undefined]) {
      expect(parseLocale(value)).toBeNull();
    }
  });

  it('stores a person’s language as a tag', () => {
    expect(localeTag('kn')).toBe('kn-IN');
    expect(PERSON_LOCALES).toEqual(['en-IN', 'hi-IN', 'kn-IN']);
    expect(ogLocale('hi')).toBe('hi_IN');
  });

  it('names a template per language and back', () => {
    expect(localisedTemplateKey('otp.login', 'en')).toBe('otp.login');
    expect(localisedTemplateKey('otp.login', 'kn')).toBe('otp.login.kn');
    expect(baseTemplateKey('otp.login.kn')).toBe('otp.login');
    expect(baseTemplateKey('otp.login.hi')).toBe('otp.login');
    expect(baseTemplateKey('otp.login')).toBe('otp.login');
  });

  it('prefixes Hindi and Kannada public paths, never English', () => {
    expect(localePath('en', '/services')).toBe('/services');
    expect(localePath('hi', '/services')).toBe('/hi/services');
    expect(localePath('kn', '/')).toBe('/kn');
    expect(splitLocalePath('/hi/services/tiling')).toEqual({
      locale: 'hi',
      path: '/services/tiling',
    });
    expect(splitLocalePath('/kn')).toEqual({ locale: 'kn', path: '/' });
    expect(splitLocalePath('/hindi')).toEqual({ locale: null, path: '/hindi' });
    expect(splitLocalePath('/en/services')).toEqual({ locale: null, path: '/en/services' });
  });

  it('keeps the prefixes from ever being a city', () => {
    expect(RESERVED_SLUGS).toEqual(expect.arrayContaining(['hi', 'kn', 'en']));
  });
});

describe('languages at runtime (R3-34)', () => {
  const withTamil = languagesFrom([
    { code: 'ta', status: 'draft' },
    { code: 'mr', status: 'hidden' },
  ]);

  it('reads the list in force, keeping English live and Hindi and Kannada present', () => {
    expect(languagesFrom(undefined)).toEqual(SHIPPED_LANGUAGES);
    expect(languagesFrom('nonsense')).toEqual(SHIPPED_LANGUAGES);
    expect(withTamil.map((l) => [l.code, l.status])).toEqual([
      ['en', 'live'],
      ['hi', 'draft'],
      ['kn', 'draft'],
      ['ta', 'draft'],
      ['mr', 'hidden'],
    ]);
    const odd = languagesFrom([
      { code: 'en', status: 'hidden' },
      { code: 'hi', status: 'hidden' },
      { code: 'kn', status: 'live' },
      { code: 'xx', status: 'live' },
      { code: 'ta', status: 'sometimes' },
      { code: 'te', status: 'live', endonym: ' తెలుగు ' },
      { code: 'te', status: 'draft' },
      null,
    ]);
    expect(odd.map((l) => [l.code, l.status])).toEqual([
      ['en', 'live'],
      ['hi', 'draft'],
      ['kn', 'live'],
      ['te', 'live'],
    ]);
    expect(odd[3]).toMatchObject({ tag: 'te-IN', endonym: 'తెలుగు', script: 'Telugu' });
  });

  it('accepts a listed language that is not hidden, and only with the list', () => {
    expect(parseLocale('ta')).toBeNull();
    expect(parseLocale('ta', withTamil)).toBe('ta');
    expect(parseLocale('TA-in', withTamil)).toBe('ta');
    expect(parseLocale('kn', withTamil)).toBe('kn');
    for (const value of ['mr', 'te', 'tam', 'ta-US', '<x>', 'english', 7]) {
      expect(parseLocale(value, withTamil)).toBeNull();
    }
  });

  it('gives each served language a prefix, and indexes only live ones', () => {
    expect(servedLanguages(withTamil)).toEqual(['en', 'hi', 'kn', 'ta']);
    expect(prefixedLanguages(withTamil)).toEqual(['hi', 'kn', 'ta']);
    expect(splitLocalePath('/ta/services', withTamil)).toEqual({ locale: 'ta', path: '/services' });
    expect(splitLocalePath('/ta', withTamil)).toEqual({ locale: 'ta', path: '/' });
    expect(splitLocalePath('/ta/services')).toEqual({ locale: null, path: '/ta/services' });
    expect(splitLocalePath('/mr/services', withTamil)).toEqual({
      locale: null,
      path: '/mr/services',
    });
    expect(localePath('ta', '/services')).toBe('/ta/services');
    // A draft language stays out of hreflang (i18n.md U15); a live one is in.
    expect(indexedLanguages(withTamil)).toEqual(['en']);
    expect(indexedLanguages(languagesFrom([{ code: 'ta', status: 'live' }]))).toEqual(['en', 'ta']);
    expect(ogLocale('ta')).toBe('ta_IN');
  });

  it('names templates and people’s languages for any known language', () => {
    expect(localisedTemplateKey('hold.held', 'ta')).toBe('hold.held.ta');
    expect(baseTemplateKey('hold.held.ta')).toBe('hold.held');
    expect(isPersonLocale('ta-IN')).toBe(true);
    expect(isPersonLocale('kn-IN')).toBe(true);
    for (const value of ['xx-IN', 'ta', 'ta-in', 'ta-IN-x', 1]) {
      expect(isPersonLocale(value)).toBe(false);
    }
  });

  it('knows each language’s tag and script, and reserves every code as a slug', () => {
    for (const code of LANGUAGE_CODES) {
      const known = KNOWN_LANGUAGES[code];
      expect(known.tag).toBe(`${code}-IN`);
      if (known.script !== 'Latin') {
        expect(SCRIPT_LETTERS[known.script].test(known.endonym), code).toBe(true);
      }
      expect(RESERVED_SLUGS, code).toContain(code);
    }
  });
});
