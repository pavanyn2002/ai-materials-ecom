// The AI number check (docs/design/ai-quote-drafts.md §4.3, Q5), for drafts that cite figures:
// the comparison summary and grounded answers. Pure. A draft is shown only when every number it
// writes is one its data holds. Figures are compared as numbers in one form, so "₹4,000.00" in the
// summary matches "₹4,000" in the data, and a grouping the data never used ("₹40,00") still reads
// as the number it is.

/** Digits with `,` grouping and an optional decimal part. */
const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
/** Any decimal digit outside ASCII (Devanagari, Arabic-Indic, …): never checked, so refused. */
const OTHER_DIGITS = /(?![0-9])\p{Nd}/u;
/** Words that state an amount without writing it in digits. */
const SCALE_WORDS =
  /\b(hundreds?|thousands?|lakhs?|lacs?|crores?|millions?|billions?|per\s*cent|percent|percentage)\b|%|\b\d+\s*k\b/i;

/**
 * Numbers in words, and words that multiply or divide: "fifty-six rupees more", "twice Quote A" or
 * "half the price" state a figure no check could match, so they fail closed (Q5). Counting words
 * fail too ("two quotes"): the summary writes every number in digits.
 */
const NUMBER_WORDS =
  /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|dozens?|half|halves|quarters?|thirds?|twice|thrice|double|triple|quadruple|times|\w*fold)\b/i;

/** A number written with or without grouping and trailing decimal zeros, in one form. */
export function normalNumber(written: string): string {
  const plain = written.replace(/,/g, '').replace(/\.$/, '');
  const [whole = '', fraction = ''] = plain.split('.');
  const integer = whole.replace(/^0+(?=\d)/, '');
  const decimals = fraction.replace(/0+$/, '');
  return decimals ? `${integer}.${decimals}` : integer;
}

/** Every number written in `text`, in normal form. */
export function numbersIn(text: string): string[] {
  return [...text.matchAll(NUMBER)].map((match) => normalNumber(match[0]));
}

export type NumberCheck =
  | { ok: true }
  | { ok: false; why: 'unknown_number' | 'scale_word' | 'number_word' | 'other_digits' };

/** Q5: whether `texts` state only numbers found in `facts`, in digits a reader can check. */
export function checkNumbers(texts: readonly string[], facts: string): NumberCheck {
  const known = new Set(numbersIn(facts));
  for (const text of texts) {
    if (OTHER_DIGITS.test(text)) return { ok: false, why: 'other_digits' };
    if (SCALE_WORDS.test(text)) return { ok: false, why: 'scale_word' };
    if (NUMBER_WORDS.test(text)) return { ok: false, why: 'number_word' };
    if (numbersIn(text).some((n) => !known.has(n))) return { ok: false, why: 'unknown_number' };
  }
  return { ok: true };
}
