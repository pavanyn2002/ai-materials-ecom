// A pack's message templates (docs/design/adaptability.md §9; i18n.md U8, U9): each translates an
// English platform message customers or vendors get, keeping its category, channels and fields,
// its Handlebars logic (compared on Handlebars' syntax tree: no raw output, block, partial or
// comment the English lacks) and HTML tags, in the language's script. Its drafts are `<key>.<lang>`
// templates, published through Templates as Hindi's and Kannada's are; staff-only messages stay
// English (D31). Pure.
import type { TranslationPack } from '@platform/contracts/i18n-manifest';
import type { MessageContent } from '@platform/contracts';
import {
  baseTemplateKey,
  KNOWN_LANGUAGES,
  SCRIPT_LETTERS,
  type LanguageCode,
} from '@platform/contracts/locales';
import { templateLogic } from '@platform/templating';
import { MESSAGE_TRANSLATIONS, PLATFORM_MESSAGE_SEEDS, type MessageSeed } from '../templates';

type Channels = Record<string, Record<string, string>>;

/** The English messages a pack may translate: those Hindi and Kannada translate (U9). */
const ENGLISH = new Map(
  PLATFORM_MESSAGE_SEEDS.filter(
    (seed) =>
      baseTemplateKey(seed.key) === seed.key && Object.hasOwn(MESSAGE_TRANSLATIONS, seed.key),
  ).map((seed) => [seed.key, seed]),
);

/** The English seed a pack's template translates, or undefined. */
export const englishTemplate = (key: string): MessageSeed | undefined => ENGLISH.get(key);

const channelsOf = (content: Record<string, unknown>): Channels =>
  (content['channels'] ?? {}) as Channels;
/** A text's Handlebars logic in words, or null when it does not parse. */
const logicOf = (text: string): string | null => {
  try {
    return templateLogic(text).join(' ');
  } catch {
    return null;
  }
};
const tags = (text: string) => (text.match(/<[^>]+>/g) ?? []).sort().join(' ');
/** English words a text shows, once its expressions and tags are taken out. */
const words = (text: string) =>
  text
    .replace(/\{\{[^{}]*\}\}/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .match(/[A-Za-z]{2,}/g) ?? [];

/** Why one template of a pack does not fit its English message (empty when it does). */
export function templateProblems(
  key: string,
  content: {
    category: string;
    channels: Record<string, Record<string, string | undefined> | undefined>;
  },
  lang: LanguageCode,
): string[] {
  const seed = englishTemplate(key);
  if (!seed) return [`templates.${key}: not a message customers or vendors get in their language`];
  const english = seed.content as { category?: string } & Record<string, unknown>;
  const problems: string[] = [];
  if (content.category !== english.category) {
    problems.push(`templates.${key}: its category is ${String(english.category)}`);
  }
  const theirs = channelsOf(english);
  const ours = content.channels;
  const channelNames = (c: object) => Object.keys(c).sort().join(' ');
  if (channelNames(ours) !== channelNames(theirs)) {
    problems.push(`templates.${key}: its channels are ${channelNames(theirs)}`);
  }
  const { script } = KNOWN_LANGUAGES[lang];
  for (const [channel, fields] of Object.entries(theirs)) {
    for (const [field, text] of Object.entries(fields)) {
      if (field === 'providerTemplateRef') continue;
      const own = ours[channel]?.[field];
      if (own === undefined) continue; // the channel check names it
      const where = `templates.${key}.${channel}.${field}`;
      const ownLogic = logicOf(own);
      const englishLogic = logicOf(text) ?? '';
      if (ownLogic === null) {
        problems.push(`${where}: is not a valid template`);
      } else if (ownLogic !== englishLogic) {
        problems.push(
          `${where}: has ${ownLogic || 'no values'}, not ${englishLogic || 'no values'}`,
        );
      }
      if (tags(own) !== tags(text))
        problems.push(`${where}: its HTML tags differ from the English`);
      if (words(text).length >= 2 && !SCRIPT_LETTERS[script].test(own)) {
        problems.push(`${where}: is not written in ${script}`);
      }
    }
  }
  return problems;
}

/** Every problem with a pack's templates. */
export const packTemplateProblems = (pack: TranslationPack): string[] =>
  Object.entries(pack.templates).flatMap(([key, content]) =>
    templateProblems(key, content, pack.lang as LanguageCode),
  );

/**
 * A pack's template as Templates drafts it: without a provider's template id. The id names a
 * template registered at WhatsApp or DLT, which Ops register for each language when they publish;
 * a pack never sets one.
 */
export function withoutProviderRefs(content: MessageContent): MessageContent {
  const channels = Object.fromEntries(
    Object.entries(content.channels).map(([channel, fields]) => {
      if (!fields || !('providerTemplateRef' in fields)) return [channel, fields];
      const { providerTemplateRef: _ref, ...rest } = fields;
      return [channel, rest];
    }),
  );
  return { ...content, channels } as MessageContent;
}
