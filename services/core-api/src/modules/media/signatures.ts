// How each allowed type's bytes begin (R1-52): `complete` checks a file's first bytes against the
// type it was signed as, so a page or a script labelled as a photo is refused before anything
// processes or serves it.

/** How many leading bytes the check reads. */
export const SIGNATURE_BYTES = 16;

const ascii = (bytes: Uint8Array, at: number, text: string) =>
  [...text].every((c, i) => bytes[at + i] === c.charCodeAt(0));

/** HEIF brands phones write: HEVC stills and sequences, and the generic image brands. */
const HEIF_BRANDS = [
  'heic',
  'heix',
  'heim',
  'heis',
  'hevc',
  'hevx',
  'hevm',
  'hevs',
  'mif1',
  'msf1',
];

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** MP4 brands audio recorders write (Safari's MediaRecorder, phones' voice memos). */
const MP4_AUDIO_BRANDS = ['M4A ', 'M4B ', 'isom', 'iso2', 'iso5', 'iso6', 'mp41', 'mp42', 'dash'];

/** An MPEG audio frame's sync: eleven set bits. */
const mpegFrame = (b: Uint8Array) => b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0;

/** Tabs, line ends, printable ASCII and UTF-8's bytes: never a control byte. */
const textBytes = (b: Uint8Array) =>
  b.every((x) => x === 0x09 || x === 0x0a || x === 0x0d || (x >= 0x20 && x !== 0x7f));

/**
 * Text a CSV can begin with (boq.md B6): text bytes after UTF-8's byte-order mark, and not a page
 * (`<`). A CSV has no magic number; `isPlainText` then reads the whole file.
 */
const csvText = (b: Uint8Array) => {
  const at = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0;
  if (b.length <= at || b[at] === 0x3c) return false;
  return textBytes(b.subarray(at));
};

/** Text types are read whole at completion (boq.md B6), so they are at most this big. */
export const TEXT_SCAN_BYTES = 1024 * 1024;
export const scannedWhole = (contentType: string) => contentType === 'text/csv';

/** Markup a browser could act on: a tag, a comment or a declaration (`<b`, `</`, `<!`, `<?`). */
const MARKUP = /<[a-z!?/]/i;

/**
 * A CSV throughout (boq.md B6): text bytes from start to end and no markup anywhere, so a page or
 * a script saved as `.csv` is refused, not only one that starts with `<`.
 */
export function isPlainText(bytes: Uint8Array): boolean {
  if (!csvText(bytes)) return false;
  return !MARKUP.test(new TextDecoder('utf-8', { fatal: false }).decode(bytes));
}

const SIGNATURES: Record<string, (start: Uint8Array) => boolean> = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => PNG.every((value, i) => b[i] === value),
  'image/webp': (b) => ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP'),
  'image/heic': (b) => ascii(b, 4, 'ftyp') && HEIF_BRANDS.some((brand) => ascii(b, 8, brand)),
  'application/pdf': (b) => ascii(b, 0, '%PDF-'),
  // BOQ files (boq.md B6): a workbook is a zip (its local file header), a CSV is text.
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': (b) =>
    b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04,
  'text/csv': csvText,
  // Voice notes (ai-quote-drafts.md §2): Matroska/WebM's EBML header, an MP4 with an audio brand,
  // MP3 with its ID3 tag or a bare frame, Ogg pages, and WAVE in RIFF.
  'audio/webm': (b) => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3,
  'audio/mp4': (b) => ascii(b, 4, 'ftyp') && MP4_AUDIO_BRANDS.some((brand) => ascii(b, 8, brand)),
  'audio/mpeg': (b) => ascii(b, 0, 'ID3') || mpegFrame(b),
  'audio/ogg': (b) => ascii(b, 0, 'OggS'),
  'audio/wav': (b) => ascii(b, 0, 'RIFF') && ascii(b, 8, 'WAVE'),
};

/** Whether a file starting with `start` is of `contentType`; a type with no signature never is. */
export function hasSignature(contentType: string, start: Uint8Array): boolean {
  return SIGNATURES[contentType]?.(start) ?? false;
}

/** The types this check knows: every type a purpose allows must be one. */
export const SIGNED_TYPES: readonly string[] = Object.keys(SIGNATURES);
