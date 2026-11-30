// Languages as data (docs/design/adaptability.md §9, D-ADAPT-15; R3-34): the language list a
// deployment reads pages in, `i18n.languages.list` (public), and the `translation_pack` kind of
// the definition register, one item per language (its key is the language's code). A pack's
// messages are checked against the build's manifest (`@platform/contracts/i18n-manifest`) when it
// is drafted and activated; once in force it is never disabled for a key a later release removed or
// reshaped: that key falls back to the catalogue alone (servablePackMessages). Pure.
import {
  packProblems,
  TranslationPack,
  type I18nManifest,
} from '@platform/contracts/i18n-manifest';
import {
  isLocale,
  LANGUAGE_CODES,
  LANGUAGE_STATUSES,
  SHIPPED_LANGUAGES,
} from '@platform/contracts/locales';
import { canonicalJson, defineItemKind, type ItemContext } from '../customise';
import { defineSetting, enumOf, recordsOf, text } from '../settings';
import { packTemplateProblems } from './template-rules';

/**
 * The languages pages are read in (§9): each known language's code, `hidden` · `draft` · `live`,
 * and the console's own name for it. English, Hindi and Kannada are always there (the apps add
 * them when left out); a language added at runtime is `live` only once its pack is reviewed (D42),
 * else it is served as a draft. Two people: a language going live is D-ADAPT-3's.
 */
export const I18N_LANGUAGES = defineSetting({
  key: 'i18n.languages.list',
  kind: 'brand',
  timing: 'immediate',
  approval: 'two',
  edit: 'customise:manage',
  scopes: ['default'],
  type: recordsOf(
    [
      { name: 'code', type: enumOf(LANGUAGE_CODES) },
      { name: 'status', type: enumOf(LANGUAGE_STATUSES) },
      { name: 'endonym', type: text(40), optional: true },
    ],
    { unique: ['code'], maxItems: LANGUAGE_CODES.length },
  ),
  unit: 'text',
  // C10: today's three, Hindi and Kannada in draft until the owner's translator signs them off.
  default: SHIPPED_LANGUAGES.map(({ code, status }) => ({ code, status })),
  public: true,
  group: 'Brand › Languages',
  label: 'Languages',
  help: 'The languages the website and Pro are read in. Draft: readable at its own address, not shown to search engines. Live: indexed like English. A new language goes live only once its translation pack is marked reviewed by the translator.',
});

export const languageSettings = [I18N_LANGUAGES];

/**
 * A pack's body, at most this large: every message of both apps in one language (today's two
 * catalogues are well under a tenth of it). The pack in force is held on every instance.
 */
export const MAX_PACK_BYTES = 2 * 1024 * 1024;

/** The language's code: the register's key for its pack. */
export const PACK_KEY = /^[a-z]{2,3}$/;

/**
 * Why a pack does not fit (empty when it does): its key is its language; drafting and activation
 * check every message against `manifest` and every template against the English ones; an item in
 * force is checked only for what would make it unusable (§9: per-key fallback).
 */
export function packItemProblems(
  pack: TranslationPack,
  // The register always passes the key; a pack checked on its own (an import) has none.
  ctx: Partial<Pick<ItemContext, 'key' | 'standing'>>,
  manifest?: I18nManifest,
): string[] {
  const problems: string[] = [];
  if (ctx.key !== undefined && ctx.key !== pack.lang) {
    problems.push(`the key is the pack's language, ${pack.lang}`);
  }
  if (ctx.standing) return problems;
  return [...problems, ...packProblems(pack, manifest), ...packTemplateProblems(pack)];
}

/**
 * Whether a pack changes what a language without shipped catalogues shows (its messages or its
 * name) when the pack before it was reviewed. Such a language may be live on the strength of the
 * review (D42), so a change to its reviewed text is not one person's, whatever the new pack's own
 * status: a re-import as `draft-machine` (Ops' spreadsheet import) still replaces the text its
 * readers see at once (R3-11 I18N-1).
 */
export const changesReviewedRuntimeText = (
  body: TranslationPack,
  previous: TranslationPack | null,
): boolean =>
  previous?.reviewStatus === 'reviewed' &&
  !isLocale(body.lang) &&
  (canonicalJson(body.apps) !== canonicalJson(previous.apps) || body.endonym !== previous.endonym);

/**
 * The `translation_pack` kind (§3.1, §9). Two people (D-ADAPT-3) for a pack that carries message
 * templates, that the translator newly marks reviewed (what lets a language go live, D42), or that
 * changes a reviewed runtime language's text (in any status); one person for drafts and
 * corrections of unreviewed text.
 */
export const TRANSLATION_PACK = defineItemKind({
  kind: 'translation_pack',
  label: 'Translation pack',
  help: 'A language’s translations of the website, Pro and message templates. It never adds a key; a key it lacks shows English.',
  schema: TranslationPack,
  permission: 'customise:manage',
  keyPattern: PACK_KEY,
  maxBodyBytes: MAX_PACK_BYTES,
  twoPerson: (body, previous) =>
    Object.keys(body.templates).length > 0 ||
    (body.reviewStatus === 'reviewed' && previous?.reviewStatus !== 'reviewed') ||
    changesReviewedRuntimeText(body, previous),
  validate: (body, ctx) => packItemProblems(body, ctx),
  // §10.1: its object keys are message keys, so the package's secret scan reads values only.
  packaging: { keysAreData: true },
});
