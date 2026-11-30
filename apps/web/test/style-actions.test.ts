// The style quiz's server actions (docs/design/style-quiz.md §4, ST4): a quiz saved into the
// account or kept in this browser's cookie with a fresh reference, answers kept when a save fails;
// and the signed-out quiz moved in later, its cookie cleared only once it moved.
import { beforeEach, describe, expect, it, vi } from 'vitest';

class Redirect extends Error {
  constructor(readonly url: string) {
    super(`redirect ${url}`);
  }
}

const put = vi.fn();
const preview = vi.fn();
const forget = vi.fn();
const jar = new Map<string, string>();
let token: string | undefined = 'session';

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Redirect(url);
  },
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { value: jar.get(name) } : undefined),
    has: (name: string) => jar.has(name),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: ({ name }: { name: string }) => void jar.delete(name),
  }),
}));
vi.mock('../src/lib/account/session', () => ({
  sessionToken: async () => token,
  requireCustomer: async () => ({ token }),
  coreApi: () => ({ PUT: put }),
}));
vi.mock('../src/lib/site-data', () => ({
  previewStyle: preview,
  forgetMyStyle: forget,
  visitorPlace: vi.fn(),
}));

const { saveStyleQuiz } = await import('../src/app/actions/style');
const { keepGuestStyle } = await import('../src/app/account/(signed-in)/style/actions');
const { moveGuestStyleInto } = await import('../src/lib/storefront/style-move');
const { decodeGuestStyle, encodeGuestStyle, STYLE_COOKIE } =
  await import('../src/lib/storefront/style');

const imageId = (n: number) => `sti_01JZ${String(n).padStart(22, '0')}`;
const answers = Array.from({ length: 12 }, (_, i) => ({ imageId: imageId(i + 1), liked: i < 3 }));
const form = (value: unknown = answers) => {
  const f = new FormData();
  f.set('answers', typeof value === 'string' ? value : JSON.stringify(value));
  return f;
};
const reply = (status: number, code?: string) => ({
  response: new Response(null, { status }),
  error: code ? { error: { code, message: 'x', requestId: 'r' } } : undefined,
});
const scored = {
  styles: [{ code: 'scandinavian', label: 'Scandinavian' }],
  rooms: [{ code: 'living', label: 'Living' }],
};
const guestCookie = () =>
  encodeGuestStyle({
    ref: '8d0f4a52-91a3-4c3e-9b56-2f2d64f1c7aa',
    takenAt: '2026-10-22T06:00:00.000Z',
    answers,
    styles: ['scandinavian'],
    rooms: ['living'],
  });

/** Where an action sent the visitor, or what it answered when it stayed. */
async function outcome(run: () => Promise<unknown>): Promise<unknown> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof Redirect) return error.url;
    throw error;
  }
}

beforeEach(() => {
  token = 'session';
  jar.clear();
  put.mockReset();
  preview.mockReset();
  forget.mockReset();
});

describe('saving the quiz signed in', () => {
  it('saves it with now as its time and no reference, forgets the cached profile and the cookie', async () => {
    jar.set(STYLE_COOKIE, guestCookie());
    put.mockResolvedValue(reply(200));
    expect(await outcome(() => saveStyleQuiz(null, form()))).toBe('/style?notice=saved');
    const body = put.mock.calls[0]![1].body;
    expect(body.answers).toEqual(answers);
    expect(body).not.toHaveProperty('clientRef');
    expect(Math.abs(Date.parse(body.takenAt) - Date.now())).toBeLessThan(5_000);
    expect(forget).toHaveBeenCalledWith('session');
    expect(jar.has(STYLE_COOKIE)).toBe(false);
  });

  it('counts any 2xx as saved', async () => {
    put.mockResolvedValue(reply(204));
    expect(await outcome(() => saveStyleQuiz(null, form()))).toBe('/style?notice=saved');
  });

  it('keeps the answers when core-api fails or cannot be reached, and touches nothing', async () => {
    jar.set(STYLE_COOKIE, guestCookie());
    put.mockResolvedValueOnce(reply(503));
    expect(await outcome(() => saveStyleQuiz(null, form()))).toEqual({ error: 'failed' });
    put.mockRejectedValueOnce(new Error('down'));
    expect(await outcome(() => saveStyleQuiz(null, form()))).toEqual({ error: 'failed' });
    put.mockResolvedValueOnce(reply(400, 'VALIDATION'));
    expect(await outcome(() => saveStyleQuiz(null, form()))).toEqual({ error: 'failed' });
    expect(forget).not.toHaveBeenCalled();
    expect(jar.has(STYLE_COOKIE)).toBe(true);
  });

  it('starts a fresh deck when the photos changed', async () => {
    put.mockResolvedValue(reply(400, 'QUIZ_INVALID'));
    expect(await outcome(() => saveStyleQuiz(null, form()))).toBe(
      '/style?retake=1&notice=QUIZ_INVALID',
    );
  });

  it('keeps it on this device when the session is gone', async () => {
    put.mockResolvedValue(reply(401));
    preview.mockResolvedValue(scored);
    expect(await outcome(() => saveStyleQuiz(null, form()))).toBe('/style?notice=saved_guest');
    expect(decodeGuestStyle(jar.get(STYLE_COOKIE))?.styles).toEqual(['scandinavian']);
  });
});

describe('saving the quiz signed out', () => {
  beforeEach(() => {
    token = undefined;
  });

  it('refuses answers that are not a whole quiz, keeping them', async () => {
    expect(await outcome(() => saveStyleQuiz(null, form(answers.slice(0, 11))))).toEqual({
      error: 'quiz',
    });
    expect(await outcome(() => saveStyleQuiz(null, form('not json')))).toEqual({ error: 'quiz' });
    expect(preview).not.toHaveBeenCalled();
  });

  it('keeps each quiz in the cookie with a fresh reference', async () => {
    preview.mockResolvedValue(scored);
    expect(await outcome(() => saveStyleQuiz(null, form()))).toBe('/style?notice=saved_guest');
    const first = decodeGuestStyle(jar.get(STYLE_COOKIE));
    expect(first).toMatchObject({ answers, styles: ['scandinavian'], rooms: ['living'] });
    await outcome(() => saveStyleQuiz(null, form()));
    const second = decodeGuestStyle(jar.get(STYLE_COOKIE));
    expect(second?.ref).not.toBe(first?.ref);
    expect(put).not.toHaveBeenCalled();
  });

  it('keeps the answers when Growth cannot score them', async () => {
    preview.mockResolvedValue(null);
    expect(await outcome(() => saveStyleQuiz(null, form()))).toEqual({ error: 'failed' });
    expect(jar.has(STYLE_COOKIE)).toBe(false);
  });
});

describe('moving the signed-out quiz in (ST4)', () => {
  it('clears the cookie and the cached profile once it moved', async () => {
    jar.set(STYLE_COOKIE, guestCookie());
    put.mockResolvedValue(reply(200));
    expect(await moveGuestStyleInto('session')).toBe('moved');
    expect(put.mock.calls[0]![1].body.clientRef).toBe('8d0f4a52-91a3-4c3e-9b56-2f2d64f1c7aa');
    expect(jar.has(STYLE_COOKIE)).toBe(false);
    expect(forget).toHaveBeenCalledWith('session');
  });

  it('keeps the cookie when core-api refuses it, cannot take it now, or the session is gone', async () => {
    for (const [status, result] of [
      [400, 'dropped'],
      [503, 'kept'],
      [401, 'kept'],
    ] as const) {
      jar.set(STYLE_COOKIE, guestCookie());
      put.mockResolvedValueOnce(reply(status));
      expect(await moveGuestStyleInto('session'), String(status)).toBe(result);
      expect(jar.has(STYLE_COOKIE), String(status)).toBe(true);
    }
    expect(forget).not.toHaveBeenCalled();
  });

  it('clears a cookie that holds no quiz, without asking core-api', async () => {
    jar.set(STYLE_COOKIE, 'garbage');
    expect(await moveGuestStyleInto('session')).toBe('none');
    expect(jar.has(STYLE_COOKIE)).toBe(false);
    expect(put).not.toHaveBeenCalled();
  });
});

describe('keeping the quiz from the account’s page (§7)', () => {
  it('says moved only when it moved, and the refusal apart from a failure', async () => {
    const cases = [
      [reply(200), '/account/style?notice=style_moved'],
      [reply(400, 'QUIZ_INVALID'), '/account/style?error=style_dropped'],
      [reply(503), '/account/style?error=style_move'],
    ] as const;
    for (const [answer, url] of cases) {
      jar.set(STYLE_COOKIE, guestCookie());
      put.mockResolvedValueOnce(answer);
      expect(await outcome(() => keepGuestStyle())).toBe(url);
    }
    jar.clear();
    expect(await outcome(() => keepGuestStyle())).toBe('/account/style');
  });
});
