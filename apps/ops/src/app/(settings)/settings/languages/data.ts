// The Languages pages' reads (adaptability.md §9, R3-35): the language list in force with any
// change waiting for its second person (the `i18n.languages.list` setting), each language's
// translation pack in force and drafts (the `translation_pack` kind of the register), and coverage
// (`GET /admin/i18n/packs/:lang/coverage`, `POST /admin/i18n/packs/check`). Reads never throw: an
// outage comes back as an error code, as the other settings pages read.
//
// The R3-34 routes are not in the generated client yet (contracts are regenerated on the gate);
// they type once it is.
import 'server-only';
import { cache } from 'react';
import { languagesFrom, type LanguageCode } from '@platform/contracts/locales';
import type { Item } from '../../../../lib/customise';
import {
  LANGUAGES_KEY,
  type PackBody,
  type PackCheck,
  type PackCoverage,
} from '../../../../lib/languages';
import { coreApi } from '../../../../lib/server';
import { attempt, definitionOf } from '../data';

/** The list's definition, its value in force and the drafts of it waiting. */
export const languageSetting = cache(async (token: string) => {
  const [{ definition, failed }, listed] = await Promise.all([
    definitionOf(token, LANGUAGES_KEY),
    attempt(() =>
      coreApi(token).GET('/admin/settings', { params: { query: { q: LANGUAGES_KEY } } }),
    ),
  ]);
  const listing = listed.data?.settings.find((s) => s.key === LANGUAGES_KEY);
  const value = listing?.scopes.find((s) => s.scope === 'default')?.value;
  return {
    definition,
    value,
    entries: languagesFrom(value),
    drafts: listing?.drafts ?? [],
    error: failed ? 'settings_unavailable' : listed.error,
  };
});

/** Every language's pack revisions in force and drafted (not history), once per request. */
export const packItems = cache(async (token: string) => {
  const listed = await attempt(() =>
    coreApi(token).GET('/admin/customise/items', {
      params: { query: { kind: 'translation_pack' } },
    }),
  );
  return { items: listed.data?.items ?? [], error: listed.error };
});

/** One language's pack in force (its body) and its drafts waiting, newest first. */
export function packsOf(
  items: readonly Item[],
  code: LanguageCode,
): { inForce: Item | null; body: PackBody | null; drafts: Item[] } {
  const own = items.filter((i) => i.key === code);
  const inForce = own.find((i) => i.status === 'active') ?? null;
  return {
    inForce,
    body: inForce ? (inForce.body as PackBody) : null,
    drafts: own.filter((i) => i.status === 'draft').sort((a, b) => b.revision - a.revision),
  };
}

/** Coverage of the pack in force; `data` null when none is (core-api's 404). */
export async function packCoverage(
  token: string,
  code: LanguageCode,
): Promise<{ data: PackCoverage | null; error: string | undefined }> {
  const read = await attempt<PackCoverage>(() =>
    coreApi(token).GET('/admin/i18n/packs/{lang}/coverage', { params: { path: { lang: code } } }),
  );
  if (read.error === 'NOT_FOUND') return { data: null, error: undefined };
  return { data: read.data ?? null, error: read.error };
}

/** core-api's check of a pack: its problems and coverage, without importing it. */
export function checkPack(token: string, pack: unknown) {
  return attempt<PackCheck>(() =>
    coreApi(token).POST('/admin/i18n/packs/check', { body: { pack } }),
  );
}
