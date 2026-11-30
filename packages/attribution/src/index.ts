// Where a visitor came from (docs/design/content.md §4, C5): the first touch and the last
// campaign touch, kept in one first-party cookie by `web` and sent with leads (R1-40) and
// analytics events. Campaign tags, click ids, the referring host and the landing path only;
// anything that looks like an email or a phone number is dropped. Browser-safe.
import { z } from 'zod';

/**
 * How long a campaign is credited is the public setting `privacy.cookies.attribution_days` (90 days
 * as shipped), which the privacy notice states; `web`'s proxy reads it (configuration.md §10 S3).
 */
export const ATTRIBUTION_COOKIE = 'brand_attr';
const MAX_COOKIE_BYTES = 2048;

const Tag = z.string().min(1).max(100);
export const CLICK_IDS = ['gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid'] as const;

export const Touch = z.object({
  source: Tag,
  medium: Tag.nullable(),
  campaign: Tag.nullable(),
  term: Tag.nullable(),
  content: Tag.nullable(),
  clickId: z.object({ kind: z.enum(CLICK_IDS), value: z.string().min(1).max(200) }).nullable(),
  referrerHost: z.string().max(253).nullable(),
  /** Path only: queries may carry anything. */
  landingPath: z.string().max(300),
  at: z.iso.datetime(),
});
export type Touch = z.infer<typeof Touch>;

export const Attribution = z.object({ first: Touch, last: Touch });
export type Attribution = z.infer<typeof Attribution>;

const EMAIL = /@/;
const PHONE = /\d{10,}/;
/** C5: a tag that could be personal data is dropped, not trimmed. */
const clean = (value: string | null): string | null => {
  const trimmed = value?.trim().slice(0, 100) ?? '';
  if (!trimmed || EMAIL.test(trimmed) || PHONE.test(trimmed.replace(/[\s+-]/g, ''))) return null;
  return trimmed;
};

/** Search engines and social sites that send unpaid visits. */
const ORGANIC = /(^|\.)(google|bing|duckduckgo|yahoo|ecosia)\./;
const SOCIAL = /(^|\.)(facebook|instagram|linkedin|youtube|pinterest|whatsapp|t)\.(com|co|me)$/;

/**
 * The touch a page view represents, or null for a visit that credits nobody: no campaign tags,
 * no click id, and no outside referrer.
 */
export function touchFrom(url: URL, referrer: string | null, at: Date): Touch | null {
  const params = url.searchParams;
  const kind = CLICK_IDS.find((name) => params.get(name));
  const clickId = kind ? { kind, value: (params.get(kind) ?? '').slice(0, 200) } : null;
  const referrerHost = externalHost(referrer, url.hostname);
  const source = clean(params.get('utm_source'));
  if (!source && !clickId && !referrerHost) return null;
  const inferredMedium = clickId
    ? 'cpc'
    : referrerHost && ORGANIC.test(referrerHost)
      ? 'organic'
      : referrerHost && SOCIAL.test(referrerHost)
        ? 'social'
        : 'referral';
  return {
    source: source ?? (clickId ? clickSource(clickId.kind) : (referrerHost ?? '(direct)')),
    medium: clean(params.get('utm_medium')) ?? (source ? null : inferredMedium),
    campaign: clean(params.get('utm_campaign')),
    term: clean(params.get('utm_term')),
    content: clean(params.get('utm_content')),
    clickId,
    referrerHost,
    landingPath: url.pathname.slice(0, 300),
    at: at.toISOString(),
  };
}

/** The referrer's host when it is another site; null for none, this site, or garbage. */
function externalHost(referrer: string | null, ownHost: string): string | null {
  if (!referrer) return null;
  try {
    const host = new URL(referrer).hostname;
    return host && host !== ownHost ? host : null;
  } catch {
    return null;
  }
}

const clickSource = (kind: (typeof CLICK_IDS)[number]) =>
  kind === 'fbclid' ? 'facebook' : kind === 'msclkid' ? 'bing' : 'google';

/** The first touch never changes; the last one moves to each new crediting touch. */
export function nextAttribution(current: Attribution | null, touch: Touch): Attribution {
  return { first: current?.first ?? touch, last: touch };
}

const toBase64Url = (text: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(text)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const fromBase64Url = (value: string) =>
  new TextDecoder().decode(
    Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)),
  );

const SHORT = 40;
const short = (value: string | null) => (value === null ? null : value.slice(0, SHORT));

/** Long click ids go first, then every field is shortened: the campaign survives either way. */
const SHRINK: ((t: Touch) => Touch)[] = [
  (t) => t,
  (t) => ({ ...t, clickId: null }),
  (t) => ({
    ...t,
    clickId: null,
    source: t.source.slice(0, SHORT),
    medium: short(t.medium),
    campaign: short(t.campaign),
    term: short(t.term),
    content: short(t.content),
    referrerHost: short(t.referrerHost),
    landingPath: t.landingPath.slice(0, SHORT),
  }),
];

export function encodeAttribution(attribution: Attribution): string {
  const valid = Attribution.parse(attribution);
  let encoded = '';
  for (const shrink of SHRINK) {
    encoded = toBase64Url(JSON.stringify({ first: shrink(valid.first), last: shrink(valid.last) }));
    if (encoded.length <= MAX_COOKIE_BYTES) break;
  }
  return encoded;
}

/** A cookie that does not decode to a valid attribution counts as none. */
export function decodeAttribution(value: string | undefined): Attribution | null {
  if (!value || value.length > MAX_COOKIE_BYTES) return null;
  try {
    const parsed = Attribution.safeParse(JSON.parse(fromBase64Url(value)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Flat props for the analytics envelope (ADR-0016), which takes scalars only. */
export function attributionProps(attribution: Attribution | null) {
  const props = (touch: Touch | undefined, prefix: string) => ({
    [`${prefix}_source`]: touch?.source ?? null,
    [`${prefix}_medium`]: touch?.medium ?? null,
    [`${prefix}_campaign`]: touch?.campaign ?? null,
    [`${prefix}_click`]: touch?.clickId?.kind ?? null,
  });
  return { ...props(attribution?.first, 'first'), ...props(attribution?.last, 'last') };
}
