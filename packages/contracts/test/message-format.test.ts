// The parsed-message cache (docs/design/i18n.md §3; R3-11 I18N-2): a message parsed again is the
// copy kept, while it is among the most recently used; the cache never holds more than
// MAX_PARSED_MESSAGES, so the packs staff check or import cannot grow core-api's memory without
// bound; a text longer than MAX_CACHED_MESSAGE_LENGTH is parsed each time and never kept.
import { describe, expect, it } from 'vitest';
import {
  formatMessage,
  MAX_CACHED_MESSAGE_LENGTH,
  MAX_PARSED_MESSAGES,
  parseMessage,
} from '../src/message-format';

/** Distinct texts no other test parses. */
const texts = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${prefix} ${i} {name}`);

describe('parseMessage’s cache (R3-11 I18N-2)', () => {
  it('keeps a message it parsed, and parses the same either way', () => {
    const first = parseMessage('Hello {who}, kept');
    expect(parseMessage('Hello {who}, kept')).toBe(first);
    expect(first).toEqual(['Hello ', { kind: 'arg', name: 'who' }, ', kept']);
    expect(formatMessage('en', 'Hello {who}, kept', { who: 'Asha' })).toBe('Hello Asha, kept');
  });

  it('drops the least recently used once it holds MAX_PARSED_MESSAGES', () => {
    const used = parseMessage('Used again {n}');
    const unused = parseMessage('Never used again {n}');
    const flood = texts('flood', MAX_PARSED_MESSAGES - 1);
    // Half the flood, then the first message used again: it is the most recent now.
    for (const text of flood.slice(0, MAX_PARSED_MESSAGES / 2)) parseMessage(text);
    expect(parseMessage('Used again {n}')).toBe(used);
    for (const text of flood.slice(MAX_PARSED_MESSAGES / 2)) parseMessage(text);
    expect(parseMessage('Used again {n}')).toBe(used);
    // The other was the oldest: dropped, so parsed afresh (equal, not the same copy).
    const again = parseMessage('Never used again {n}');
    expect(again).not.toBe(unused);
    expect(again).toEqual(unused);
  });

  it('never keeps more than MAX_PARSED_MESSAGES: the oldest of a long run is parsed again', () => {
    const run = texts('run', MAX_PARSED_MESSAGES + 1);
    const oldest = parseMessage(run[0]!);
    for (const text of run.slice(1)) parseMessage(text);
    expect(parseMessage(run[0]!)).not.toBe(oldest);
    // The newest are still held.
    const newest = run[run.length - 1]!;
    expect(parseMessage(newest)).toBe(parseMessage(newest));
  });

  it('parses a text longer than MAX_CACHED_MESSAGE_LENGTH each time, keeping none', () => {
    const long = `${'a'.repeat(MAX_CACHED_MESSAGE_LENGTH)} {name}`;
    const first = parseMessage(long);
    expect(parseMessage(long)).not.toBe(first);
    expect(parseMessage(long)).toEqual(first);
  });

  it('keeps nothing of a malformed message: it throws every time', () => {
    expect(() => parseMessage('{broken')).toThrow(/an unclosed \{/);
    expect(() => parseMessage('{broken')).toThrow(/an unclosed \{/);
  });
});
