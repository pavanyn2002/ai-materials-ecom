// Languages at runtime (docs/design/adaptability.md §9; R3-34): the list the apps serve, each
// language's pack as the apps read it, a pack checked before it is imported (problems and
// coverage), the import itself (a `translation_pack` draft through the register), and a pack's
// message templates made `<key>.<lang>` drafts in Templates. D42: a language added at runtime is
// served `live` only while a reviewed pack of it is in force; otherwise as a draft.
import { createHash } from 'node:crypto';
import {
  I18N_MANIFEST,
  isI18nApp,
  packCoverage,
  servablePackMessages,
  TranslationPack,
  type I18nManifest,
} from '@platform/contracts/i18n-manifest';
import {
  DEFAULT_LOCALE,
  isLanguageCode,
  isLocale,
  KNOWN_LANGUAGES,
  languagesFrom,
  localisedTemplateKey,
  type LanguageCode,
  type LanguageEntry,
} from '@platform/contracts/locales';
import { AppError } from '@platform/kernel';
import type { Customise, CustomiseReader, ItemActor } from '../customise';
import type { SettingsReader } from '../settings';
import type { TemplateService } from '../templates';
import { I18N_LANGUAGES, packItemProblems, TRANSLATION_PACK } from './definitions';
import { englishTemplate, withoutProviderRefs } from './template-rules';

const invalid = (problems: string[]) =>
  new AppError('PACK_INVALID', 422, 'That translation pack does not fit this release.', {
    problems,
  });
const unknownLanguage = () => new AppError('NOT_FOUND', 404, 'That language is not served here.');

/** What a pack serves an app: its messages by namespace, and where it stands. */
export interface ServedPack {
  lang: LanguageCode;
  tag: string;
  /** The register's revision in force, 0 when no pack is; a page's cache key. */
  revision: number;
  reviewStatus: 'draft-machine' | 'reviewed' | null;
  messages: Record<string, Record<string, string>>;
  /** Of every key the app has, how many the pack translates (rounded down, one decimal). */
  coverage: number;
}

/** A body's strong ETag: a hash of its JSON, as the routes send it. */
export const etagOf = (body: unknown): string =>
  `"${createHash('sha256').update(JSON.stringify(body)).digest('base64url').slice(0, 27)}"`;

/** A served pack and its ETag, computed once when the pack is built. */
export interface ServedPackWithTag {
  pack: ServedPack;
  etag: string;
}

export function createLanguages(deps: {
  settings: SettingsReader;
  customise: Pick<Customise, 'create'> & CustomiseReader;
  templates: Pick<TemplateService, 'create' | 'list'>;
  /** Tests only: another build's manifest. */
  manifest?: I18nManifest;
}) {
  const manifest = deps.manifest ?? I18N_MANIFEST;
  const packIn = (lang: LanguageCode) => deps.customise.at(TRANSLATION_PACK, lang);

  /** Served copies, rebuilt when the pack's revision changes (one per language and app). */
  const served = new Map<string, { itemId: string; served: ServedPackWithTag }>();

  /** The list in force, with D42 applied: a runtime language without a reviewed pack is a draft. */
  function languages(): LanguageEntry[] {
    const list = languagesFrom(deps.settings.at(I18N_LANGUAGES));
    return list.map((entry): LanguageEntry => {
      if (entry.status !== 'live' || isLocale(entry.code)) return entry;
      const reviewed = packIn(entry.code)?.body.reviewStatus === 'reviewed';
      return reviewed ? entry : { ...entry, status: 'draft' };
    });
  }

  /** A served language (not hidden, not English), or 404. */
  function servedLanguage(code: string): LanguageCode {
    const entry = languages().find((l) => l.code === code && l.status !== 'hidden');
    if (!entry || entry.code === DEFAULT_LOCALE) throw unknownLanguage();
    return entry.code;
  }

  /** An import's preview: the pack parsed, what does not fit, and what it covers. */
  function check(body: unknown) {
    const parsed = TranslationPack.safeParse(body);
    if (!parsed.success) {
      return {
        ok: false as const,
        problems: parsed.error.issues.map((i) => `${i.path.join('.') || 'pack'}: ${i.message}`),
        coverage: null,
      };
    }
    const problems = packItemProblems(parsed.data, { standing: false }, manifest);
    return {
      ok: problems.length === 0,
      problems,
      coverage: packCoverage(parsed.data, manifest),
    };
  }

  /**
   * §9 runtime: a served language's pack for one app (empty messages when none is in force) with
   * its ETag. A pack in force is built and hashed once per revision, not per request.
   */
  function servedPack(code: string, app: string): ServedPackWithTag {
    if (!isLanguageCode(code) || !isI18nApp(app)) throw unknownLanguage();
    const lang = servedLanguage(code);
    const item = packIn(lang);
    if (!item || item.body.lang !== lang) {
      const empty: ServedPack = {
        lang,
        tag: KNOWN_LANGUAGES[lang].tag,
        revision: 0,
        reviewStatus: null,
        messages: {},
        coverage: 0,
      };
      return { pack: empty, etag: etagOf(empty) };
    }
    const slot = `${lang}:${app}`;
    const held = served.get(slot);
    if (held?.itemId === item.itemId) return held.served;
    const pack: ServedPack = {
      lang,
      tag: item.body.tag,
      revision: item.revision,
      reviewStatus: item.body.reviewStatus,
      messages: servablePackMessages(item.body, app, manifest),
      coverage: packCoverage(item.body, manifest)[app].percent,
    };
    const built = { pack, etag: etagOf(pack) };
    served.set(slot, { itemId: item.itemId, served: built });
    return built;
  }

  return {
    languages,

    servedPack,

    /** §9 runtime: a served language's pack for one app; empty messages when none is in force. */
    pack: (code: string, app: string): ServedPack => servedPack(code, app).pack,

    check,

    /** Coverage of the pack in force for a language (null when none is). */
    coverage(code: string) {
      if (!isLanguageCode(code) || code === DEFAULT_LOCALE) throw unknownLanguage();
      const item = packIn(code);
      if (!item) return null;
      const apps = packCoverage(item.body, manifest);
      return { revision: item.revision, reviewStatus: item.body.reviewStatus, apps };
    },

    /**
     * §9 import: the pack checked here first (every problem at once, with its key), then drafted
     * in the register under its language, where its kind checks it again; two-person packs wait
     * for a second person (D-ADAPT-3).
     */
    async import(body: unknown, actor: ItemActor) {
      const checked = check(body);
      if (!checked.ok) throw invalid(checked.problems);
      const pack = TranslationPack.parse(body);
      const item = await deps.customise.create(
        { kind: TRANSLATION_PACK.kind, key: pack.lang, body: pack },
        actor,
      );
      return { item, coverage: checked.coverage };
    },

    /**
     * U8: the templates of the pack in force become drafts of `<key>.<lang>` platform templates,
     * with the English template's variables; Ops publish each (and register it with WhatsApp and
     * DLT) as for Hindi and Kannada. A template that already exists is left for Templates' own
     * editing.
     */
    async draftTemplates(code: string, actor: { userId: string; requestId?: string }) {
      if (!isLanguageCode(code) || code === DEFAULT_LOCALE) throw unknownLanguage();
      const item = packIn(code);
      if (!item) throw new AppError('NOT_FOUND', 404, 'No translation pack is in force for it.');
      const owner = { kind: 'platform' as const, id: '' };
      const existing = new Set(
        (await deps.templates.list(owner, { type: 'message' })).map((t) => t.key),
      );
      const created: string[] = [];
      const kept: string[] = [];
      for (const [key, content] of Object.entries(item.body.templates)) {
        const seed = englishTemplate(key);
        const target = localisedTemplateKey(key, code);
        if (!seed) continue; // checked at import; a later release dropped it
        if (existing.has(target)) {
          kept.push(target);
          continue;
        }
        await deps.templates.create(
          owner,
          {
            type: 'message',
            key: target,
            name: `${seed.name} (${item.body.endonym}, draft)`,
            // Ops register each language's own template at the provider when they publish.
            content: withoutProviderRefs(content) as Record<string, unknown>,
            variablesSchema: seed.variablesSchema,
          },
          actor,
        );
        created.push(target);
      }
      return { created, kept };
    },
  };
}

export type Languages = ReturnType<typeof createLanguages>;
