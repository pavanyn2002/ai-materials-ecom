import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  createTranslator,
  formatMessage,
  messageOptions,
  messageShape,
  overlaid,
  parseMessage,
  pluralCategory,
} from '../src/i18n/index';

describe('ICU-lite messages (R3-02)', () => {
  it('puts values in as given, never re-formatting numbers', () => {
    expect(
      formatMessage('en', 'Year {year}, {amount} paid', { year: 2026, amount: '₹1,20,000' }),
    ).toBe('Year 2026, ₹1,20,000 paid');
    expect(formatMessage('en', 'Hello {name}', {})).toBe('Hello ');
  });

  it('picks plural branches by each language’s rules, exact matches first', () => {
    const message = '{count, plural, =0 {No items} one {# item} other {# items}}';
    expect(formatMessage('en', message, { count: 0 })).toBe('No items');
    expect(formatMessage('en', message, { count: 1 })).toBe('1 item');
    expect(formatMessage('en', message, { count: 12 })).toBe('12 items');
    expect(formatMessage('hi', '{n, plural, one {# चीज़} other {# चीज़ें}}', { n: 0 })).toBe(
      '0 चीज़',
    );
    expect(pluralCategory('kn-IN', 1)).toBe('one');
    expect(pluralCategory('en', 2)).toBe('other');
  });

  it('selects a branch by value, else other, and keeps # inside a plural', () => {
    const message = '{kind, select, tile {Tiles} other {Other}}: {n, plural, other {# left}}';
    expect(formatMessage('en', message, { kind: 'tile', n: 3 })).toBe('Tiles: 3 left');
    expect(formatMessage('en', message, { kind: 'x', n: 1 })).toBe('Other: 1 left');
    expect(
      formatMessage('en', '{n, plural, other {{k, select, a {# a} other {# b}}}}', {
        n: 2,
        k: 'a',
      }),
    ).toBe('2 a');
  });

  it('keeps a tag’s text in plain text and a lone < as text', () => {
    expect(formatMessage('en', 'Read <link>the terms</link> first')).toBe('Read the terms first');
    expect(formatMessage('en', 'Under < 5 days')).toBe('Under < 5 days');
  });

  it('refuses malformed messages', () => {
    for (const bad of [
      '{name',
      'a }',
      '{n, plural, one {x}}',
      '{n, date, x {y}}',
      '<b>open',
      'x</b>',
      '{1x}',
    ]) {
      expect(() => parseMessage(bad)).toThrow();
    }
    expect(() => parseMessage('{n, plural, one}')).toThrow();
  });

  it('describes a message’s values and tags for the catalogue check', () => {
    expect(messageShape('<b>{n, plural, one {# {thing}} other {#}}</b> {name}')).toEqual([
      '<b>',
      '{n, plural}',
      '{name}',
      '{thing}',
    ]);
  });
});

describe('createTranslator', () => {
  const t = createTranslator('hi', {
    hello: 'नमस्ते {name}',
    terms: 'पढ़ें <link>शर्तें</link> {when}',
    plain: 'सादा',
  });

  it('translates keys to text and knows its language', () => {
    expect(t('hello', { name: 'आशा' })).toBe('नमस्ते आशा');
    expect(t.locale).toBe('hi');
  });

  it('renders tags and element values in rich text, a lone string as a string', () => {
    const html = renderToStaticMarkup(
      <p>
        {t.rich('terms', {
          link: (chunks) => <a href="/policies/terms">{chunks}</a>,
          when: <strong>आज</strong>,
        })}
      </p>,
    );
    expect(html).toBe('<p>पढ़ें <a href="/policies/terms">शर्तें</a> <strong>आज</strong></p>');
    expect(t.rich('plain')).toBe('सादा');
    expect(renderToStaticMarkup(<p>{t.rich('terms', { when: 1 })}</p>)).toBe(
      '<p>पढ़ें शर्तें 1</p>',
    );
  });

  it('shows an unknown key as itself', () => {
    const loose = createTranslator('en', {} as Record<string, string>);
    expect(loose('missing.key')).toBe('missing.key');
    expect(loose.rich('missing.key')).toBe('missing.key');
  });
});

describe('shared components in the page’s language', () => {
  it('take their words as text, and keep English without them', async () => {
    const { AiDraftNote, PushDeviceList } = await import('../src/index');
    const devices = [
      { id: 'd1', app: 'web' as const, label: null, thisSession: true, lastUsedAt: null },
    ];
    const names = { web: 'Brand', pro: 'Brand Pro', seller: 'Brand Seller' };
    const english = renderToStaticMarkup(
      <PushDeviceList devices={devices} appNames={names} remove={() => undefined} />,
    );
    expect(english).toContain('Devices that get notifications');
    expect(english).toContain('aria-label="Remove A browser (Brand)"');
    const hindi = renderToStaticMarkup(
      <PushDeviceList
        devices={devices}
        appNames={names}
        remove={() => undefined}
        text={{
          title: 'जिन डिवाइस पर सूचनाएँ आती हैं',
          browser: 'एक ब्राउज़र',
          removeLabel: '{name} ({app}) हटाएँ',
        }}
      />,
    );
    expect(hindi).toContain('जिन डिवाइस पर सूचनाएँ आती हैं');
    expect(hindi).toContain('aria-label="एक ब्राउज़र (Brand) हटाएँ"');
    expect(renderToStaticMarkup(<AiDraftNote label="AI ಸಿದ್ಧಪಡಿಸಿದ ಕರಡು." />)).toContain(
      '<strong>AI ಸಿದ್ಧಪಡಿಸಿದ ಕರಡು.</strong> Check it before you use it.',
    );
  });
});

describe('a translation pack over a catalogue (R3-34)', () => {
  const english = {
    title: 'Your orders',
    count: '{n, plural, one {# order} other {# orders}}',
    help: 'Read <link>how returns work</link>.',
  };

  it('shows the pack’s message per key and the catalogue’s where the pack has none', () => {
    const t = createTranslator('ta-IN', english, {
      title: 'உங்கள் ஆர்டர்கள்',
      count: '{n, plural, one {# ஆர்டர்} other {# ஆர்டர்கள்}}',
    });
    expect(t('title')).toBe('உங்கள் ஆர்டர்கள்');
    expect(t('count', { n: 2 })).toBe('2 ஆர்டர்கள்');
    // Missing from the pack: English, for this key alone.
    expect(t('help')).toBe('Read how returns work.');
    expect(t.locale).toBe('ta-IN');
  });

  it('never adds a key, and skips a message that would not parse', () => {
    const words = overlaid(english, { title: '{broken', extra: 'கூடுதல்', help: '' });
    expect(words).toEqual(english);
    expect(Object.keys(overlaid(english, null))).toEqual(Object.keys(english));
  });

  it('describes a message’s plural and select options for the pack check', () => {
    expect(
      messageOptions('{n, plural, =0 {none} one {#} other {#}} {k, select, a {x} other {y}}'),
    ).toEqual({
      n: { kind: 'plural', options: ['=0', 'one', 'other'] },
      k: { kind: 'select', options: ['a', 'other'] },
    });
  });
});
