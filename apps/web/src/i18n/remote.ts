// The deployment's languages and translation packs, from core-api (R3-34, docs/design/
// adaptability.md §9): `GET /v1/i18n/languages` (the list in force, revalidated every 60 seconds)
// and `GET /v1/i18n/:lang/web` (a language's pack for this app, every 5 minutes, as core-api's
// Cache-Control says). What is held is served at once and read again in the background
// (`createLanguageSource`, `createLanguagesHolder`); when core-api cannot answer in time, what is
// held stands (at first the shipped list and no pack), so no page breaks or waits on it. Values
// are checked here; a pack's messages were checked against the build's manifest when imported and
// again when served.
import { languagesFrom, type LanguageCode, type LanguageEntry } from '@platform/contracts/locales';
import { z } from 'zod';
import { shippedLanguages, type AppPack } from './catalogue';

/** The app a pack is asked for (`@platform/contracts/i18n-manifest` I18N_APPS). */
export const I18N_APP = 'web';
const LANGUAGES_TTL_S = 60;
const PACK_TTL_S = 300;
/** A page waits this long before going on with what it holds. */
const TIMEOUT_MS = 1_500;
/** The proxy reads the list again in the background once a minute. */
const READ_EVERY_MS = LANGUAGES_TTL_S * 1000;

type Fetch = (input: string, init: RequestInit & { next?: unknown }) => Promise<Response>;

const LanguagesAnswer = z.object({ languages: z.array(z.unknown()).max(100) });
const PackAnswer = z.object({
  messages: z.record(z.string().max(100), z.record(z.string().max(120), z.string().max(4_000))),
});

async function read(fetchImpl: Fetch, url: URL, revalidate: number): Promise<Response> {
  return fetchImpl(url.toString(), {
    next: { revalidate },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

/** The language list in force, or null when core-api cannot say (the held one stands). */
export async function readLanguages(
  coreApiUrl: string,
  fetchImpl: Fetch = fetch,
): Promise<LanguageEntry[] | null> {
  try {
    const res = await read(fetchImpl, new URL('/v1/i18n/languages', coreApiUrl), LANGUAGES_TTL_S);
    if (!res.ok) return null;
    const parsed = LanguagesAnswer.safeParse(await res.json());
    return parsed.success ? languagesFrom(parsed.data.languages, shippedLanguages()) : null;
  } catch {
    return null;
  }
}

/**
 * A language's pack for this app: its messages by namespace (empty when it has none; 404 when the
 * language is not served), or null when core-api cannot say (the held pack stands).
 */
export async function readPack(
  coreApiUrl: string,
  locale: LanguageCode,
  fetchImpl: Fetch = fetch,
): Promise<AppPack | null> {
  try {
    const url = new URL(`/v1/i18n/${encodeURIComponent(locale)}/${I18N_APP}`, coreApiUrl);
    const res = await read(fetchImpl, url, PACK_TTL_S);
    if (res.status === 404) return {};
    if (!res.ok) return null;
    const parsed = PackAnswer.safeParse(await res.json());
    return parsed.success ? parsed.data.messages : null;
  } catch {
    return null;
  }
}

/** A value held and read again in the background (stale-while-revalidate). */
export interface Held<T> {
  /** What is held now; a read starts in the background once the last is `everyMs` old. */
  get(): T;
  /** The read under way, or none: what a caller may wait on once, for a first value. */
  settled(): Promise<void>;
}

/**
 * Holds `initial` and then whatever `read` last answered (null, or a fault: what is held stands).
 * Nobody waits on a read but a caller that chooses to (`settled`).
 */
export function createHeld<T>(
  read: () => Promise<T | null>,
  initial: T,
  everyMs: number,
  now: () => number = Date.now,
): Held<T> {
  let held = initial;
  let readAt = Number.NEGATIVE_INFINITY;
  let reading: Promise<void> | null = null;
  return {
    get() {
      if (!reading && now() - readAt >= everyMs) {
        readAt = now();
        reading = Promise.resolve()
          .then(read)
          .then((value) => {
            if (value !== null) held = value;
          })
          // Not configured or not answering: what is held stands.
          .catch(() => undefined)
          .finally(() => {
            reading = null;
          });
      }
      return held;
    },
    settled: () => reading ?? Promise.resolve(),
  };
}

/**
 * The list for the proxy, which runs before every page and never waits on core-api: it answers
 * from what it holds (the shipped list at first) and reads again in the background each minute.
 */
export function createLanguagesHolder(
  readList: () => Promise<LanguageEntry[] | null>,
  now: () => number = Date.now,
): () => readonly LanguageEntry[] {
  const held = createHeld<readonly LanguageEntry[]>(
    readList,
    shippedLanguages(),
    READ_EVERY_MS,
    now,
  );
  return () => held.get();
}

/**
 * The list in force and each language's pack for the server's pages, held as the proxy holds the
 * list: a page answers from what is held (the shipped list at first) and core-api is read again in
 * the background once the value is as old as its Cache-Control says. Only the first page in a
 * language waits for that language's pack, once (at most TIMEOUT_MS): a page in Tamil is not
 * rendered in English for want of a read that has not been tried.
 */
export function createLanguageSource(
  coreApiUrl: string,
  fetchImpl: Fetch = fetch,
  now: () => number = Date.now,
) {
  const list = createHeld<readonly LanguageEntry[]>(
    () => readLanguages(coreApiUrl, fetchImpl),
    shippedLanguages(),
    LANGUAGES_TTL_S * 1000,
    now,
  );
  // One per language code (a known language's, so few).
  const packs = new Map<LanguageCode, { held: Held<AppPack | null>; first: Promise<void> }>();
  return {
    languages: (): readonly LanguageEntry[] => list.get(),
    async pack(locale: LanguageCode): Promise<AppPack | null> {
      let entry = packs.get(locale);
      if (!entry) {
        const held = createHeld<AppPack | null>(
          () => readPack(coreApiUrl, locale, fetchImpl),
          null,
          PACK_TTL_S * 1000,
          now,
        );
        held.get();
        entry = { held, first: held.settled() };
        packs.set(locale, entry);
      }
      await entry.first;
      return entry.held.get();
    },
  };
}

export type LanguageSource = ReturnType<typeof createLanguageSource>;
