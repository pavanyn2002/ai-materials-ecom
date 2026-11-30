// Header text outside ASCII as RFC 2047 encoded words (subjects with ₹, a sender name in
// Devanagari): each word at most 75 characters (§2), split between UTF-8 characters, never inside
// one (§5), so every word decodes on its own.

const PREFIX = '=?UTF-8?B?';
const SUFFIX = '?=';
/** RFC 2047 §2: an encoded word is at most 75 characters. */
const WORD_MAX = 75;
/** RFC 2047 §2: a header line holding an encoded word is at most 76 characters. */
const LINE_MAX = 76;
/** Folding whitespace between words on a raw header: the next line starts with a space. */
export const FOLD = '\r\n ';

/** The most UTF-8 bytes one word of this length carries: base64 turns 3 bytes into 4 characters. */
const bytesFor = (wordLength: number) =>
  Math.floor((wordLength - PREFIX.length - SUFFIX.length) / 4) * 3;

/**
 * The value as encoded words. `lead` is what already stands on the first line (`Subject: `), so
 * that line too stays within 76 characters.
 */
export function encodedWords(value: string, lead = 0): string[] {
  const words: string[] = [];
  let limit = bytesFor(Math.min(WORD_MAX, LINE_MAX - lead));
  let chunk: Buffer[] = [];
  let size = 0;
  const flush = () => {
    words.push(`${PREFIX}${Buffer.concat(chunk).toString('base64')}${SUFFIX}`);
    chunk = [];
    size = 0;
    // A continuation line is the folding space and one word.
    limit = bytesFor(Math.min(WORD_MAX, LINE_MAX - 1));
  };
  // `for…of` walks code points, so a character's bytes are never split.
  for (const character of value) {
    const bytes = Buffer.from(character);
    if (size > 0 && size + bytes.length > limit) flush();
    chunk.push(bytes);
    size += bytes.length;
  }
  if (size > 0 || words.length === 0) flush();
  return words;
}

/**
 * A header value as it goes on the wire: ASCII unchanged, anything else as encoded words joined
 * by `separator` (folding whitespace by default; a space where the header is built by someone
 * else, as SES builds the From header from its parameter).
 */
export function headerText(
  value: string,
  options: { lead?: number; separator?: string } = {},
): string {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  return encodedWords(value, options.lead ?? 0).join(options.separator ?? FOLD);
}

/**
 * Folds a header value whose encoded words are joined by spaces (the From the brand cache builds)
 * for a raw header: each word, and the address after the last, on its own line. The whitespace
 * between encoded words is not part of the text (§6.2), so folding there changes nothing.
 */
export const foldWords = (value: string): string => value.replace(/\?= (?==\?|<)/g, `?=${FOLD}`);
