// The style quiz's pure rules (docs/design/style-quiz.md §5): quiz scores over active images only,
// the learnt share, the profile's two styles and three rooms with its thresholds, the deck's
// per-style cap and room variety, the signed-out merge (ST4) and the interiors prefill (ST6).
import { describe, expect, it } from 'vitest';
import {
  DECK_PER_STYLE,
  DECK_SIZE,
  DEFAULT_ROOMS,
  DEFAULT_STYLES,
  deckOf,
  learntShares,
  newestDistinct,
  PREFILL_MAX,
  prefillOf,
  QUIZ_CLOCK_SKEW_MS,
  quizMerge,
  quizScores,
  quizTakenAt,
  styleProfile,
  type QuizAnswer,
  type TaggedImage,
} from '../src/modules/growth';

const STYLES = DEFAULT_STYLES.map((s) => s.code);
const ROOMS = DEFAULT_ROOMS.map((r) => r.code);

function images(list: [id: string, style: string, room: string, active?: boolean][]) {
  return new Map<string, TaggedImage>(
    list.map(([id, style, room, active = true]) => [id, { id, style, room, active }]),
  );
}

const like = (imageId: string): QuizAnswer => ({ imageId, liked: true });
const pass = (imageId: string): QuizAnswer => ({ imageId, liked: false });

describe('quiz scores', () => {
  const pool = images([
    ['a', 'scandinavian', 'living'],
    ['b', 'scandinavian', 'bedroom'],
    ['c', 'industrial', 'kitchen'],
    ['d', 'industrial', 'living', false],
  ]);

  it('is likes less passes over those shown, per style', () => {
    const q = quizScores([like('a'), pass('b'), pass('c')], pool);
    expect(q.get('scandinavian')).toBe(0);
    expect(q.get('industrial')).toBe(-1);
  });

  it('counts nothing for a retired or unknown image', () => {
    const q = quizScores([like('d'), like('zz'), like('c')], pool);
    expect(q.get('industrial')).toBe(1);
    expect(q.has('modern')).toBe(false);
  });
});

describe('learnt share', () => {
  it('is the share of products held by a collection tagged with the style', () => {
    const l = learntShares([['scandinavian', 'modern'], ['scandinavian'], [], ['modern']]);
    expect(l.get('scandinavian')).toBe(0.5);
    expect(l.get('modern')).toBe(0.5);
  });

  it('counts a style once per product', () => {
    expect(learntShares([['boho', 'boho']]).get('boho')).toBe(1);
  });

  it('keeps the newest distinct products, at most the limit', () => {
    const at = (d: number) => new Date(Date.UTC(2026, 0, d));
    const ids = newestDistinct(
      [
        { productId: 'p1', at: at(1) },
        { productId: 'p2', at: at(3) },
        { productId: 'p1', at: at(5) },
        { productId: 'p3', at: at(2) },
      ],
      2,
    );
    expect(ids).toEqual(['p1', 'p2']);
  });
});

describe('the profile', () => {
  const pool = images([
    ['s1', 'scandinavian', 'living'],
    ['s2', 'scandinavian', 'bedroom'],
    ['m1', 'modern', 'living'],
    ['m2', 'modern', 'kitchen'],
    ['i1', 'industrial', 'bathroom'],
    ['b1', 'boho', 'outdoor'],
  ]);
  const profile = (answers: QuizAnswer[] | null, learnt: string[][] | null = null) =>
    styleProfile({ answers, images: pool, learnt, styles: STYLES, rooms: ROOMS });

  it('takes the two best styles above zero and the rooms with most likes', () => {
    const p = profile([like('s1'), like('s2'), like('m1'), pass('m2'), pass('i1'), like('b1')]);
    expect(p.styles).toEqual(['scandinavian', 'boho']);
    expect(p.rooms).toEqual(['living', 'bedroom', 'outdoor']);
  });

  it('breaks ties by the styles’ order', () => {
    const p = profile([like('b1'), like('s1'), like('m1')]);
    expect(p.styles).toEqual(['modern', 'scandinavian']);
  });

  it('adds half the learnt share to the quiz score', () => {
    // Quiz: modern 0 (one like, one pass); learnt: all four products are modern.
    const p = profile([like('m1'), pass('m2')], [['modern'], ['modern'], ['modern'], ['modern']]);
    expect(p.styles).toEqual(['modern']);
  });

  it('is empty with no quiz and fewer than three learnt products', () => {
    expect(profile(null, [['modern'], ['modern']])).toEqual({ styles: [], rooms: [] });
    expect(profile(null, [['modern'], ['modern'], ['boho']]).styles).toEqual(['modern', 'boho']);
    expect(profile(null)).toEqual({ styles: [], rooms: [] });
  });

  it('leaves out a style no longer in the list', () => {
    const p = styleProfile({
      answers: [like('s1')],
      images: pool,
      learnt: null,
      styles: ['modern'],
      rooms: ROOMS,
    });
    expect(p.styles).toEqual([]);
  });
});

describe('the deck', () => {
  const first = () => 0;
  const tagged = STYLES.flatMap((style) =>
    ROOMS.map((room, i) => ({ id: `${style}-${i}`, style, room })),
  );

  it('takes at most three per style, from different rooms, up to the deck size', () => {
    const deck = deckOf(tagged, STYLES, first);
    expect(deck).toHaveLength(Math.min(DECK_SIZE, STYLES.length * DECK_PER_STYLE));
    for (const style of STYLES) {
      const mine = tagged.filter((i) => i.style === style && deck.includes(i.id));
      expect(mine).toHaveLength(DECK_PER_STYLE);
      expect(new Set(mine.map((i) => i.room)).size).toBe(DECK_PER_STYLE);
    }
  });

  it('skips images of a style not in the list', () => {
    const deck = deckOf(tagged, ['boho'], first);
    expect(deck.every((id) => id.startsWith('boho-'))).toBe(true);
    expect(deck).toHaveLength(DECK_PER_STYLE);
  });

  it('uses the random pick it is given', () => {
    const last = (n: number) => n - 1;
    expect(deckOf(tagged, STYLES, last)).not.toEqual(deckOf(tagged, STYLES, first));
  });
});

describe('moving a signed-out quiz in (ST4)', () => {
  const t = (iso: string) => new Date(iso);

  it('answers the same profile for the same reference', () => {
    expect(
      quizMerge(
        { takenAt: t('2026-10-01T00:00:00Z'), ref: 'r1' },
        { takenAt: t('2026-10-01T00:00:00Z'), ref: 'r1' },
      ),
    ).toBe('same');
  });

  it('replaces under the same reference when the quiz is newer (M3)', () => {
    const mine = { takenAt: t('2026-10-01T00:00:00Z'), ref: 'r1' };
    expect(quizMerge(mine, { takenAt: t('2026-10-02T00:00:00Z'), ref: 'r1' })).toBe('replace');
    expect(quizMerge(mine, { takenAt: t('2026-09-30T00:00:00Z'), ref: 'r1' })).toBe('keep');
  });

  it('always replaces with a signed-in retake (no reference)', () => {
    const mine = { takenAt: t('2026-10-05T00:00:00Z'), ref: 'r1' };
    expect(quizMerge(mine, { takenAt: t('2026-10-05T00:00:00Z'), ref: null })).toBe('replace');
  });

  it('replaces an older quiz and drops an older one sent', () => {
    const mine = { takenAt: t('2026-10-05T00:00:00Z'), ref: null };
    expect(quizMerge(mine, { takenAt: t('2026-10-06T00:00:00Z'), ref: 'r2' })).toBe('replace');
    expect(quizMerge(mine, { takenAt: t('2026-10-04T00:00:00Z'), ref: 'r2' })).toBe('keep');
    expect(quizMerge(null, { takenAt: t('2026-10-04T00:00:00Z'), ref: 'r2' })).toBe('replace');
    expect(
      quizMerge({ takenAt: null, ref: null }, { takenAt: t('2026-10-04T00:00:00Z'), ref: null }),
    ).toBe('replace');
  });
});

describe('when a quiz was taken (M2)', () => {
  const now = new Date('2026-10-22T10:00:00Z');
  const at = (ms: number) => new Date(now.getTime() + ms);

  it('keeps a past time sent with a reference', () => {
    expect(quizTakenAt(at(-60_000), now, 'r1')).toEqual(at(-60_000));
  });

  it('clamps a little clock skew to now and refuses beyond it', () => {
    expect(quizTakenAt(at(QUIZ_CLOCK_SKEW_MS), now, 'r1')).toEqual(now);
    expect(quizTakenAt(at(QUIZ_CLOCK_SKEW_MS + 1), now, 'r1')).toBeNull();
    expect(quizTakenAt(at(QUIZ_CLOCK_SKEW_MS + 1), now, null)).toBeNull();
  });

  it('stamps a signed-in retake with now', () => {
    expect(quizTakenAt(at(-86_400_000), now, null)).toEqual(now);
  });
});

describe('the interiors prefill (ST6)', () => {
  it('joins the labels with commas', () => {
    expect(prefillOf(['Scandinavian', 'Modern'], ['Living', 'Bedroom'])).toEqual({
      style: 'Scandinavian, Modern',
      rooms: 'Living, Bedroom',
    });
  });

  it('is null when there is nothing to say, and never longer than the limit', () => {
    expect(prefillOf([], [])).toEqual({ style: null, rooms: null });
    expect(prefillOf(['x'.repeat(400), 'y'.repeat(400)], []).style).toHaveLength(PREFILL_MAX);
  });
});
