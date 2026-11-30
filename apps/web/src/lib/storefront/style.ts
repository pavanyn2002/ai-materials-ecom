// The style quiz in `web` (docs/design/style-quiz.md §2, §5, ST4–ST6): a signed-out visitor's quiz
// in one cookie, moved into the account once at sign-in by its reference; the collections ordered
// by a profile (only reordered, stably); and an interiors request's style answers. Pure, so the
// cookie, the move, the order and the answers are unit-tested.
import { z } from 'zod';
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { libShopStyleNotices } from '../../i18n/messages/lib-shop-style-notices';

/** The quiz's page; `style` is one of contracts' RESERVED_SLUGS. */
export const STYLE_PATH = '/style';
export const STYLE_COOKIE = 'web_style';
/** §9 Q5: kept as long as the guest board. */
export const STYLE_DAYS = 90;
/** §2: the cookie's value stays under 2 KB. */
export const STYLE_COOKIE_MAX = 2048;
/** §7: how long a page waits for Growth before it shows today's order. */
export const STYLE_WAIT_MS = 300;
/** How long the new-request form waits for the profile before it leaves the style empty. */
export const PREFILL_WAIT_MS = 2000;
/** ST2: a quiz's answers, as core-api takes them. */
export const QUIZ_MIN_ANSWERS = 12;
export const QUIZ_MAX_ANSWERS = 30;
/** A profile's styles and rooms (§5). */
export const PROFILE_STYLES = 2;
export const PROFILE_ROOMS = 3;
/** ST6: each prefilled answer, as a request's answers take it. */
export const PREFILL_MAX = 500;
/** §9 Q4: only these services' requests carry the style. */
export const INTERIORS_TRADE = 'interiors';

const IMAGE_ID = /^sti_[0-9A-HJKMNP-TV-Z]{26}$/;
const TERM = /^[a-z][a-z0-9_]{1,39}$/;
const REF = /^[A-Za-z0-9-]{8,64}$/;

export interface QuizAnswer {
  imageId: string;
  liked: boolean;
}

/** What the order needs: the profile's style codes (best first) and room codes. */
export interface StyleTaste {
  styles: string[];
  rooms: string[];
}

/** The account's profile, as far as the order needs it (`GET /v1/me/style`). */
export interface AccountStyle {
  quizTakenAt: string | null;
  styles: readonly { code: string }[];
  rooms: readonly { code: string }[];
}

/** The quiz form's answer when it was not saved (a code `styleNotice` words); the answers stay. */
export type QuizSave = { error: string } | null;

export interface GuestStyle extends StyleTaste {
  /** ST4: minted when the quiz was taken; the account's profile keeps it. */
  ref: string;
  takenAt: string;
  answers: QuizAnswer[];
}

const Answers = z
  .array(z.object({ imageId: z.string().regex(IMAGE_ID), liked: z.boolean() }))
  .min(QUIZ_MIN_ANSWERS)
  .max(QUIZ_MAX_ANSWERS)
  .refine((list) => new Set(list.map((a) => a.imageId)).size === list.length);

/** The quiz form's answers (JSON from the quiz), or null when they are not a whole quiz. */
export function quizAnswers(value: unknown): QuizAnswer[] | null {
  if (typeof value !== 'string' || value.length > 4000) return null;
  try {
    const parsed = Answers.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const Stored = z.object({
  v: z.literal(1),
  r: z.string().regex(REF),
  t: z.iso.datetime(),
  a: z
    .array(z.tuple([z.string().regex(IMAGE_ID), z.union([z.literal(0), z.literal(1)])]))
    .min(QUIZ_MIN_ANSWERS)
    .max(QUIZ_MAX_ANSWERS),
  s: z.array(z.string().regex(TERM)).max(PROFILE_STYLES),
  m: z.array(z.string().regex(TERM)).max(PROFILE_ROOMS),
});

export const encodeGuestStyle = (style: GuestStyle) =>
  Buffer.from(
    JSON.stringify({
      v: 1,
      r: style.ref,
      t: style.takenAt,
      a: style.answers.map((a) => [a.imageId, a.liked ? 1 : 0]),
      s: style.styles,
      m: style.rooms,
    }),
  ).toString('base64url');

/** The signed-out quiz in the cookie, or null when there is none or it is malformed (§2). */
export function decodeGuestStyle(value: string | undefined): GuestStyle | null {
  if (!value || value.length > STYLE_COOKIE_MAX) return null;
  try {
    const parsed = Stored.safeParse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')));
    if (!parsed.success) return null;
    const { r, t, a, s, m } = parsed.data;
    return {
      ref: r,
      takenAt: t,
      answers: a.map(([imageId, liked]) => ({ imageId, liked: liked === 1 })),
      styles: s,
      rooms: m,
    };
  } catch {
    return null;
  }
}

/** ST4: the body that moves the cookie's quiz into the account, carrying its reference. */
export const guestQuiz = (style: GuestStyle) => ({
  answers: style.answers,
  takenAt: style.takenAt,
  clientRef: style.ref,
});

/**
 * Only `moved` clears the cookie. `dropped` (core-api refused the quiz) keeps it, so the answers
 * still order the shop on this device and a retake replaces them; `kept` keeps it to retry.
 */
export type StyleMove = 'none' | 'moved' | 'dropped' | 'kept';

/**
 * ST4 and §6: moves the signed-out quiz into the account through `put` (`PUT /v1/me/style/quiz`).
 * Sending the same reference again answers the same profile, so a retry cannot double it.
 */
export async function moveGuestStyle(
  style: GuestStyle | null,
  put: (body: ReturnType<typeof guestQuiz>) => Promise<{ status: number }>,
): Promise<StyleMove> {
  if (!style) return 'none';
  try {
    const { status } = await put(guestQuiz(style));
    if (status >= 200 && status < 300) return 'moved';
    return status === 400 ? 'dropped' : 'kept';
  } catch {
    return 'kept';
  }
}

/**
 * §5 and ST5: collections by their affinity to the profile, highest first, keeping the given order
 * among equals: 2 for the first style, 1 for the second, plus 1 for a shared room. Never hides or
 * adds one; without a profile the order is unchanged.
 */
export function byStyle<T extends { styles: readonly string[]; rooms: readonly string[] }>(
  items: readonly T[],
  taste: StyleTaste | null,
): T[] {
  if (!taste) return [...items];
  const [first, second] = taste.styles;
  const affinity = (item: T) =>
    (first && item.styles.includes(first) ? 2 : second && item.styles.includes(second) ? 1 : 0) +
    (item.rooms.some((room) => taste.rooms.includes(room)) ? 1 : 0);
  return items
    .map((item, index) => ({ item, index, score: affinity(item) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((x) => x.item);
}

/**
 * §6, ST5: what orders the shop. Signed out (`account` undefined), this browser's quiz. Signed in,
 * the account's profile; the browser's quiz only while the account has none from a quiz (it did
 * not move yet), and nothing when Growth cannot answer, never an older quiz left on the device.
 */
export function visitorTaste(
  guest: GuestStyle | null,
  account?: AccountStyle | null,
): StyleTaste | null {
  const fromGuest = guest ? { styles: guest.styles, rooms: guest.rooms } : null;
  if (account === undefined) return fromGuest;
  if (account === null) return null;
  if (account.quizTakenAt === null && fromGuest) return fromGuest;
  return { styles: account.styles.map((s) => s.code), rooms: account.rooms.map((r) => r.code) };
}

/** Whether the order follows the style: it names some style or room that a collection carries. */
export const suitsAny = (
  items: readonly { styles: readonly string[]; rooms: readonly string[] }[],
  taste: StyleTaste | null,
) =>
  taste !== null &&
  items.some(
    (item) =>
      item.styles.some((s) => taste.styles.includes(s)) ||
      item.rooms.some((r) => taste.rooms.includes(r)),
  );

/** Whether the service chosen is one whose request carries the style (§9 Q4). */
export const isInteriors = (
  services: readonly { code: string; trade: string }[],
  serviceCode: string,
) => services.some((s) => s.code === serviceCode && s.trade === INTERIORS_TRADE);

/**
 * ST6: the request's `answers` from the form's style and rooms, as the customer left them: trimmed,
 * empty ones left out, nothing for a service that is not interiors. Null when one is too long.
 */
export function styleAnswers(
  fields: { style: unknown; rooms: unknown },
  interiors: boolean,
): { style?: string; rooms?: string } | null {
  if (!interiors) return {};
  const style = String(fields.style ?? '').trim();
  const rooms = String(fields.rooms ?? '').trim();
  if (style.length > PREFILL_MAX || rooms.length > PREFILL_MAX) return null;
  return { ...(style ? { style } : {}), ...(rooms ? { rooms } : {}) };
}

/**
 * The words for a notice code the style pages say after an action (W5: codes, never text), or
 * nothing for one we did not write.
 */
export const styleNotice = (code: string | undefined, locale: Locale) =>
  hasKey(libShopStyleNotices, code) ? translator(locale, libShopStyleNotices)(code) : null;
