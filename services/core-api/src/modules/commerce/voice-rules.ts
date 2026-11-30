// Voice order drafts' pure rules (docs/design/voice-support.md §2, V5 to V7; plan TD-25): the
// figures and units a transcript states, the shape of the model's draft, and the check that holds
// every line of it to what the person said: no product they did not name, no quantity they did
// not say, and a second check asked for quantities that are easy to mishear. Pure, so tested
// without a database, a recogniser or a model.
import { z } from 'zod';

export const VOICE_LANGUAGES = ['en-IN', 'hi-IN'] as const;
export type VoiceLanguage = (typeof VOICE_LANGUAGES)[number];
export const VOICE_SOURCES = ['audio', 'typed'] as const;
export type VoiceSource = (typeof VOICE_SOURCES)[number];
/** V4: what said words may ask for beside cart lines; each becomes a link, never an action. */
export const VOICE_INTENTS = ['checkout', 'pay', 'order_status'] as const;
export type VoiceIntent = (typeof VOICE_INTENTS)[number];
export const VOICE_UNITS = [
  'bag',
  'box',
  'piece',
  'kg',
  'tonne',
  'litre',
  'metre',
  'sqft',
  'sqm',
  'roll',
  'bundle',
  'packet',
  'sheet',
  'set',
] as const;
export type VoiceUnit = (typeof VOICE_UNITS)[number];
/** What a drafted line is marked with for the person. */
export const LINE_FLAGS = [
  'quantity_not_heard',
  'quantity_sounds_alike',
  'quantity_large',
  'quantity_unclear',
  'no_match',
] as const;
export type LineFlag = (typeof LINE_FLAGS)[number];
/** V6: what must be ticked as checked before a line is confirmed. */
export const VOICE_CHECKS = [
  'quantity_large',
  'quantity_sounds_alike',
  'quantity_unclear',
  'unit_differs',
] as const;
export type VoiceCheck = (typeof VOICE_CHECKS)[number];

/** The schema's own ceilings; the settings are the numbers in force. */
export const TRANSCRIPT_CEILING = 4_000;
export const LINES_CEILING = 50;
export const WORDS_MAX = 120;
export const CANDIDATES_CEILING = 5;
export const QUANTITY_CEILING = 10_000_000;

const TOKEN = /\d+(?:,\d{2,3})*(?:\.\d+)?|\p{L}+/gu;
/** A fraction ("3/4 inch") is a size, never a count: it is not read as figures at all. */
const FRACTION = /\d+\s*\/\s*\d+/g;
/** The transcript's words and figures, lower case, in order. */
export const tokensOf = (text: string): string[] =>
  text.normalize('NFKC').toLowerCase().replace(FRACTION, ' ').match(TOKEN) ?? [];

/** The text cut to a length at a word's end, so no figure is cut in two ("1250" as "12"). */
export function cutAtWord(text: string, max: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  const cut = trimmed.slice(0, max + 1);
  const space = cut.lastIndexOf(' ');
  return (space > 0 ? cut.slice(0, space) : trimmed.slice(0, max)).trim();
}

const SMALL = new Map(
  [
    'zero',
    'one',
    'two',
    'three',
    'four',
    'five',
    'six',
    'seven',
    'eight',
    'nine',
    'ten',
    'eleven',
    'twelve',
    'thirteen',
    'fourteen',
    'fifteen',
    'sixteen',
    'seventeen',
    'eighteen',
    'nineteen',
  ].map((word, value) => [word, value] as const),
);
const TENS = new Map([
  ['twenty', 20],
  ['thirty', 30],
  ['forty', 40],
  ['fourty', 40],
  ['fifty', 50],
  ['sixty', 60],
  ['seventy', 70],
  ['eighty', 80],
  ['ninety', 90],
]);
const SCALES = new Map([
  ['thousand', 1_000],
  ['lakh', 100_000],
]);
const isNumberWord = (word: string | undefined): boolean =>
  word !== undefined &&
  (SMALL.has(word) || TENS.has(word) || SCALES.has(word) || word === 'hundred');

type Part = 'none' | 'unit' | 'teen' | 'tens' | 'hundred' | 'scale';
interface Reading {
  total: number;
  current: number;
  last: Part;
}

/** The reading after one more word, or null when the word does not continue the number. */
function readWord(r: Reading, word: string): Reading | null {
  const small = SMALL.get(word);
  if (small !== undefined) {
    const second = r.last === 'unit' || r.last === 'teen';
    if (second || (r.last === 'tens' && small >= 10) || (small === 0 && r.last !== 'none')) {
      return null;
    }
    return { ...r, current: r.current + small, last: small < 10 ? 'unit' : 'teen' };
  }
  const tens = TENS.get(word);
  if (tens !== undefined) {
    if (r.last === 'unit' || r.last === 'teen' || r.last === 'tens') return null;
    return { ...r, current: r.current + tens, last: 'tens' };
  }
  if (word === 'hundred') {
    if (r.last === 'tens' || r.last === 'hundred' || r.current >= 100) return null;
    return { ...r, current: (r.current || 1) * 100, last: 'hundred' };
  }
  const scale = SCALES.get(word);
  if (scale === undefined || r.last === 'scale') return null;
  const times = r.current || (r.last === 'none' ? 1 : 0);
  return { total: r.total + times * scale, current: 0, last: 'scale' };
}

/** A number in English words starting at `from`: its value and the token after it. */
function wordNumberAt(
  tokens: readonly string[],
  from: number,
): { value: number; to: number } | null {
  let reading: Reading = { total: 0, current: 0, last: 'none' };
  let at = from;
  while (at < tokens.length) {
    const word = tokens[at]!;
    // "two hundred and fifty": the `and` joins, only after a hundred or a thousand.
    const joins =
      word === 'and' &&
      (reading.last === 'hundred' || reading.last === 'scale') &&
      isNumberWord(tokens[at + 1]) &&
      readWord(reading, tokens[at + 1]!) !== null;
    if (joins) {
      at += 1;
      continue;
    }
    const next = readWord(reading, word);
    if (!next) break;
    reading = next;
    at += 1;
  }
  return reading.last === 'none' ? null : { value: reading.total + reading.current, to: at };
}

/** A figure followed or led by one of these is a size or a grade, not a count (V5). */
const SIZE_AFTER = new Set([
  'mm',
  'cm',
  'inch',
  'inches',
  'grade',
  'gauge',
  'micron',
  'microns',
  'x',
  'by',
  'mesh',
  'amp',
  'amps',
  'watt',
  'watts',
  'volt',
  'volts',
  'hp',
  'ft',
  'feet',
  'foot',
]);
const SIZE_BEFORE = new Set(['x', 'by', 'grade', 'size', 'gauge']);

const scaleOf = (word: string | undefined): number | undefined =>
  word === 'hundred' ? 100 : SCALES.get(word ?? '');

export interface SpokenNumber {
  value: number;
  /** Its tokens: `from` to before `to`. */
  from: number;
  to: number;
  /** Said as a size or a grade ("20 mm", "600 by 600", "grade 43"). */
  size: boolean;
}

/** Every whole number the tokens state, in digits or in English words, in order. */
export function numbersIn(tokens: readonly string[]): SpokenNumber[] {
  const found: SpokenNumber[] = [];
  let at = 0;
  while (at < tokens.length) {
    const token = tokens[at]!;
    const word = /^\d/.test(token) ? null : wordNumberAt(tokens, at);
    const digits = /^\d[\d,]*$/.test(token) ? Number(token.replace(/,/g, '')) : null;
    // "2 hundred", "5 thousand": a recogniser writes the first figure in digits.
    const scale = digits !== null && digits < 1_000 ? scaleOf(tokens[at + 1]) : undefined;
    const to = word ? word.to : scale ? at + 2 : at + 1;
    const value = word ? word.value : digits !== null && scale ? digits * scale : digits;
    if (value !== null && Number.isSafeInteger(value)) {
      const size = SIZE_BEFORE.has(tokens[at - 1] ?? '') || SIZE_AFTER.has(tokens[to] ?? '');
      found.push({ value, from: at, to, size });
    }
    at = to;
  }
  return found;
}

/** V5: each count the tokens state (not a size, 1 or more) with how many times it was said. */
export function quantitiesSaid(tokens: readonly string[]): Map<number, number> {
  const said = new Map<number, number>();
  for (const n of numbersIn(tokens)) {
    if (!n.size && n.value >= 1) said.set(n.value, (said.get(n.value) ?? 0) + 1);
  }
  return said;
}

/**
 * V6: the figure this one is mistaken for by ear (thirteen and thirty … nineteen and ninety, on
 * its last two digits), or null.
 */
export function soundAlike(quantity: number): number | null {
  const tail = quantity % 100;
  if (tail >= 13 && tail <= 19) return quantity - tail + (tail - 10) * 10;
  if (tail >= 30 && tail <= 90 && tail % 10 === 0) return quantity - tail + tail / 10 + 10;
  return null;
}

/** The words a unit is said with. */
export const UNIT_WORDS: Record<VoiceUnit, readonly string[]> = {
  bag: ['bag', 'bags'],
  box: ['box', 'boxes', 'carton', 'cartons'],
  piece: ['piece', 'pieces', 'pcs', 'nos', 'numbers'],
  kg: ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms'],
  tonne: ['ton', 'tons', 'tonne', 'tonnes'],
  litre: ['litre', 'litres', 'liter', 'liters', 'ltr', 'ltrs'],
  metre: ['metre', 'metres', 'meter', 'meters', 'mtr', 'mtrs'],
  sqft: ['sqft', 'sft'],
  sqm: ['sqm'],
  roll: ['roll', 'rolls'],
  bundle: ['bundle', 'bundles'],
  packet: ['packet', 'packets', 'pack', 'packs'],
  sheet: ['sheet', 'sheets'],
  set: ['set', 'sets'],
};
const UNIT_OF = new Map(
  VOICE_UNITS.flatMap((unit) => UNIT_WORDS[unit].map((word) => [word, unit] as const)),
);

/** A selling unit (Commerce's `PRICE_UNITS`) as it is said. */
const SELLING_UNITS: Readonly<Record<string, VoiceUnit>> = {
  NOS: 'piece',
  PCS: 'piece',
  BOX: 'box',
  BAG: 'bag',
  ROL: 'roll',
  SET: 'set',
  LTR: 'litre',
  KGS: 'kg',
  SQF: 'sqft',
  SQM: 'sqm',
  MTR: 'metre',
};

/** V6: the unit said is not the unit the product is sold in (none said, or no offer: no). */
export const unitDiffers = (heard: VoiceUnit | null, selling: string | null): boolean =>
  heard !== null && selling !== null && SELLING_UNITS[selling] !== heard;

/** What the model answers (G3 holds it to this). */
export const VoiceDraftOutput = z.object({
  lines: z
    .array(
      z.object({
        /** The product in the person's own words. */
        words: z.string().min(1).max(WORDS_MAX),
        /** The count the person said for it, or null when they said none. */
        quantity: z.number().int().min(1).max(QUANTITY_CEILING).nullable(),
        unit: z.enum(VOICE_UNITS).nullable(),
      }),
    )
    .max(LINES_CEILING),
  intents: z.array(z.enum(VOICE_INTENTS)).max(VOICE_INTENTS.length),
});
export type VoiceDraftOutput = z.infer<typeof VoiceDraftOutput>;

/** V4: the words that ask for each intent; the model naming one without them is not kept. */
const INTENT_SAID: Record<VoiceIntent, RegExp> = {
  checkout:
    /\b(?:check ?out|(?:place|book|confirm) (?:the |my |this |an )?order|order (?:it|them|now))\b/i,
  pay: /\b(?:pay|payment)\b/i,
  order_status:
    /\b(?:where is|where's|where are|status|track|tracking|when will|delivered yet|has it (?:come|arrived|shipped))\b/i,
};
export const intentsSaid = (transcript: string): VoiceIntent[] =>
  VOICE_INTENTS.filter((intent) => INTENT_SAID[intent].test(transcript));

/** Words that take a figure back ("ten, no, twelve"): every quantity is then checked twice. */
const CORRECTIONS = new Set(['no', 'not', 'sorry', 'actually', 'instead', 'rather', 'wait']);
export const correctionSaid = (tokens: readonly string[]): boolean =>
  tokens.some((token) => CORRECTIONS.has(token));

export interface DraftLimits {
  maxLines: number;
  /** A quantity above this is checked twice. */
  checkAbove: number;
  soundAlikes: boolean;
  source: VoiceSource;
}

export interface HeardLine {
  lineNo: number;
  /** The product's words, each one the person's own (V7). */
  words: string;
  /** The count they said, or null: never guessed (V5). */
  quantity: number | null;
  unit: VoiceUnit | null;
  flags: LineFlag[];
  /** The figure the quantity is mistaken for by ear, when flagged so. */
  soundsLike: number | null;
}

export interface CheckedDraft {
  lines: HeardLine[];
  intents: VoiceIntent[];
  /** Lines the model wrote that were not kept (V7, a repeat, past the limit). */
  dropped: number;
}

/** V7: the line's words when every one of them was said; null otherwise. */
function wordsKept(words: string, said: ReadonlySet<string>): string | null {
  const tokens = tokensOf(words);
  return tokens.length > 0 && tokens.every((token) => said.has(token)) ? tokens.join(' ') : null;
}

function flagsOf(
  quantity: number | null,
  unclear: boolean,
  limits: DraftLimits,
): Pick<HeardLine, 'flags' | 'soundsLike'> {
  if (quantity === null) return { flags: ['quantity_not_heard'], soundsLike: null };
  const alike = limits.soundAlikes && limits.source === 'audio' ? soundAlike(quantity) : null;
  const flags: LineFlag[] = [
    ...(quantity > limits.checkAbove ? (['quantity_large'] as const) : []),
    ...(alike !== null ? (['quantity_sounds_alike'] as const) : []),
    ...(unclear ? (['quantity_unclear'] as const) : []),
  ];
  return { flags, soundsLike: alike };
}

/**
 * V5, V7: the model's draft held to the transcript. A line whose words were not all said, a
 * repeat and a line past the limit are dropped and counted; a quantity the transcript does not
 * state as a count, or states fewer times than lines claim it, is left blank.
 */
export function checkVoiceDraft(
  output: VoiceDraftOutput,
  transcript: string,
  limits: DraftLimits,
): CheckedDraft {
  const tokens = tokensOf(transcript);
  const said = new Set(tokens);
  const left = quantitiesSaid(tokens);
  const unclear = correctionSaid(tokens);
  const kept: Pick<HeardLine, 'words' | 'quantity' | 'unit'>[] = [];
  for (const raw of output.lines) {
    const words = wordsKept(raw.words, said);
    if (!words || kept.some((l) => l.words === words) || kept.length >= limits.maxLines) {
      continue;
    }
    const times = raw.quantity === null ? 0 : (left.get(raw.quantity) ?? 0);
    const quantity = times > 0 ? raw.quantity : null;
    if (quantity !== null) left.set(quantity, times - 1);
    const unit =
      raw.unit !== null && UNIT_WORDS[raw.unit].some((w) => said.has(w)) ? raw.unit : null;
    kept.push({ words, quantity, unit });
  }
  // A count nobody claimed ("2 bags cement 3 bags sand" drafted as one line, a pack size, a
  // figure taken back): which figure belongs to which line is then not certain for any of them.
  const spare = [...left.values()].some((times) => times > 0);
  const meant = intentsSaid(transcript);
  return {
    lines: kept.map((line, index) => ({
      lineNo: index + 1,
      ...line,
      ...flagsOf(line.quantity, unclear || spare, limits),
    })),
    intents: meant.filter((intent) => output.intents.includes(intent)),
    dropped: output.lines.length - kept.length,
  };
}

export interface ConfirmedLine {
  /** The quantity as the person left it. */
  quantity: number;
  /** What the draft heard, as the page sends it back; null when it heard none. */
  heardQuantity: number | null;
  /** The draft marked its quantities unclear (a figure was taken back). */
  unclear: boolean;
  source: VoiceSource;
  unitDiffers: boolean;
}

/**
 * V6: what the person must have ticked as checked for this line. A quantity they changed from
 * what was heard is their own figure: only its size is still checked.
 */
export function checksFor(
  line: ConfirmedLine,
  limits: { checkAbove: number; soundAlikes: boolean; checkUnit: boolean },
): VoiceCheck[] {
  const asHeard = line.heardQuantity === line.quantity;
  const alike =
    limits.soundAlikes && asHeard && line.source === 'audio' && soundAlike(line.quantity) !== null;
  return [
    ...(line.quantity > limits.checkAbove ? (['quantity_large'] as const) : []),
    ...(alike ? (['quantity_sounds_alike'] as const) : []),
    ...(asHeard && line.unclear ? (['quantity_unclear'] as const) : []),
    ...(limits.checkUnit && line.unitDiffers ? (['unit_differs'] as const) : []),
  ];
}

/** Words that say nothing of a product; the mock leaves them out of a line's words. */
const FILLERS = new Set([
  ...CORRECTIONS,
  'please',
  'i',
  'we',
  'need',
  'want',
  'add',
  'send',
  'of',
  'the',
  'a',
  'an',
  'some',
  'me',
  'us',
  'to',
  'cart',
  'my',
  'our',
  'for',
  'get',
  'give',
  'require',
  'um',
  'uh',
  'ok',
  'okay',
  'hello',
  'hi',
  'yes',
  'order',
  'in',
  'with',
  'is',
  'it',
  'them',
  'now',
  'too',
  'more',
  'that',
  'this',
  'mean',
  'make',
  'about',
  'around',
  'deliver',
  'today',
  'tomorrow',
  'urgent',
  'urgently',
]);
const BREAKS = new Set(['and', 'then', 'also', 'plus']);
const NUMBER_JOINS = new Set(['hundred', 'thousand', 'lakh']);

/** The transcript as the stretches a person says one product in. */
function segmentsOf(transcript: string): string[][] {
  return transcript.split(/[;!?\n]+|,(?!\d{3}\b)|\.(?!\d)/).flatMap((part) => {
    const tokens = tokensOf(part);
    const segments: string[][] = [[]];
    tokens.forEach((token, at) => {
      const joins =
        token === 'and' && NUMBER_JOINS.has(tokens[at - 1] ?? '') && isNumberWord(tokens[at + 1]);
      if (BREAKS.has(token) && !joins) segments.push([]);
      else segments.at(-1)!.push(token);
    });
    return segments.filter((segment) => segment.length > 0);
  });
}

function spokenLine(tokens: readonly string[]): VoiceDraftOutput['lines'][number] | null {
  const count = numbersIn(tokens).find((n) => !n.size && n.value >= 1) ?? null;
  const unitAt = tokens.findIndex((token) => UNIT_OF.has(token));
  const words = tokens
    .filter(
      (token, at) =>
        !(count && at >= count.from && at < count.to) && at !== unitAt && !FILLERS.has(token),
    )
    .join(' ')
    .slice(0, WORDS_MAX);
  if (!words || !/\p{L}/u.test(words)) return null;
  return {
    words,
    quantity: count && count.value <= QUANTITY_CEILING ? count.value : null,
    unit: unitAt >= 0 ? UNIT_OF.get(tokens[unitAt]!)! : null,
  };
}

/**
 * The mock's draft (deterministic, for tests, e2e and the evaluation's baseline): each stretch
 * between "and", "then" or a comma is one line, with the first count and unit said in it. A
 * stretch that only asks to order, pay or track is an intent, not a line.
 */
export function parseSpoken(transcript: string): VoiceDraftOutput {
  const lines = segmentsOf(transcript.slice(0, TRANSCRIPT_CEILING))
    .filter((segment) => intentsSaid(segment.join(' ')).length === 0)
    .flatMap((segment) => {
      const line = spokenLine(segment);
      return line ? [line] : [];
    })
    .slice(0, LINES_CEILING);
  return { lines, intents: intentsSaid(transcript) };
}
