// The edition as the apps see it (docs/design/editions.md §4.4, FE-03): read from core-api's
// public settings (`platform.edition`, `platform.parts`), Combined whenever it cannot be, so a
// failed read never hides anything (E4). The apps hide what is off; core-api refuses it anyway.
// Browser-safe, beside `edition.ts`.
import { z } from 'zod';
import {
  DEFAULT_EDITION,
  EDITION_PART_NAMES,
  partOn,
  PLATFORM_EDITIONS,
  type Edition,
  type EditionPart,
} from './edition';

export interface EditionView {
  edition: Edition;
  parts: Readonly<Record<EditionPart, boolean>>;
}

const Platform = z.object({
  edition: z.enum(PLATFORM_EDITIONS),
  parts: z.record(z.string(), z.unknown()).optional(),
});

/**
 * The edition in a public settings answer's `platform`: each part as core-api states it, else as
 * the edition's table says; Combined when the answer carries no edition.
 */
export function editionFrom(platform: unknown): EditionView {
  const parsed = Platform.safeParse(platform);
  const edition = parsed.success ? parsed.data.edition : DEFAULT_EDITION;
  const stated = parsed.success ? (parsed.data.parts ?? {}) : {};
  const parts = Object.fromEntries(
    EDITION_PART_NAMES.map((part) => {
      const value = stated[part];
      return [part, typeof value === 'boolean' ? value : partOn(edition, part)];
    }),
  ) as Record<EditionPart, boolean>;
  return { edition, parts };
}

/** Combined: every part on, as before editions. */
export const COMBINED_VIEW: EditionView = editionFrom(null);

/** The apps read the public settings again every 60 seconds (configuration.md §4). */
export const EDITION_READ_EVERY_MS = 60_000;
/** A page waits this long for the public settings before Combined stands in. */
const EDITION_TIMEOUT_MS = 1_500;

/** `fetch`, with Next.js's cache hint allowed. */
export type EditionFetch = (
  input: string,
  init: RequestInit & { next?: { revalidate?: number } },
) => Promise<Response>;

/**
 * The edition from core-api's `GET /v1/settings/public`; Combined when there is no core-api, it
 * cannot answer in time, or its answer carries no edition. A Next.js app revalidates every 60
 * seconds, as the rest of the public settings.
 */
export async function readEdition(
  coreApiUrl: string | undefined,
  fetchImpl: EditionFetch = fetch,
  revalidate?: number,
): Promise<EditionView> {
  if (!coreApiUrl) return COMBINED_VIEW;
  try {
    const res = await fetchImpl(new URL('/v1/settings/public', coreApiUrl).toString(), {
      ...(revalidate === undefined ? {} : { next: { revalidate } }),
      signal: AbortSignal.timeout(EDITION_TIMEOUT_MS),
    });
    if (!res.ok) return COMBINED_VIEW;
    const body = (await res.json()) as { platform?: unknown } | null;
    return editionFrom(body?.platform);
  } catch {
    return COMBINED_VIEW;
  }
}

/**
 * The edition for code that never waits on core-api (an app's proxy, before every page): it
 * answers from the edition held and reads it again in the background once a minute. Until the
 * first answer, and whenever core-api cannot give one, Combined stands.
 */
export function createEditionHolder(
  read: () => Promise<EditionView>,
  now: () => number = Date.now,
): () => EditionView {
  let held: EditionView = COMBINED_VIEW;
  let readAt = Number.NEGATIVE_INFINITY;
  let reading = false;
  return () => {
    if (!reading && now() - readAt >= EDITION_READ_EVERY_MS) {
      reading = true;
      readAt = now();
      read()
        .then((view) => {
          held = view;
        })
        // Not configured or not answering: the edition held stands.
        .catch(() => undefined)
        .finally(() => {
          reading = false;
        });
    }
    return held;
  };
}

/**
 * A table of an app's pages by path prefix and the part each belongs to (`null`: shared, which
 * overrides a shorter prefix); `*` stands for one segment, and `/#anchor` matches only itself.
 */
export type PathParts = readonly (readonly [string, EditionPart | null])[];

const segmentsOf = (path: string): string[] => path.split('/').filter(Boolean);

/** How many segments of `path` the prefix covers, or -1 when it does not match. */
function matchLength(prefix: string, path: string): number {
  if (prefix.includes('#')) return path === prefix ? Number.MAX_SAFE_INTEGER : -1;
  const want = segmentsOf(prefix);
  const have = segmentsOf(path.split(/[?#]/)[0] ?? '');
  if (have.length < want.length) return -1;
  return want.every((segment, i) => segment === '*' || segment === have[i]) ? want.length : -1;
}

/** The part a path belongs to by its longest matching prefix, or null for a shared page. */
export function partOfPath(table: PathParts, path: string): EditionPart | null {
  let best: EditionPart | null = null;
  let bestLength = 0;
  for (const [prefix, part] of table) {
    const length = matchLength(prefix, path);
    if (length > bestLength) {
      best = part;
      bestLength = length;
    }
  }
  return best;
}

/** Whether a page is part of this edition: shared pages always are. */
export function pathOn(table: PathParts, view: EditionView, path: string): boolean {
  const part = partOfPath(table, path);
  return part === null || view.parts[part];
}
