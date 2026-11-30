// Server-side glue for the pages every product has (docs/design/editions.md §4.4): the public
// settings, policies and helpline, the visitor's place and city, the EMI calculator (E-D7), the
// style profile (E-D6) and the person's coupons. The shop's own glue is `storefront/data.ts`, which
// a Projects tree is cut without; the rules these call live beside them and are unit-tested.
import 'server-only';
import { findCity } from '@platform/contracts/cities';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { createHash } from 'node:crypto';
import { unstable_cache, updateTag } from 'next/cache';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { coreApi, sessionToken } from './account/session';
import { siteCities } from './cities';
import { env } from './config';
import { servedCities } from './estimator-data';
import { forwardedFor } from './forwarded';
import { helplineOf, policyVersions, publicSettings, selfAuditOf } from './public-settings';
import { calculatorPlansFor } from './storefront/emi';
import { decodePlace, PLACE_COOKIE, type Place } from './storefront/place';
import {
  decodeGuestStyle,
  STYLE_COOKIE,
  STYLE_WAIT_MS,
  visitorTaste,
  type QuizAnswer,
  type StyleTaste,
} from './storefront/style';

/** The public settings the storefront shows (R2-72), once per request; defaults on failure. */
export const storefrontSettings = cache(() => publicSettings(env().CORE_API_URL));

/** The National Consumer Helpline and the dark-pattern self-audit in force (TC-01 CP8, CP10). */
export const consumerHelpline = cache(() => helplineOf(env().CORE_API_URL));
export const selfAudit = cache(() => selfAuditOf(env().CORE_API_URL));

/** Each policy's version and the date it took effect (C7), once per request; shipped on failure. */
export const publishedPolicies = cache(() => policyVersions(env().CORE_API_URL));

/** The served cities and the place the visitor chose (§9 Q9). */
export const visitorPlace = cache(async (): Promise<{ place: Place; cities: string[] }> => {
  const [cities, { home }] = await Promise.all([servedCities(), siteCities()]);
  const jar = await cookies();
  return {
    cities,
    place: decodePlace(jar.get(PLACE_COOKIE)?.value, cities, findCity(cities, home) ?? cities[0]!),
  };
});

/** The EMI calculator's plans for an amount (TF-UI-10), or 'failed' when core-api cannot say. */
export async function calculatorPlans(amountPaise: bigint) {
  return calculatorPlansFor(env().CORE_API_URL, amountPaise, fetch, await forwardedFor());
}

/** The signed-out style quiz in this browser's cookie, if any (style-quiz.md ST4). */
export async function guestStyle() {
  return decodeGuestStyle((await cookies()).get(STYLE_COOKIE)?.value);
}

/** How long a session's style profile is reused before Growth is asked again (style-quiz.md §7). */
const MY_STYLE_SECONDS = 60;

/** A session's style profile's cache tag: a hash of its token, so no token is kept in the cache. */
const myStyleTag = (token: string) =>
  `style:${createHash('sha256').update(token).digest('base64url').slice(0, 32)}`;

/** After the quiz, a delete or a consent change: the session's next read asks Growth (actions only). */
export const forgetMyStyle = (token: string) => updateTag(myStyleTag(token));

/**
 * The signed-in customer's style profile, kept a minute per session, or null when Growth cannot
 * answer (a failure is not kept). Every page that orders collections reads it.
 */
export async function myStyle(token: string, wait?: number) {
  const tag = myStyleTag(token);
  // Read here: request headers cannot be read inside a cached function.
  const forwarded = await forwardedFor();
  try {
    return await unstable_cache(
      async () => {
        const { data } = await createCoreApiClient({
          baseUrl: env().CORE_API_URL,
          getToken: () => token,
          getForwardedFor: () => forwarded,
        }).GET('/v1/me/style', { ...(wait ? { signal: AbortSignal.timeout(wait) } : {}) });
        if (!data) throw new Error('the style profile is unavailable');
        return data;
      },
      ['my-style', tag],
      { tags: [tag], revalidate: MY_STYLE_SECONDS },
    )();
  } catch {
    return null;
  }
}

/**
 * What orders the collections, once per request (style-quiz.md §6, ST5): see `visitorTaste`.
 * Growth slow or down reads as none: today's order.
 */
export const visitorStyle = cache(async (): Promise<StyleTaste | null> => {
  const [token, guest] = await Promise.all([sessionToken(), guestStyle()]);
  return visitorTaste(guest, token ? await myStyle(token, STYLE_WAIT_MS) : undefined);
});

/** The quiz's photos, or null when the quiz is not offered (fewer than 12 photos, or down). */
export async function styleDeck() {
  try {
    const { data } = await coreApi().GET('/v1/style/deck');
    return data?.images ?? null;
  } catch {
    return null;
  }
}

/** A signed-out quiz scored now, with labels; null when Growth refuses or cannot answer. */
export async function previewStyle(answers: QuizAnswer[]) {
  try {
    const { data } = await coreApi().POST('/v1/style/preview', { body: { answers } });
    return data ?? null;
  } catch {
    return null;
  }
}

/** The person's own coupons still to use (growth.md G2, G4), or none when core-api cannot say. */
export async function myCoupons(token: string) {
  try {
    const { data } = await coreApi(token).GET('/v1/me/coupons');
    return data?.coupons ?? [];
  } catch {
    return [];
  }
}

/** The session cookie, if any; core-api checks it when it is used. */
export const sessionCookie = sessionToken;
