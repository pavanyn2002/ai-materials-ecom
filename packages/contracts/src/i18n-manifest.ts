// The build's i18n manifest and translation packs (R3-34, docs/design/adaptability.md §9,
// D-ADAPT-15). The apps' typed catalogues stay the source of every key and of the English text; at
// build time each app's catalogues are read into a manifest (`pnpm contracts:generate` runs the
// apps' `i18n:manifest` scripts into `src/i18n-manifests/`): its namespaces, each key's message
// shape (values, plurals, selects, tags), whether its English is prose, its English text (R3-35,
// for translators' spreadsheets; never hashed), and a hash per catalogue.
// A translation pack adds a language, or overrides a shipped one, at runtime: each of its messages
// is checked against the manifest here, so a broken placeholder, an unknown key or a message in the
// wrong script is refused at import, and coverage says what is translated. Pure; core-api checks
// packs with it, the apps' tests hold the manifest equal to their catalogues.
import { z } from 'zod';
import { WEB_I18N_MANIFEST } from './i18n-manifests/web';
import {
  DEFAULT_LOCALE,
  isLanguageCode,
  KNOWN_LANGUAGES,
  SCRIPT_LETTERS,
  SCRIPTS,
  type LanguageCode,
} from './locales';
import { MessageContent } from './message-content';
import {
  messageOptions,
  messageShape,
  parseMessage,
  type MessageNode,
  type MessageOptions,
} from './message-format';

/** The apps whose catalogues a pack translates (Seller Hub and Ops stay English, D31). */
export const I18N_APPS = ['web', 'pro'] as const;
export type I18nApp = (typeof I18N_APPS)[number];
export const isI18nApp = (value: unknown): value is I18nApp =>
  typeof value === 'string' && (I18N_APPS as readonly string[]).includes(value);

export const MANIFEST_FORMAT = 'brand:i18n-manifest/1';

/** One key: what its translation must keep. */
export interface ManifestKey {
  /** `messageShape` of the English: every value name, plural, select and tag. */
  shape: string[];
  /** Each plural's and select's options in the English (selects are kept exactly). */
  options: MessageOptions;
  /** A sentence (two or more English words): its translation is in the language's script. */
  prose: boolean;
  /**
   * The English text, for translators (R3-35: Ops' spreadsheet export puts it beside each key).
   * Left out of the hashes: rewording English changes no key or shape.
   */
  en: string;
}

export interface ManifestNamespace {
  /** A fingerprint of the namespace's keys and shapes. */
  hash: string;
  keys: Record<string, ManifestKey>;
}

/** One app's catalogues, generated; never edited by hand. */
export interface AppManifest {
  format: typeof MANIFEST_FORMAT;
  app: I18nApp;
  /** A fingerprint of every namespace's hash: a pack names the one it was made for. */
  hash: string;
  namespaces: Record<string, ManifestNamespace>;
}

/**
 * The apps' manifests: the customer site's in every product, each other app's where the tree has
 * the app (a Materials tree has no Pro, docs/design/editions.md §8, and no manifest of it).
 */
export type I18nManifest = Readonly<{ web: AppManifest } & Partial<Record<I18nApp, AppManifest>>>;

/** This build's manifest. */
export const I18N_MANIFEST: I18nManifest = { web: WEB_I18N_MANIFEST };

/**
 * A short, stable fingerprint of a text (two 32-bit FNV-1a passes, 16 hex digits). Not a
 * security hash: it tells two builds' catalogues apart, nothing more.
 */
export function fingerprint(text: string): string {
  const pass = (seed: number) => {
    let hash = seed >>> 0;
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
  };
  return pass(0x811c9dc5) + pass(0x050c5d1f);
}

/** The text a message shows, in every branch, without its values, plurals' syntax or tags. */
function shownText(nodes: readonly MessageNode[]): string {
  return nodes
    .map((node) => {
      if (typeof node === 'string') return node;
      if (node.kind === 'tag') return shownText(node.children);
      if (node.kind === 'plural' || node.kind === 'select') {
        return Object.values(node.options).map(shownText).join(' ');
      }
      return ' ';
    })
    .join(' ');
}

/** Words of English prose a message shows (in any branch), values and tags taken out. */
export const proseWords = (text: string): string[] =>
  shownText(parseMessage(text)).match(/[A-Za-z]{2,}/g) ?? [];

/** What the manifest keeps of one English message. Throws on a malformed one (L2 fails first). */
export const manifestKey = (english: string): ManifestKey => ({
  shape: messageShape(english),
  options: messageOptions(english),
  prose: proseWords(english).length >= 2,
  en: english,
});

/** What a namespace's hash fingerprints: each key's shape, options and prose, not its English. */
const hashedKeys = (keys: Record<string, ManifestKey>) =>
  Object.fromEntries(
    Object.entries(keys).map(([key, { shape, options, prose }]) => [
      key,
      { shape, options, prose },
    ]),
  );

/** A catalogue as the generator reads it: its namespace and English messages. */
export interface CatalogueSource {
  namespace: string;
  en: Readonly<Record<string, string>>;
}

const sortedRecord = <T>(entries: [string, T][]): Record<string, T> =>
  Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/**
 * An app's manifest from its catalogues, deterministic (namespaces and keys sorted), so the
 * generated file only changes when a key or a shape does. A namespace given twice throws.
 */
export function buildAppManifest(
  app: I18nApp,
  catalogues: readonly CatalogueSource[],
): AppManifest {
  const seen = new Set<string>();
  const namespaces = sortedRecord(
    catalogues.map(({ namespace, en }): [string, ManifestNamespace] => {
      if (seen.has(namespace))
        throw new Error(`${app}: namespace "${namespace}" is declared twice`);
      seen.add(namespace);
      const keys = sortedRecord(
        Object.entries(en).map(([key, text]): [string, ManifestKey] => [key, manifestKey(text)]),
      );
      return [namespace, { hash: fingerprint(JSON.stringify(hashedKeys(keys))), keys }];
    }),
  );
  const hash = fingerprint(
    Object.entries(namespaces)
      .map(([name, ns]) => `${name}:${ns.hash}`)
      .join('|'),
  );
  return { format: MANIFEST_FORMAT, app, hash, namespaces };
}

// ---- Translation packs (§9) -------------------------------------------------------------------

export const PACK_FORMAT = 'brand:translation-pack/1';
export const PACK_REVIEW_STATUSES = ['draft-machine', 'reviewed'] as const;
export type PackReviewStatus = (typeof PACK_REVIEW_STATUSES)[number];

/** A catalogue's namespace (its export name, an identifier) and a key (`ageing.d1_30`). */
const NAMESPACE = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;
const KEY = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,119}$/;
/** A message template's English key (`hold.held`), as Templates keys platform messages. */
const TEMPLATE_KEY = /^[a-z0-9][a-z0-9_.-]{1,80}$/;
const MAX_MESSAGE = 4_000;

const AppMessages = z.record(
  z.string().regex(NAMESPACE),
  z.record(z.string().regex(KEY), z.string().trim().min(1).max(MAX_MESSAGE)),
);

/**
 * A translation pack, `translation_pack` items' body (key: the language's code). `apps` holds
 * messages by app, namespace and key; `templates` holds whole message templates by their English
 * key, each made a `<key>.<lang>` draft in Templates (U8). A pack only adds or overrides
 * translations: a key the manifest lacks is refused.
 */
export const TranslationPack = z
  .object({
    format: z.literal(PACK_FORMAT),
    lang: z
      .string()
      .refine(isLanguageCode, 'not a language this platform knows')
      .refine((code) => code !== DEFAULT_LOCALE, 'English is the catalogues’ own text'),
    tag: z.string().max(10),
    endonym: z.string().trim().min(1).max(40),
    script: z.enum(SCRIPTS),
    /** The manifest the pack was exported against (informational: keys are checked one by one). */
    manifestHash: z.string().max(40).optional(),
    apps: z.object({ web: AppMessages.optional(), pro: AppMessages.optional() }).strict(),
    templates: z.record(z.string().regex(TEMPLATE_KEY), MessageContent).default({}),
    /** D42: a runtime language goes live only once the owner's translator marks it reviewed. */
    reviewStatus: z.enum(PACK_REVIEW_STATUSES),
    reviewer: z.string().trim().min(1).max(120).optional(),
  })
  .strict()
  .superRefine((pack, ctx) => {
    if (!isLanguageCode(pack.lang)) return;
    const known = KNOWN_LANGUAGES[pack.lang];
    if (pack.tag !== known.tag) {
      ctx.addIssue({ code: 'custom', path: ['tag'], message: `${pack.lang} is ${known.tag}` });
    }
    if (pack.script !== known.script) {
      ctx.addIssue({
        code: 'custom',
        path: ['script'],
        message: `${pack.lang} is written in ${known.script}`,
      });
    }
    if (pack.reviewStatus === 'reviewed' && !pack.reviewer) {
      ctx.addIssue({
        code: 'custom',
        path: ['reviewer'],
        message: 'a reviewed pack names its reviewer',
      });
    }
  });
export type TranslationPack = z.output<typeof TranslationPack>;

/** How many problems a check lists before it stops (a pack against the wrong release lists many). */
export const MAX_PACK_PROBLEMS = 200;

const pluralRules = new Map<string, readonly string[]>();
/** The plural categories of a language (`one`, `other`, …), from the runtime's Intl data. */
function pluralCategories(tag: string): readonly string[] {
  let categories = pluralRules.get(tag);
  if (!categories) {
    categories = new Intl.PluralRules(tag).resolvedOptions().pluralCategories as string[];
    pluralRules.set(tag, categories);
  }
  return categories;
}

/**
 * Why one translated message does not fit its key (empty when it does): it parses; it has exactly
 * the English values, plurals, selects and tags; each select keeps the English options; each
 * plural uses the language's categories (or `=n`); a sentence is in the language's script.
 */
export function messageProblems(text: string, key: ManifestKey, lang: LanguageCode): string[] {
  let shape: string[];
  let options: MessageOptions;
  try {
    shape = messageShape(text);
    options = messageOptions(text);
  } catch (error) {
    return [`does not parse (${(error as Error).message})`];
  }
  const problems: string[] = [];
  if (shape.join('|') !== key.shape.join('|')) {
    const said = (parts: string[]) => (parts.length > 0 ? parts.join(' ') : 'nothing');
    problems.push(`has ${said(shape)} where the English has ${said(key.shape)}`);
  }
  const { tag, script } = KNOWN_LANGUAGES[lang];
  for (const [name, own] of Object.entries(options)) {
    const english = key.options[name];
    if (!english || english.kind !== own.kind) continue; // the shape check names it
    if (own.kind === 'select' && own.options.join('|') !== english.options.join('|')) {
      problems.push(
        `{${name}, select} has ${own.options.join(' ')}, not ${english.options.join(' ')}`,
      );
    }
    if (own.kind === 'plural') {
      const allowed = pluralCategories(tag);
      const odd = own.options.filter((o) => !o.startsWith('=') && !allowed.includes(o));
      if (odd.length > 0) {
        problems.push(`{${name}, plural} has ${odd.join(' ')}, not a category of ${tag}`);
      }
    }
  }
  if (key.prose && script !== 'Latin' && !SCRIPT_LETTERS[script].test(text)) {
    problems.push(`is not written in ${script}`);
  }
  return problems;
}

/**
 * A namespace of an app's manifest by name, own properties only: a pack's namespace called
 * `constructor` or `toString` passes the name check but is no namespace.
 */
const namespaceOf = (
  manifest: I18nManifest,
  app: I18nApp,
  namespace: string,
): ManifestNamespace | undefined => {
  const own = manifest[app];
  return own && Object.hasOwn(own.namespaces, namespace) ? own.namespaces[namespace] : undefined;
};

/**
 * Everything wrong with a pack's messages against a manifest, each as `app.namespace.key: what`
 * (at most MAX_PACK_PROBLEMS, then how many more). Templates are checked by core-api, which holds
 * the English ones.
 */
export function packProblems(
  pack: TranslationPack,
  manifest: I18nManifest = I18N_MANIFEST,
): string[] {
  const problems: string[] = [];
  const lang = pack.lang as LanguageCode;
  for (const app of I18N_APPS) {
    for (const [namespace, messages] of Object.entries(pack.apps[app] ?? {})) {
      const known = namespaceOf(manifest, app, namespace);
      if (!known) {
        problems.push(`${app}.${namespace}: not a namespace of ${app}`);
        continue;
      }
      for (const [key, text] of Object.entries(messages)) {
        const entry = Object.hasOwn(known.keys, key) ? known.keys[key] : undefined;
        if (!entry) {
          problems.push(`${app}.${namespace}.${key}: not a key (a pack never adds one)`);
          continue;
        }
        for (const problem of messageProblems(text, entry, lang)) {
          problems.push(`${app}.${namespace}.${key}: ${problem}`);
        }
      }
    }
  }
  if (problems.length <= MAX_PACK_PROBLEMS) return problems;
  return [
    ...problems.slice(0, MAX_PACK_PROBLEMS),
    `and ${problems.length - MAX_PACK_PROBLEMS} more`,
  ];
}

export interface NamespaceCoverage {
  translated: number;
  total: number;
  /** The keys without a translation in the pack: they show English (or the shipped catalogue). */
  missing: string[];
}

export interface AppCoverage {
  translated: number;
  total: number;
  /** Rounded down to one decimal, so 100 means every key. */
  percent: number;
  namespaces: Record<string, NamespaceCoverage>;
}

/** Nothing to translate is nothing translated: an app or manifest without keys shows 0, not 100. */
const percentOf = (translated: number, total: number) =>
  total === 0 ? 0 : Math.floor((translated * 1000) / total) / 10;

/**
 * What a pack translates of each app (§9): per namespace, the keys it has a message for that fits
 * (a message that does not fit counts as missing), and the keys it misses.
 */
export function packCoverage(
  pack: TranslationPack,
  manifest: I18nManifest = I18N_MANIFEST,
): Record<I18nApp, AppCoverage> {
  const lang = pack.lang as LanguageCode;
  const coverageOf = (app: I18nApp): AppCoverage => {
    let translated = 0;
    let total = 0;
    const namespaces: Record<string, NamespaceCoverage> = {};
    for (const [namespace, { keys }] of Object.entries(manifest[app]?.namespaces ?? {})) {
      const own = pack.apps[app] ?? {};
      const messages = Object.hasOwn(own, namespace) ? (own[namespace] ?? {}) : {};
      const missing = Object.entries(keys)
        .filter(([key, entry]) => {
          const text = Object.hasOwn(messages, key) ? messages[key] : undefined;
          return text === undefined || messageProblems(text, entry, lang).length > 0;
        })
        .map(([key]) => key);
      const count = Object.keys(keys).length;
      namespaces[namespace] = { translated: count - missing.length, total: count, missing };
      translated += count - missing.length;
      total += count;
    }
    return { translated, total, percent: percentOf(translated, total), namespaces };
  };
  return { web: coverageOf('web'), pro: coverageOf('pro') };
}

/**
 * The messages of one app a pack can serve in this release (§9 runtime): only keys the manifest
 * has whose message still fits, so a release that removes or reshapes a key falls back to the
 * catalogue for that key alone rather than losing the pack.
 */
export function servablePackMessages(
  pack: TranslationPack,
  app: I18nApp,
  manifest: I18nManifest = I18N_MANIFEST,
): Record<string, Record<string, string>> {
  const lang = pack.lang as LanguageCode;
  const out: Record<string, Record<string, string>> = {};
  for (const [namespace, messages] of Object.entries(pack.apps[app] ?? {})) {
    const known = namespaceOf(manifest, app, namespace);
    if (!known) continue;
    const kept = Object.entries(messages).filter(([key, text]) => {
      const entry = Object.hasOwn(known.keys, key) ? known.keys[key] : undefined;
      return entry !== undefined && messageProblems(text, entry, lang).length === 0;
    });
    if (kept.length > 0) out[namespace] = Object.fromEntries(kept);
  }
  return out;
}
