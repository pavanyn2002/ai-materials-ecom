// The style quiz's pure rules (docs/design/style-quiz.md §5): plain counts, no AI. Each tunable is
// one named default here (owner, 2026-10-22: nothing a buyer may change is hard-coded elsewhere);
// the styles and rooms themselves are data, `growth_style_terms`, seeded with the defaults below.

/** What a term names: a style, or a room (ST1). */
export const STYLE_TERM_KINDS = ['style', 'room'] as const;
export type StyleTermKind = (typeof STYLE_TERM_KINDS)[number];
export const STYLE_TERM_STATUSES = ['active', 'archived'] as const;
export type StyleTermStatus = (typeof STYLE_TERM_STATUSES)[number];
export const STYLE_IMAGE_STATUSES = ['active', 'retired'] as const;
export type StyleImageStatus = (typeof STYLE_IMAGE_STATUSES)[number];
export const STYLE_TERM_CODE = /^[a-z][a-z0-9_]{1,39}$/;

/** §9 Q2: the styles the migration seeds; Ops change them in `growth_style_terms`. */
export const DEFAULT_STYLES = [
  { code: 'modern', label: 'Modern' },
  { code: 'minimal', label: 'Minimal' },
  { code: 'scandinavian', label: 'Scandinavian' },
  { code: 'industrial', label: 'Industrial' },
  { code: 'contemporary_indian', label: 'Contemporary Indian' },
  { code: 'traditional_indian', label: 'Traditional Indian' },
  { code: 'boho', label: 'Boho' },
  { code: 'classic', label: 'Classic' },
] as const;
/** ST1: the catalogue's `room` values, seeded alongside. */
export const DEFAULT_ROOMS = [
  { code: 'living', label: 'Living' },
  { code: 'bedroom', label: 'Bedroom' },
  { code: 'kitchen', label: 'Kitchen' },
  { code: 'bathroom', label: 'Bathroom' },
  { code: 'outdoor', label: 'Outdoor' },
  { code: 'commercial', label: 'Commercial' },
] as const;

/** The deck: at most this many images, and at most this many of one style. */
export const DECK_SIZE = 24;
export const DECK_PER_STYLE = 3;
/** ST2: a quiz's answers. A deck smaller than the minimum is not offered. */
export const QUIZ_MIN_ANSWERS = 12;
export const QUIZ_MAX_ANSWERS = 30;
/** How far ahead of the server a browser's clock may be when it sends `takenAt`. */
export const QUIZ_CLOCK_SKEW_MS = 5 * 60_000;
/** How long one instance reuses the deck's pool of photos and their URLs. */
export const DECK_CACHE_MS = 60_000;
/** §9 Q3: score = quiz × QUIZ_WEIGHT + learnt share × LEARNT_WEIGHT. */
export const QUIZ_WEIGHT = 1;
export const LEARNT_WEIGHT = 0.5;
/** ST3: boards and delivered orders of this many days, at most this many products. */
export const LEARNING_WINDOW_DAYS = 365;
export const LEARNT_MAX_PRODUCTS = 200;
/** With no quiz, fewer learnt products than this give no profile. */
export const LEARNT_MIN_PRODUCTS = 3;
/** A profile's styles and rooms. */
export const PROFILE_STYLES = 2;
export const PROFILE_ROOMS = 3;
/** A collection's style and room tags, each (§2). */
export const COLLECTION_MAX_TAGS = 3;
export const IMAGE_ALT_MAX = 120;
/** ST6: each prefilled answer. */
export const PREFILL_MAX = 500;

export interface QuizAnswer {
  imageId: string;
  liked: boolean;
}

export interface TaggedImage {
  id: string;
  style: string;
  room: string;
  active: boolean;
}

/** q(s) = (likes − passes) / shown, over the answers whose image is active (ST2). */
export function quizScores(
  answers: readonly QuizAnswer[],
  images: ReadonlyMap<string, TaggedImage>,
): Map<string, number> {
  const tally = new Map<string, { net: number; shown: number }>();
  for (const answer of answers) {
    const image = images.get(answer.imageId);
    if (!image?.active) continue;
    const t = tally.get(image.style) ?? { net: 0, shown: 0 };
    tally.set(image.style, { net: t.net + (answer.liked ? 1 : -1), shown: t.shown + 1 });
  }
  return new Map([...tally].map(([style, t]) => [style, t.net / t.shown]));
}

/** l(s): the share of the learnt products held by a published collection tagged `s`. */
export function learntShares(productStyles: readonly (readonly string[])[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const styles of productStyles) {
    for (const style of new Set(styles)) counts.set(style, (counts.get(style) ?? 0) + 1);
  }
  return new Map([...counts].map(([style, n]) => [style, n / productStyles.length]));
}

/** The newest distinct products first, at most `max`. */
export function newestDistinct(
  items: readonly { productId: string; at: Date }[],
  max = LEARNT_MAX_PRODUCTS,
): string[] {
  const sorted = [...items].sort((a, b) => b.at.getTime() - a.at.getTime());
  return [...new Set(sorted.map((i) => i.productId))].slice(0, max);
}

/** The best `n` of `order` with a score above 0; ties keep `order`. */
function best(order: readonly string[], score: (code: string) => number, n: number) {
  return order
    .map((code, i) => ({ code, i, s: score(code) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, n)
    .map((x) => x.code);
}

/**
 * §5: the two best styles above 0 (quiz plus half the learnt share), ties in the styles' order;
 * the three rooms with most likes. No quiz and too few learnt products: empty.
 */
export function styleProfile(input: {
  answers: readonly QuizAnswer[] | null;
  images: ReadonlyMap<string, TaggedImage>;
  /** Each learnt product's styles; null when learning is off (ST3). */
  learnt: readonly (readonly string[])[] | null;
  /** The active styles and rooms, in their order. */
  styles: readonly string[];
  rooms: readonly string[];
}): { styles: string[]; rooms: string[] } {
  const learnt = input.learnt ?? [];
  if (!input.answers && learnt.length < LEARNT_MIN_PRODUCTS) return { styles: [], rooms: [] };
  const q = quizScores(input.answers ?? [], input.images);
  const l = learnt.length > 0 ? learntShares(learnt) : new Map<string, number>();
  const likes = new Map<string, number>();
  for (const answer of input.answers ?? []) {
    const image = input.images.get(answer.imageId);
    if (answer.liked && image?.active) likes.set(image.room, (likes.get(image.room) ?? 0) + 1);
  }
  return {
    styles: best(
      input.styles,
      (s) => (q.get(s) ?? 0) * QUIZ_WEIGHT + (l.get(s) ?? 0) * LEARNT_WEIGHT,
      PROFILE_STYLES,
    ),
    rooms: best(input.rooms, (r) => likes.get(r) ?? 0, PROFILE_ROOMS),
  };
}

/** Fisher–Yates with the given pick (0 ≤ pick(n) < n). */
function shuffle<T>(list: readonly T[], pick: (n: number) => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = pick(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * The deck (§4): per active style at most DECK_PER_STYLE images, one room at a time so they vary,
 * then all of them in random order, at most DECK_SIZE.
 */
export function deckOf(
  images: readonly { id: string; style: string; room: string }[],
  styles: readonly string[],
  pick: (n: number) => number,
): string[] {
  const chosen: string[] = [];
  for (const style of styles) {
    const byRoom = new Map<string, string[]>();
    for (const image of shuffle(
      images.filter((i) => i.style === style),
      pick,
    )) {
      byRoom.set(image.room, [...(byRoom.get(image.room) ?? []), image.id]);
    }
    const queues = [...byRoom.values()];
    const mine: string[] = [];
    for (let round = 0; mine.length < DECK_PER_STYLE && queues.some((q) => q.length > round);) {
      for (const queue of queues) {
        if (mine.length < DECK_PER_STYLE && queue[round]) mine.push(queue[round]!);
      }
      round += 1;
    }
    chosen.push(...mine);
  }
  return shuffle(chosen, pick).slice(0, DECK_SIZE);
}

/**
 * ST4: a quiz moved in by its reference. The same reference and time answers the profile as it
 * is; a newer quiz replaces the account's (under the same reference too), an older one is dropped.
 * A quiz taken signed in (no reference) always replaces.
 */
export function quizMerge(
  current: { takenAt: Date | null; ref: string | null } | null,
  incoming: { takenAt: Date; ref: string | null },
): 'same' | 'replace' | 'keep' {
  if (incoming.ref === null) return 'replace';
  if (current?.ref === incoming.ref && current.takenAt?.getTime() === incoming.takenAt.getTime()) {
    return 'same';
  }
  if (!current?.takenAt || incoming.takenAt > current.takenAt) return 'replace';
  return 'keep';
}

/**
 * When the quiz counts as taken: a little ahead of `now` (clock skew) is now, further is refused
 * (null). A quiz taken signed in (no reference) is stamped `now`, so a retake always wins.
 */
export function quizTakenAt(sent: Date, now: Date, ref: string | null): Date | null {
  if (sent.getTime() - now.getTime() > QUIZ_CLOCK_SKEW_MS) return null;
  if (ref === null || sent > now) return now;
  return sent;
}

/** ST6: the interiors request's prefilled answers, labels joined with ", ". */
export function prefillOf(
  styleLabels: readonly string[],
  roomLabels: readonly string[],
): { style: string | null; rooms: string | null } {
  const join = (labels: readonly string[]) =>
    labels.length === 0 ? null : labels.join(', ').slice(0, PREFILL_MAX);
  return { style: join(styleLabels), rooms: join(roomLabels) };
}
