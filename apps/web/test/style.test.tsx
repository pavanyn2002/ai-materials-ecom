// The style quiz in `web` (docs/design/style-quiz.md §2, §5, ST4–ST6): the signed-out quiz's
// cookie, its one move into the account at sign-in, the collections' stable order by a profile,
// the interiors request's answers, and the profile in words.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { StyleResult } from '../src/components/storefront/style-result';
import {
  byStyle,
  decodeGuestStyle,
  encodeGuestStyle,
  guestQuiz,
  isInteriors,
  moveGuestStyle,
  PREFILL_MAX,
  QUIZ_MAX_ANSWERS,
  quizAnswers,
  STYLE_COOKIE_MAX,
  STYLE_DAYS,
  styleAnswers,
  styleNotice,
  suitsAny,
  visitorTaste,
  type GuestStyle,
} from '../src/lib/storefront/style';

const REF = '8d0f4a52-91a3-4c3e-9b56-2f2d64f1c7aa';
const imageId = (n: number) => `sti_01JZ${String(n).padStart(22, '0')}`;
const answersOf = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ imageId: imageId(i + 1), liked: i % 2 === 0 }));
const guest: GuestStyle = {
  ref: REF,
  takenAt: '2026-10-22T06:00:00.000Z',
  answers: answersOf(12),
  styles: ['scandinavian', 'modern'],
  rooms: ['living', 'bedroom'],
};

describe('the signed-out quiz’s cookie (§2)', () => {
  it('round-trips and stays under 2 KB with the most answers and the longest codes', () => {
    expect(STYLE_DAYS).toBe(90);
    expect(decodeGuestStyle(encodeGuestStyle(guest))).toEqual(guest);
    const longest = 'a'.repeat(40);
    const full: GuestStyle = {
      ...guest,
      answers: answersOf(QUIZ_MAX_ANSWERS),
      styles: [longest, longest],
      rooms: [longest, longest, longest],
    };
    const value = encodeGuestStyle(full);
    expect(value.length).toBeLessThan(STYLE_COOKIE_MAX);
    expect(decodeGuestStyle(value)).toEqual(full);
  });

  it('reads anything malformed or tampered as no quiz', () => {
    const forged = (payload: unknown) => Buffer.from(JSON.stringify(payload)).toString('base64url');
    const stored = (over: Record<string, unknown>) =>
      forged({
        v: 1,
        r: REF,
        t: guest.takenAt,
        a: guest.answers.map((a) => [a.imageId, a.liked ? 1 : 0]),
        s: [],
        m: [],
        ...over,
      });
    expect(decodeGuestStyle(stored({}))).not.toBeNull();
    for (const bad of [
      undefined,
      '',
      'not base64 at all!',
      stored({ v: 2 }),
      stored({ r: 'short' }),
      stored({ t: 'yesterday' }),
      stored({ a: [[imageId(1), 1]] }),
      stored({ a: answersOf(12).map(() => ['prd_x', 1]) }),
      stored({ a: answersOf(12).map((a) => [a.imageId, 2]) }),
      stored({ s: ['a', 'b', 'c'] }),
      stored({ m: ['Living Room'] }),
      'x'.repeat(STYLE_COOKIE_MAX + 1),
    ]) {
      expect(decodeGuestStyle(bad)).toBeNull();
    }
  });
});

describe('the quiz form’s answers (ST2)', () => {
  it('takes 12 to 30 answers, each photo once', () => {
    expect(quizAnswers(JSON.stringify(answersOf(12)))).toEqual(answersOf(12));
    expect(quizAnswers(JSON.stringify(answersOf(30)))).toHaveLength(30);
    expect(quizAnswers(JSON.stringify(answersOf(11)))).toBeNull();
    expect(quizAnswers(JSON.stringify(answersOf(31)))).toBeNull();
    const twice = [...answersOf(11), answersOf(1)[0]];
    expect(quizAnswers(JSON.stringify(twice))).toBeNull();
    expect(quizAnswers('{not json')).toBeNull();
    expect(quizAnswers(null)).toBeNull();
  });
});

describe('moving the signed-out quiz in at sign-in (ST4)', () => {
  it('sends the cookie’s answers, time and reference', async () => {
    const put = vi.fn(async () => ({ status: 200 }));
    expect(await moveGuestStyle(guest, put)).toBe('moved');
    expect(put).toHaveBeenCalledWith({
      answers: guest.answers,
      takenAt: guest.takenAt,
      clientRef: REF,
    });
    expect(guestQuiz(guest).clientRef).toBe(REF);
  });

  it('drops a quiz core-api refuses, keeps one it could not take, and has nothing without one', async () => {
    expect(await moveGuestStyle(guest, async () => ({ status: 400 }))).toBe('dropped');
    expect(await moveGuestStyle(guest, async () => ({ status: 503 }))).toBe('kept');
    expect(
      await moveGuestStyle(guest, async () => {
        throw new Error('down');
      }),
    ).toBe('kept');
    const put = vi.fn(async () => ({ status: 200 }));
    expect(await moveGuestStyle(null, put)).toBe('none');
    expect(put).not.toHaveBeenCalled();
  });
});

describe('collections in the order of a style (§5, ST5)', () => {
  const c = (slug: string, styles: string[] = [], rooms: string[] = []) => ({
    slug,
    styles,
    rooms,
  });
  const list = [
    c('plain'),
    c('modern-kitchen', ['modern'], ['kitchen']),
    c('nordic-living', ['scandinavian'], ['living']),
    c('nordic', ['scandinavian']),
    c('living-only', [], ['living']),
    c('boho', ['boho']),
  ];
  const slugs = (items: readonly { slug: string }[]) => items.map((i) => i.slug);

  it('puts the first style first, then the second, a shared room adding one', () => {
    expect(
      slugs(byStyle(list, { styles: ['scandinavian', 'modern'], rooms: ['living', 'bedroom'] })),
    ).toEqual(['nordic-living', 'nordic', 'modern-kitchen', 'living-only', 'plain', 'boho']);
  });

  it('keeps the given order among equals and never hides or adds one', () => {
    const ordered = byStyle(list, { styles: ['industrial'], rooms: [] });
    expect(slugs(ordered)).toEqual(slugs(list));
    const roomsOnly = byStyle(list, { styles: [], rooms: ['kitchen'] });
    expect(slugs(roomsOnly)).toEqual([
      'modern-kitchen',
      'plain',
      'nordic-living',
      'nordic',
      'living-only',
      'boho',
    ]);
    expect([...roomsOnly].sort((a, b) => a.slug.localeCompare(b.slug))).toEqual(
      [...list].sort((a, b) => a.slug.localeCompare(b.slug)),
    );
  });

  it('leaves today’s order without a profile, and a new array either way', () => {
    const same = byStyle(list, null);
    expect(same).toEqual(list);
    expect(same).not.toBe(list);
    expect(byStyle([], { styles: ['modern'], rooms: [] })).toEqual([]);
  });
});

describe('what orders the shop (§6, ST5)', () => {
  const account = (quizTakenAt: string | null, styles: string[], rooms: string[] = []) => ({
    quizTakenAt,
    styles: styles.map((code) => ({ code })),
    rooms: rooms.map((code) => ({ code })),
  });
  const fromGuest = { styles: guest.styles, rooms: guest.rooms };

  it('is this browser’s quiz when signed out, or nothing without one', () => {
    expect(visitorTaste(guest)).toEqual(fromGuest);
    expect(visitorTaste(null)).toBeNull();
  });

  it('is the account’s profile when signed in, never an older quiz left on the device', () => {
    const mine = account('2026-10-22T07:00:00.000Z', ['modern'], ['kitchen']);
    expect(visitorTaste(guest, mine)).toEqual({ styles: ['modern'], rooms: ['kitchen'] });
    expect(visitorTaste(null, account(null, ['boho']))).toEqual({ styles: ['boho'], rooms: [] });
  });

  it('is the quiz not moved yet while the account has none, and nothing when Growth is down', () => {
    expect(visitorTaste(guest, account(null, ['boho']))).toEqual(fromGuest);
    expect(visitorTaste(guest, null)).toBeNull();
  });

  it('says it follows the style only when a collection carries one of its styles or rooms', () => {
    const taste = { styles: ['scandinavian'], rooms: ['living'] };
    const plain = { styles: [], rooms: [] };
    expect(suitsAny([plain, { styles: ['scandinavian'], rooms: [] }], taste)).toBe(true);
    expect(suitsAny([plain, { styles: [], rooms: ['living'] }], taste)).toBe(true);
    expect(suitsAny([plain, { styles: ['boho'], rooms: ['kitchen'] }], taste)).toBe(false);
    expect(suitsAny([plain], { styles: [], rooms: [] })).toBe(false);
    expect(suitsAny([{ styles: ['scandinavian'], rooms: [] }], null)).toBe(false);
  });
});

describe('the interiors request’s style (ST6, §9 Q4)', () => {
  const offered = [
    { code: 'interior_design', trade: 'interiors' },
    { code: 'tiling', trade: 'tiling' },
  ];

  it('carries the style only for an interiors service', () => {
    expect(isInteriors(offered, 'interior_design')).toBe(true);
    expect(isInteriors(offered, 'tiling')).toBe(false);
    expect(isInteriors(offered, 'unknown')).toBe(false);
    expect(styleAnswers({ style: 'Scandinavian', rooms: 'Living' }, false)).toEqual({});
  });

  it('keeps what the customer left: trimmed, empty ones out, too long refused', () => {
    expect(
      styleAnswers({ style: '  Scandinavian, Modern ', rooms: 'Living, Bedroom' }, true),
    ).toEqual({ style: 'Scandinavian, Modern', rooms: 'Living, Bedroom' });
    expect(styleAnswers({ style: 'Boho', rooms: '   ' }, true)).toEqual({ style: 'Boho' });
    expect(styleAnswers({ style: null, rooms: null }, true)).toEqual({});
    expect(styleAnswers({ style: 'x'.repeat(PREFILL_MAX), rooms: '' }, true)).toEqual({
      style: 'x'.repeat(PREFILL_MAX),
    });
    expect(styleAnswers({ style: 'x'.repeat(PREFILL_MAX + 1), rooms: '' }, true)).toBeNull();
  });
});

describe('the profile in words', () => {
  it('names the styles best first and the rooms, or says there is no favourite', () => {
    const shown = renderToStaticMarkup(
      <StyleResult
        styles={[
          { code: 'scandinavian', label: 'Scandinavian' },
          { code: 'modern', label: 'Modern' },
        ]}
        rooms={[{ code: 'living', label: 'Living' }]}
      />,
    );
    expect(shown).toMatch(/<h2 data-slot="style-result-title"[^>]*>Scandinavian · Modern<\/h2>/);
    expect(shown).toMatch(/<dd[^>]*>Living<\/dd>/);
    const none = renderToStaticMarkup(<StyleResult styles={[]} rooms={[]} headingLevel="h3" />);
    expect(none).toMatch(/<h3 data-slot="style-result-title"[^>]*>No clear favourite yet<\/h3>/);
    expect(none).toContain('href="/style?retake=1"');
  });

  it('says only the notices it wrote', () => {
    expect(styleNotice('saved_guest', 'en')).toContain('Sign in');
    expect(styleNotice('<script>', 'en')).toBeNull();
    expect(styleNotice(undefined, 'en')).toBeNull();
  });
});
