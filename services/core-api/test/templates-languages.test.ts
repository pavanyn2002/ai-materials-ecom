// Hindi and Kannada message seeds without a database (docs/design/i18n.md U8, U9, §8): every
// translation keeps its English seed's category, channels, Handlebars expressions and HTML tags,
// is written in its language's script with Latin digits, and renders with the English seed's
// example; messages only staff lists receive stay English (D31).
import { MessageContent } from '@platform/contracts';
import { baseTemplateKey } from '@platform/contracts/locales';
import { compileTemplate, validateVariables } from '@platform/templating';
import { describe, expect, it } from 'vitest';
import {
  MESSAGE_TRANSLATIONS,
  PLATFORM_MESSAGE_SEEDS,
  type MessageSeed,
} from '../src/modules/templates';

const LANGUAGES = [
  { code: 'hi', label: 'Hindi', script: /[ऀ-ॿ]/, nativeDigits: /[०-९]/ },
  { code: 'kn', label: 'Kannada', script: /[ಀ-೿]/, nativeDigits: /[೦-೯]/ },
] as const;

/** Messages Comms routes only to staff lists (`list:<name>` recipients, routing.ts): English. */
const STAFF_ONLY = [
  'crm.lead.sla_breached',
  'support.ticket.sla_breached',
  'aftersales.request.sla_breached',
  'materials.claim_refund_due',
  'marketplace.claim_refund_due',
  'reconciliation.break_found',
  'settings.rules_due',
  // TP-09: a milestone issue to decide, to Support.
  'project.issue_raised_staff',
  'project.schedule_slipped_staff',
];

/** Push titles that are the brand alone: the same in every language. */
const BRAND_TITLES = new Set(['{{brand.name}}', '{{brand.name}} Pro']);

type Channels = Record<string, Record<string, string>>;
const channelsOf = (seed: MessageSeed) => (seed.content as { channels: Channels }).channels;
/** Each text a seed sends, by `channel.field` (`email.subject`, `sms.body` ...). */
const textsOf = (seed: MessageSeed) =>
  new Map(
    Object.entries(channelsOf(seed)).flatMap(([channel, fields]) =>
      Object.entries(fields)
        .filter(([field]) => field !== 'providerTemplateRef')
        .map(([field, text]) => [`${channel}.${field}`, text] as const),
    ),
  );
const expressions = (text: string) => (text.match(/\{\{[^{}]*\}\}/g) ?? []).sort();
const tags = (text: string) => (text.match(/<[^>]+>/g) ?? []).sort();

const byKey = new Map(PLATFORM_MESSAGE_SEEDS.map((seed) => [seed.key, seed]));
const english = PLATFORM_MESSAGE_SEEDS.filter((seed) => baseTemplateKey(seed.key) === seed.key);
const translated = english.filter((seed) => !STAFF_ONLY.includes(seed.key));
const inLanguage = (base: MessageSeed, code: string) => {
  const seed = byKey.get(`${base.key}.${code}`);
  if (!seed) throw new Error(`no ${base.key}.${code}`);
  return seed;
};

describe('Hindi and Kannada message seeds (i18n.md U8, U9)', () => {
  it('have valid template keys, each seeded once', () => {
    for (const seed of PLATFORM_MESSAGE_SEEDS) {
      expect(seed.key, seed.key).toMatch(/^[a-z0-9][a-z0-9_.-]{1,80}$/);
    }
    expect(byKey.size).toBe(PLATFORM_MESSAGE_SEEDS.length);
  });

  it('translate every message to customers and vendors, and leave staff-only ones English', () => {
    for (const key of STAFF_ONLY) {
      expect(byKey.has(key), key).toBe(true);
      for (const { code } of LANGUAGES) expect(byKey.has(`${key}.${code}`), key).toBe(false);
    }
    for (const base of translated) {
      for (const { code } of LANGUAGES) {
        expect(byKey.has(`${base.key}.${code}`), base.key).toBe(true);
      }
    }
    expect(PLATFORM_MESSAGE_SEEDS).toHaveLength(english.length + translated.length * 2);
    // A translation is never dropped for want of its English seed.
    for (const key of Object.keys(MESSAGE_TRANSLATIONS)) expect(byKey.has(key), key).toBe(true);
  });

  it('keep the English seed’s variables schema and example, named as drafts (U15)', () => {
    for (const base of translated) {
      for (const { code, label } of LANGUAGES) {
        const seed = inLanguage(base, code);
        expect(seed.variablesSchema, seed.key).toEqual(base.variablesSchema);
        expect(seed.example, seed.key).toEqual(base.example);
        expect(seed.name, seed.key).toBe(`${base.name} (${label}, draft)`);
      }
    }
  });

  it('keep the category, channels, expressions and tags of the English content', () => {
    for (const base of translated) {
      const baseTexts = textsOf(base);
      for (const { code } of LANGUAGES) {
        const seed = inLanguage(base, code);
        expect(MessageContent.safeParse(seed.content).success, seed.key).toBe(true);
        expect((seed.content as { category: string }).category, seed.key).toBe(
          (base.content as { category: string }).category,
        );
        const channels = channelsOf(seed);
        const baseChannels = Object.keys(channelsOf(base)).sort();
        expect(Object.keys(channels).sort(), seed.key).toEqual(baseChannels);
        for (const [channel, fields] of Object.entries(channelsOf(base))) {
          expect(Object.keys(channels[channel] ?? {}).sort(), `${seed.key} ${channel}`).toEqual(
            Object.keys(fields).sort(),
          );
          expect(channels[channel]?.['providerTemplateRef']).toBe(fields['providerTemplateRef']);
        }
        for (const [field, text] of textsOf(seed)) {
          const englishText = baseTexts.get(field) ?? '';
          expect(expressions(text), `${seed.key} ${field}`).toEqual(expressions(englishText));
          expect(tags(text), `${seed.key} ${field}`).toEqual(tags(englishText));
        }
      }
    }
  });

  it('are written in the language’s own script, with Latin digits (U7)', () => {
    for (const base of translated) {
      const baseTexts = textsOf(base);
      for (const { code, script, nativeDigits } of LANGUAGES) {
        const seed = inLanguage(base, code);
        for (const [field, text] of textsOf(seed)) {
          const englishText = baseTexts.get(field) ?? '';
          if (BRAND_TITLES.has(englishText)) {
            expect(text, `${seed.key} ${field}`).toBe(englishText);
            continue;
          }
          expect(text, `${seed.key} ${field}`).toMatch(script);
          expect(text, `${seed.key} ${field}`).not.toMatch(nativeDigits);
        }
      }
    }
  });

  it('render every channel with the English seed’s example', () => {
    for (const base of translated) {
      for (const { code } of LANGUAGES) {
        const seed = inLanguage(base, code);
        const check = validateVariables(seed.variablesSchema, seed.example, { trust: 'trusted' });
        expect(check, seed.key).toEqual({ ok: true });
        for (const [field, text] of textsOf(seed)) {
          const escape = field === 'email.body' ? 'html' : 'none';
          const rendered = compileTemplate(text, { escape })(seed.example);
          expect(rendered.length, `${seed.key} ${field}`).toBeGreaterThan(0);
          expect(rendered, `${seed.key} ${field}`).not.toContain('{{');
        }
      }
    }
  });
});
