// R3-35's languages in the console (docs/design/adaptability.md §9, §9.2): an admin adds a
// language, exports its spreadsheet (every key with its English beside it), imports it filled in
// for 92% of the website's keys and sees that coverage; a broken placeholder is shown by key and
// line before anything is imported. The admin marks the pack reviewed, and a second person
// activates it and then makes the language live (two people, D-ADAPT-3; D42). The local stack signs
// in one person through the mock IdP, so the second Ops member (the staff test hook) is given the
// admin role for the run, and their own roles put back after.
//
// Needs the local stack (see playwright.config.ts) with the seed and this release's i18n manifest
// (`pnpm contracts:generate`). The run takes the first of a few languages not yet on the list and
// with no pack, so a rerun on the same stack meets a fresh one; `pnpm db:reset` frees them again.
//
// The R3-34 routes are not in the generated client yet (contracts are regenerated on the gate);
// they type once it is.
import { readFileSync } from 'node:fs';
import { I18N_MANIFEST } from '@platform/contracts/i18n-manifest';
import {
  KNOWN_LANGUAGES,
  languagesFrom,
  type LanguageCode,
  type Script,
} from '@platform/contracts/locales';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { languageName, packCsv, percentOf, type AppMessages } from '../src/lib/languages';
import { coreApi, identityApi, noSeriousViolations, signIn, staffSession } from './support';

const local = (file: string) =>
  JSON.parse(readFileSync(new URL(`../../../.local/${file}`, import.meta.url), 'utf8')) as Record<
    string,
    Record<string, string>
  >;
const env = local('env.json');
const seed = local('seed.json') as unknown as { secondStaff: { email: string; secret: string } };
const OPS = process.env.OPS_URL ?? 'http://localhost:3003';
const KEY = 'i18n.languages.list';

/** Languages whose plural categories are English's (one, other), each with a word in its script. */
const CANDIDATES: LanguageCode[] = [
  'ta',
  'te',
  'ml',
  'mr',
  'gu',
  'bn',
  'or',
  'as',
  'ne',
  'pa',
  'ur',
];
const WORDS: Partial<Record<Script, string>> = {
  Tamil: 'சொல்',
  Telugu: 'పదం',
  Malayalam: 'വാക്ക്',
  Devanagari: 'शब्द',
  Gujarati: 'શબ્દ',
  Bengali: 'শব্দ',
  Odia: 'ଶବ୍ଦ',
  Gurmukhi: 'ਸ਼ਬਦ',
  Arabic: 'لفظ',
};

/** The second Ops member's session and roles, through Identity's staff test hook. */
async function secondStaff(): Promise<{ token: string; userId: string; roles: string[] }> {
  const res = await fetch(`${env.ops!.IDENTITY_URL}/v1/auth/staff/test-session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-staff-test-secret': seed.secondStaff.secret },
    body: JSON.stringify({ email: seed.secondStaff.email }),
  });
  expect(res.ok).toBe(true);
  const body = (await res.json()) as {
    sessionToken: string;
    staff: { userId: string; roles: string[] };
  };
  return { token: body.sessionToken, userId: body.staff.userId, roles: body.staff.roles };
}

/** The list's value in force and the drafts of it waiting. */
async function listSetting(token: string) {
  const { data } = await coreApi(token).GET('/admin/settings', { params: { query: { q: KEY } } });
  const listing = data!.settings.find((s) => s.key === KEY);
  return {
    value: listing?.scopes.find((s) => s.scope === 'default')?.value,
    drafts: listing?.drafts ?? [],
  };
}

/** A language this run may add: not on the list, no pack drafted or in force. */
async function freshLanguage(token: string): Promise<LanguageCode> {
  const { value } = await listSetting(token);
  const listed = new Set(languagesFrom(value).map((e) => e.code));
  const packs = await coreApi(token).GET('/admin/customise/items', {
    params: { query: { kind: 'translation_pack' } },
  });
  const packed = new Set(packs.data!.items.map((i) => i.key));
  const code = CANDIDATES.find((c) => !listed.has(c) && !packed.has(c));
  if (!code) throw new Error('every candidate language is in use on this stack: pnpm db:reset');
  return code;
}

/** The website's keys in the manifest's order, each with its English. */
function webKeys() {
  return Object.entries(I18N_MANIFEST.web.namespaces).flatMap(([namespace, { keys }]) =>
    Object.entries(keys).map(([key, entry]) => ({ namespace, key, entry })),
  );
}

/** Messages for the first `count` keys: a word in the script, then the English unchanged. */
function translated(keys: ReturnType<typeof webKeys>, count: number, word: string): AppMessages {
  const messages: AppMessages = {};
  for (const { namespace, key, entry } of keys.slice(0, count)) {
    messages[namespace] = { ...messages[namespace], [key]: `${word} ${entry.en}` };
  }
  return messages;
}

const notice = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

/** A second person activates the one draft the page offers. */
async function activateOne(page: Page, url: string) {
  await page.goto(url);
  await page.locator('summary', { hasText: 'Activate…' }).first().click();
  await page.getByRole('button', { name: /^Yes, activate/ }).click();
  // The notice's own words: `hasText` is a case-blind substring, and the waiting revision's alert
  // (also a status) says "until one is activated." before the activation has happened (FE-09).
  await expect(notice(page, 'Activated. It')).toBeVisible();
}

test('an admin imports a pack and sees 92% coverage; a second person makes the language live', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  await signIn(page);
  const adminToken = await staffSession(page);
  const staff = await identityApi(adminToken).GET('/admin/staff');
  const admin = staff.data!.staff.find((s) => s.displayName === 'Asha Admin');
  expect(admin).toBeDefined();
  const second = await secondStaff();
  const secondRoles = second.roles;
  const roles = (userId: string, set: readonly string[]) =>
    identityApi(adminToken).PUT('/admin/staff/{userId}/roles', {
      params: { path: { userId } },
      body: { roles: [...set] as never },
    });
  let other: BrowserContext | undefined;

  try {
    expect(
      (await roles(second.userId, [...new Set([...secondRoles, 'admin'])])).response.status,
    ).toBe(200);
    const theirs = await secondStaff();
    // A change of the list a failed run left waiting is withdrawn by whoever drafted it.
    for (const draft of (await listSetting(adminToken)).drafts) {
      const token = draft.createdBy === theirs.userId ? theirs.token : adminToken;
      await coreApi(token).POST('/admin/settings/values/{id}/withdraw', {
        params: { path: { id: draft.id } },
      });
    }
    const code = await freshLanguage(adminToken);
    const name = languageName(code);
    const word = WORDS[KNOWN_LANGUAGES[code].script]!;
    const languageUrl = `/settings/languages/${code}`;
    other = await browser.newContext({ baseURL: OPS });
    await other.addCookies([{ name: 'ops_session', value: theirs.token, url: OPS }]);
    const them = await other.newPage();

    // The admin adds the language; the second person activates the new list.
    await page.goto('/settings');
    await page
      .getByRole('navigation', { name: 'Settings sections' })
      // The console's own page: a settings group of the same name is listed under its area.
      .locator('a[href="/settings/languages"]')
      .click();
    await expect(page.getByRole('heading', { name: 'Languages', level: 1 })).toBeVisible();
    await noSeriousViolations(page);
    await page.getByLabel('Language', { exact: true }).selectOption({ label: name });
    await page.getByRole('button', { name: 'Add as a draft language' }).click();
    await expect(notice(page, 'Saved as a draft')).toBeVisible();
    await expect(page.getByText(`${name}: added as Draft`)).toBeVisible();
    await activateOne(them, '/settings/languages');
    await expect(them.locator(`tr[data-language="${code}"]`)).toContainText('Draft');

    // The spreadsheet: every website and Pro key, its English beside it, nothing translated yet.
    await page.goto(languageUrl);
    await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
    await noSeriousViolations(page);
    const keys = webKeys();
    expect(keys.length).toBeGreaterThan(0);
    const downloading = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Export as a spreadsheet (CSV)' }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(
      new RegExp(`^pack-${code}-\\d{4}-\\d{2}-\\d{2}\\.csv$`),
    );
    const exported = readFileSync((await download.path())!, 'utf8');
    expect(exported).toContain('app,namespace,key,English,translation');
    expect(exported).toContain(`web,${keys[0]!.namespace},${keys[0]!.key},`);

    // A broken placeholder is named by key and line on Check, and nothing is imported.
    const shaped = keys.find((k) => k.entry.shape.length > 0);
    if (shaped) {
      const broken = packCsv(
        { web: I18N_MANIFEST.web },
        { apps: { web: { [shaped.namespace]: { [shaped.key]: word } } } },
      );
      await page.getByLabel(/^Pack file/).setInputFiles({
        name: `broken-${code}.csv`,
        mimeType: 'text/csv',
        buffer: Buffer.from(broken),
      });
      await page.getByRole('button', { name: 'Check', exact: true }).click();
      const problem = page
        .getByRole('row')
        .filter({ hasText: `web.${shaped.namespace}.${shaped.key}` });
      await expect(problem).toContainText('where the English has');
      const coverage = await coreApi(adminToken).GET('/admin/i18n/packs/{lang}/coverage', {
        params: { path: { lang: code } },
      });
      expect(coverage.response.status).toBe(404);
    }

    // 92% of the website's keys, filled in; Check shows the coverage, Import puts it in force.
    const count = Math.ceil(keys.length * 0.92);
    const expected = percentOf(count, keys.length);
    expect(expected).toBeGreaterThanOrEqual(92);
    expect(expected).toBeLessThan(93);
    const filled = packCsv(I18N_MANIFEST, { apps: { web: translated(keys, count, word) } });
    await page.getByLabel(/^Pack file/).setInputFiles({
      name: `pack-${code}.csv`,
      mimeType: 'text/csv',
      buffer: Buffer.from(filled),
    });
    await page.getByRole('button', { name: 'Check', exact: true }).click();
    await expect(page.getByText('Checked.')).toBeVisible();
    await expect(
      page.getByText(`Website ${expected}% (${count} of ${keys.length} keys)`).first(),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(notice(page, 'Pack imported and in force')).toBeVisible();
    const coverage = await coreApi(adminToken).GET('/admin/i18n/packs/{lang}/coverage', {
      params: { path: { lang: code } },
    });
    expect(coverage.data!.apps.web).toMatchObject({
      translated: count,
      total: keys.length,
      percent: expected,
    });
    await expect(page.getByText('Not reviewed').first()).toBeVisible();
    await noSeriousViolations(page);

    // The translator's review is a new revision; the second person activates it.
    await page.getByLabel('Reviewed by').fill('E2E translator');
    await page.getByRole('button', { name: 'Mark reviewed', exact: true }).click();
    await expect(notice(page, 'Marked reviewed, as a draft')).toBeVisible();
    await expect(page.getByText('You drafted this, so someone else activates it.')).toBeVisible();
    await activateOne(them, languageUrl);
    await expect(them.getByText('Reviewed by E2E translator').first()).toBeVisible();

    // Live is two people as well: the admin asks, the second person makes it so.
    await page.goto(languageUrl);
    await page.getByRole('button', { name: `Make live ${name}` }).click();
    await expect(notice(page, 'Saved as a draft')).toBeVisible();
    await activateOne(them, languageUrl);
    await noSeriousViolations(them);
    const served = await coreApi(adminToken).GET('/v1/i18n/languages');
    expect(served.data!.languages.find((l) => l.code === code)?.status).toBe('live');
  } finally {
    await other?.close();
    await roles(second.userId, secondRoles);
  }
});
